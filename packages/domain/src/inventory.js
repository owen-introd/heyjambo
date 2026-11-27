// In-memory inventory book mirroring the PostgreSQL semantics (see sql/001_schema.sql).
// ATP = eligible on-hand - active reservations - safety stock (eligible on-hand excludes quarantined/uninspected units).
// STATUS: Code implemented; locally unit-tested. The authoritative implementation is the SQL function reserve_order_line().

export class InsufficientStock extends Error {
  constructor(sku, requested, available, channelCap) {
    super(`Insufficient stock for ${sku}: requested ${requested}, available ${available}${channelCap != null ? ` (channel cap ${channelCap})` : ''}`);
    this.name = 'InsufficientStock';
    this.sku = sku;
  }
}

export class InventoryBook {
  constructor() {
    this.onHand = new Map();       // sku -> eligible on-hand units (inspected, activated)
    this.quarantined = new Map();  // sku -> received but not yet inspected / blocked
    this.safety = new Map();       // sku -> safety stock units held back from sale
    this.caps = new Map();         // `${sku}|${channel}` -> max units that channel may hold in active reservations
    this.bundles = new Map();      // bundleSku -> [{sku, qty}]
    this.reservations = new Map(); // id -> {sku, qty, channel, status}
    this.damaged = new Map();      // sku -> units written off as damaged
    this.inbound = [];             // confirmed or unconfirmed supplier shipments: {id, sku, qty, expectedShipDate, confirmed, ref}
    this.preorders = new Map();    // id -> {sku, qty, channel, refId, status: 'open'|'allocated'|'cancelled'}
    this.waitlist = new Map();     // sku -> Set(email): unpaid registrations. NEVER counted as sales.
    this.preorderChannels = new Set(['shopify']);   // channels whose preorder capability is verified (Amazon/TikTok are NOT, per D-6)
    this.fulfilledUnits = 0;       // units physically shipped
    this.ledger = [];              // append-only
    this._seq = 0;
  }

  defineBundle(bundleSku, components) { this.bundles.set(bundleSku, components.map((c) => ({ ...c }))); }
  setSafety(sku, n) { this.safety.set(sku, n); }
  setChannelCap(sku, channel, cap) { this.caps.set(`${sku}|${channel}`, cap); }

  _get(map, sku) { return map.get(sku) || 0; }
  _log(sku, delta, reason, ref) { this.ledger.push({ seq: ++this._seq, sku, delta, reason, ref: ref || null }); }

  /** Goods receiving: units land quarantined until inspection passes. */
  receive(sku, qty, ref) { this.quarantined.set(sku, this._get(this.quarantined, sku) + qty); this._log(sku, 0, `received_quarantine:${qty}`, ref); }
  /** Inspection result: pass -> eligible on-hand, fail -> written off. */
  inspect(sku, passed, failed, ref) {
    const q = this._get(this.quarantined, sku);
    if (passed + failed > q) throw new Error('inspect exceeds quarantined units');
    this.quarantined.set(sku, q - passed - failed);
    this.onHand.set(sku, this._get(this.onHand, sku) + passed);
    this._log(sku, passed, `inspection_pass`, ref);
    if (failed) this._log(sku, 0, `inspection_fail:${failed}`, ref);
  }

  reservedFor(sku, channel) {
    let n = 0;
    for (const r of this.reservations.values()) if (r.status === 'active' && r.sku === sku && (!channel || r.channel === channel)) n += r.qty;
    return n;
  }

  /** Available-to-promise for a single component SKU. */
  atpComponent(sku, channel) {
    const base = this._get(this.onHand, sku) - this.reservedFor(sku) - this._get(this.safety, sku);
    const cap = this.caps.get(`${sku}|${channel}`);
    if (channel && cap != null) return { atp: Math.max(0, Math.min(base, cap - this.reservedFor(sku, channel))), cap };
    return { atp: Math.max(0, base), cap: null };
  }

  /** ATP for any sellable SKU, bundles resolved to the limiting component. */
  atp(sku, channel) {
    const comps = this.bundles.get(sku);
    if (!comps) return this.atpComponent(sku, channel).atp;
    return Math.min(...comps.map((c) => Math.floor(this.atpComponent(c.sku, channel).atp / c.qty)));
  }

