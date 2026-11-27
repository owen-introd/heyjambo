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
}