  /** All-or-nothing reservation. Bundles deduct components. Throws InsufficientStock and changes nothing on failure. */
  reserve(refId, sku, qty, channel) {
    if (!Number.isInteger(qty) || qty < 1) throw new Error('qty must be a positive integer');
    const needs = (this.bundles.get(sku) || [{ sku, qty: 1 }]).map((c) => ({ sku: c.sku, qty: c.qty * qty }));
    for (const n of needs) {
      const { atp, cap } = this.atpComponent(n.sku, channel);
      if (atp < n.qty) throw new InsufficientStock(n.sku, n.qty, atp, cap);
    }
    const ids = [];
    for (const n of needs) {
      const id = `res_${++this._seq}`;
      this.reservations.set(id, { sku: n.sku, qty: n.qty, channel, status: 'active', refId });
      this._log(n.sku, 0, `reserve:${n.qty}`, refId);
      ids.push(id);
    }
    return ids;
  }

  release(reservationIds) {
    for (const id of reservationIds) {
      const r = this.reservations.get(id);
      if (r && r.status === 'active') { r.status = 'released'; this._log(r.sku, 0, `release:${r.qty}`, r.refId); }
    }
  }

  /** Ship: the reservation converts into a physical decrement. */
  commit(reservationIds) {
    for (const id of reservationIds) {
      const r = this.reservations.get(id);
      if (!r || r.status !== 'active') throw new Error(`reservation ${id} not active`);
      r.status = 'committed';
      this.onHand.set(r.sku, this._get(this.onHand, r.sku) - r.qty);
      this.fulfilledUnits += r.qty;
      this._log(r.sku, -r.qty, 'ship', r.refId);
    }
  }

  /** Cycle count. Returns variances; applying them writes ledger rows. Real stock always wins over the system number. */
  reconcile(counted, apply = false) {
    const variances = [];
    for (const [sku, qty] of Object.entries(counted)) {
      const book = this._get(this.onHand, sku);
      if (book !== qty) {
        variances.push({ sku, book, counted: qty, delta: qty - book });
        if (apply) { this.onHand.set(sku, qty); this._log(sku, qty - book, 'cycle_count_adjustment'); }
      }
    }
    return variances;
  }

  /** Convert physical stock to channel-published quantities (never publishes negative). */
  publishableQty(sku, channel, bufferPct = 0) {
    return Math.max(0, Math.floor(this.atp(sku, channel) * (1 - bufferPct)));
  }

  // ---- D-6: inventory statuses, controlled preorders, waitlist -----------------------------------------------------
  /** Written-off units leave sellable on-hand immediately (reserved units cannot be written off). */
  markDamaged(sku, qty, ref) {
    const free = this._get(this.onHand, sku) - this.reservedFor(sku);
    if (qty > free) throw new Error('cannot write off reserved units');
    this.onHand.set(sku, this._get(this.onHand, sku) - qty);
    this.damaged.set(sku, this._get(this.damaged, sku) + qty);
    this._log(sku, -qty, 'damaged', ref);
  }

  /** Register an inbound supplier shipment. Only CONFIRMED shipments with a supplier-backed date can back preorders. */
  addInbound(sku, qty, { expectedShipDate = null, confirmed = false, ref = null } = {}) {
    const id = `inb_${++this._seq}`;
    this.inbound.push({ id, sku, qty, expectedShipDate, confirmed: !!confirmed, ref });
    return id;
  }

  confirmedInboundUnits(sku) {
    return this.inbound.filter((i) => i.sku === sku && i.confirmed && i.expectedShipDate).reduce((a, i) => a + i.qty, 0);
  }
  openPreorderUnits(sku) {
    let n = 0; for (const p of this.preorders.values()) if (p.sku === sku && p.status === 'open') n += p.qty; return n;
  }
  /** Units still available to preorder: supplier-confirmed inbound minus open preorders. Never negative. */
  preorderCapacityComponent(sku) { return Math.max(0, this.confirmedInboundUnits(sku) - this.openPreorderUnits(sku)); }
  preorderCapacity(sku) {
    const comps = this.bundles.get(sku);
    if (!comps) return this.preorderCapacityComponent(sku);
    return Math.min(...comps.map((c) => Math.floor(this.preorderCapacityComponent(c.sku) / c.qty)));
  }
  earliestShipDate(sku) {
    const comps = this.bundles.get(sku) || [{ sku, qty: 1 }];
    const dates = comps.map((c) => this.inbound.filter((i) => i.sku === c.sku && i.confirmed && i.expectedShipDate).map((i) => i.expectedShipDate).sort()[0] || null);
    return dates.includes(null) ? null : dates.sort().slice(-1)[0];   // a bundle ships when its LAST component is due
  }

  /**
   * What may this channel sell right now?
   *  in_stock | preorder | waitlist | out_of_stock
   * Preorder requires: a channel with verified preorder capability, supplier-confirmed inbound with a date, and capacity left.
   * Amazon and TikTok Shop only ever receive physically available stock until their preorder rules are verified.
   */
  sellMode(sku, channel) {
    if (this.atp(sku, channel) > 0) return 'in_stock';
    if (this.preorderChannels.has(channel) && this.preorderCapacity(sku) > 0 && this.earliestShipDate(sku)) return 'preorder';
    return this.preorderChannels.has(channel) ? 'waitlist' : 'out_of_stock';
  }

  /** Atomic controlled preorder (all components or none). Does not touch on-hand. */
  reservePreorder(refId, sku, qty, channel) {
    if (!this.preorderChannels.has(channel)) throw new Error(`preorders are not enabled for channel ${channel}`);
    if (!Number.isInteger(qty) || qty < 1) throw new Error('qty must be a positive integer');
    if (!this.earliestShipDate(sku)) throw new Error('no supplier-backed ship date: use the waitlist instead of a paid preorder');
    const cap = this.preorderCapacity(sku);
    if (qty > cap) throw new InsufficientStock(sku, qty, cap, null);
    const needs = (this.bundles.get(sku) || [{ sku, qty: 1 }]).map((c) => ({ sku: c.sku, qty: c.qty * qty }));
    const ids = [];
    for (const n of needs) {
      const id = `pre_${++this._seq}`;
      this.preorders.set(id, { sku: n.sku, qty: n.qty, channel, refId, status: 'open' });
      this._log(n.sku, 0, `preorder:${n.qty}`, refId);
      ids.push(id);
    }
    return { ids, shipDate: this.earliestShipDate(sku) };
  }

  cancelPreorder(ids) { for (const id of ids) { const p = this.preorders.get(id); if (p && p.status === 'open') p.status = 'cancelled'; } }

  /** After received stock passes inspection, convert the OLDEST open preorders into real reservations (first come, first served). */
  allocatePreorders(sku) {
    const allocated = [];
    const open = [...this.preorders.entries()].filter(([, p]) => p.sku === sku && p.status === 'open');
    for (const [id, p] of open) {
      if (this.atpComponent(sku).atp < p.qty) break;
      const resId = `res_${++this._seq}`;
      this.reservations.set(resId, { sku, qty: p.qty, channel: p.channel, status: 'active', refId: p.refId });
      p.status = 'allocated';
      this._log(sku, 0, `preorder_allocated:${p.qty}`, p.refId);
      allocated.push({ preorderId: id, reservationId: resId, refId: p.refId });
    }
    return allocated;
  }

  /** Unpaid interest only. Never counted as a sale, never reserves stock. */
  joinWaitlist(sku, email) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('invalid email');
    if (!this.waitlist.has(sku)) this.waitlist.set(sku, new Set());
    this.waitlist.get(sku).add(email.toLowerCase());
    return this.waitlist.get(sku).size;
  }

  /** The eight statuses required by D-6, per SKU. */
  status(sku) {
    return {
      in_stock: Math.max(0, this._get(this.onHand, sku) - this.reservedFor(sku)),
      reserved: this.reservedFor(sku),
      confirmed_inbound: this.confirmedInboundUnits(sku),
      preorder: this.openPreorderUnits(sku),
      waitlist: (this.waitlist.get(sku) || new Set()).size,
      out_of_stock: this.atp(sku) === 0 && this.preorderCapacity(sku) === 0,
      damaged: this._get(this.damaged, sku),
      under_quality_inspection: this._get(this.quarantined, sku),
    };
  }

  /** Paid preorders are reported separately from fulfilled product sales; waitlist registrations are not sales at all. */
  salesReport() {
    let paidPreorderUnitsOpen = 0; let paidPreorderUnitsAllocated = 0;
    for (const p of this.preorders.values()) { if (p.status === 'open') paidPreorderUnitsOpen += p.qty; if (p.status === 'allocated') paidPreorderUnitsAllocated += p.qty; }
    const waitlistRegistrations = [...this.waitlist.values()].reduce((a, s) => a + s.size, 0);
    return { fulfilledUnits: this.fulfilledUnits, paidPreorderUnitsOpen, paidPreorderUnitsAllocated, waitlistRegistrations, waitlistCountedAsSales: 0 };
  }

  /** Low-stock and backlog alerts for the ops dashboard. */
  alerts(sku, { lowStockUnits = 20, dailyVelocity = 0 } = {}) {
    const out = [];
    const atp = this.atp(sku);
    if (atp === 0) out.push('out_of_stock');
    else if (atp <= lowStockUnits) out.push('low_stock');
    if (dailyVelocity > 0 && atp / dailyVelocity < 7) out.push('under_7_days_of_cover');
    if (this.openPreorderUnits(sku) > 0 && this.confirmedInboundUnits(sku) === 0) out.push('preorders_without_confirmed_inbound');
    return out;
  }
}
