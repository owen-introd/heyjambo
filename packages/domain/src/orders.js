// Canonical order model + order state machine for JAMBO.
// STATUS: Code implemented; locally unit-tested with fixtures only. Not connected to any live store.

/** Parse a decimal money string ("24.99", "1,024.5") to integer cents without floating point. */
export function toCents(value) {
  if (value === null || value === undefined || value === '') return 0;
  const s = String(value).trim().replace(/,/g, '');
  const m = /^(-?)(\d+)(?:\.(\d{1,}))?$/.exec(s);
  if (!m) throw new Error(`Invalid money value: ${value}`);
  const sign = m[1] === '-' ? -1 : 1;
  const frac = (m[3] || '').padEnd(2, '0');
  // round half up on third decimal if present
  let cents = parseInt(m[2], 10) * 100 + parseInt(frac.slice(0, 2), 10);
  if (frac.length > 2 && frac.charCodeAt(2) >= 53) cents += 1;
  return sign * cents;
}

export const STATES = Object.freeze([
  'received', 'validated', 'payment_confirmed', 'awaiting_stock', 'awaiting_personalization',
  'awaiting_artwork_approval', 'allocated', 'ready_to_fulfill', 'in_fulfillment', 'partially_shipped',
  'shipped', 'delivered', 'completed', 'on_hold', 'return_requested', 'returned', 'refund_pending',
  'refunded', 'cancelled', 'exception',
]);

const RECOVERY = ['validated', 'payment_confirmed', 'awaiting_stock', 'awaiting_personalization',
  'awaiting_artwork_approval', 'allocated', 'ready_to_fulfill', 'in_fulfillment', 'shipped', 'on_hold', 'cancelled'];

/** Allowed transitions. Everything not listed is illegal. The SQL trigger table is generated from this object. */
export const TRANSITIONS = Object.freeze({
  received: ['validated', 'exception', 'cancelled', 'on_hold'],
  validated: ['payment_confirmed', 'on_hold', 'cancelled', 'exception'],
  payment_confirmed: ['awaiting_personalization', 'awaiting_stock', 'allocated', 'on_hold', 'cancelled', 'exception'],
  awaiting_stock: ['allocated', 'on_hold', 'cancelled', 'exception'],
  awaiting_personalization: ['awaiting_artwork_approval', 'on_hold', 'cancelled', 'exception'],
  awaiting_artwork_approval: ['allocated', 'awaiting_stock', 'awaiting_personalization', 'on_hold', 'cancelled', 'exception'],
  allocated: ['ready_to_fulfill', 'awaiting_stock', 'on_hold', 'cancelled', 'exception'],
  ready_to_fulfill: ['in_fulfillment', 'on_hold', 'cancelled', 'exception'],
  in_fulfillment: ['partially_shipped', 'shipped', 'on_hold', 'cancelled', 'exception'],
  partially_shipped: ['partially_shipped', 'shipped', 'refund_pending', 'exception'],
  shipped: ['delivered', 'return_requested', 'refund_pending', 'exception'],
  delivered: ['completed', 'return_requested', 'refund_pending', 'exception'],
  completed: ['return_requested', 'refund_pending'],
  on_hold: ['validated', 'payment_confirmed', 'awaiting_stock', 'awaiting_personalization', 'awaiting_artwork_approval',
    'allocated', 'ready_to_fulfill', 'in_fulfillment', 'cancelled', 'exception'],
  return_requested: ['returned', 'completed', 'exception'],
  returned: ['refund_pending', 'refunded'],
  refund_pending: ['refunded', 'exception'],
  cancelled: ['refund_pending', 'refunded'],
  refunded: [],
  exception: RECOVERY,
});

export const TERMINAL = Object.freeze(['refunded']);

export function canTransition(from, to) {
  return Array.isArray(TRANSITIONS[from]) && TRANSITIONS[from].includes(to);
}

export class IllegalTransition extends Error {
  constructor(from, to, reason) {
    super(`Illegal order transition ${from} -> ${to}${reason ? `: ${reason}` : ''}`);
    this.name = 'IllegalTransition';
    this.from = from;
    this.to = to;
  }
}

/** Business guards that sit on top of the bare transition table. */
function guard(order, to, ctx) {
  const personalized = order.lines.filter((l) => l.personalization);
  if (to === 'ready_to_fulfill') {
    if (order.lines.some((l) => !l.reserved)) throw new IllegalTransition(order.state, to, 'not every line is reserved');
    if (personalized.some((l) => l.personalization.approvedArtworkHash == null)) {
      throw new IllegalTransition(order.state, to, 'personalized line without approved artwork');
    }
  }
  if (to === 'shipped') {
    const fullyShipped = order.lines.every((l) => (l.shippedQty || 0) >= l.qty);
    if (!fullyShipped) throw new IllegalTransition(order.state, to, 'not all quantity has shipped (use partially_shipped)');
    if (!order.shipments.length) throw new IllegalTransition(order.state, to, 'no shipment recorded');
  }
  if (to === 'partially_shipped' && !order.shipments.length) {
    throw new IllegalTransition(order.state, to, 'no shipment recorded');
  }
  if (to === 'exception' && !(ctx && ctx.reason)) {
    throw new IllegalTransition(order.state, to, 'exception requires a reason');
  }
  if (to === 'refunded' && !(ctx && ctx.refundId)) {
    throw new IllegalTransition(order.state, to, 'refund requires refundId');
  }
}

/** Pure function: returns a NEW order with the transition and an audit event appended. */
export function transition(order, to, ctx = {}) {
  if (!STATES.includes(to)) throw new IllegalTransition(order.state, to, 'unknown state');
  if (!canTransition(order.state, to)) throw new IllegalTransition(order.state, to);
  guard(order, to, ctx);
  const at = ctx.at || new Date().toISOString();
  return {
    ...order,
    state: to,
    events: [...order.events, { type: 'state_changed', from: order.state, to, at, actor: ctx.actor || 'system', reason: ctx.reason || null }],
  };
}

/** Normalise a Shopify orders/create style payload into the canonical order. Fixture-tested; not verified against a live store. */
export function normalizeShopifyOrder(payload, opts = {}) {
  if (!payload || payload.id == null) throw new Error('Shopify payload missing id');
  const lines = (payload.line_items || []).map((li) => {
    const props = Object.fromEntries((li.properties || []).map((p) => [p.name, p.value]));
    const personalization = props._jambo_personalization === 'true' || props.personalization_text
      ? { fields: Object.fromEntries(Object.entries(props).filter(([k]) => !k.startsWith('_'))), approvedArtworkHash: null }
      : null;
    return {
      channelLineId: String(li.id),
      sku: li.sku || null,
      qty: li.quantity,
      unitPriceCents: toCents(li.price),
      personalization,
      reserved: false,
      shippedQty: 0,
    };
  });
  const order = {
    idempotencyKey: `shopify:${payload.id}`,
    channel: 'shopify',
    channelOrderId: String(payload.id),
    channelOrderNumber: payload.name || null,
    placedAt: payload.created_at,
    currency: payload.currency || 'USD',
    customer: { email: payload.email ? String(payload.email).toLowerCase() : null, channelCustomerId: payload.customer ? String(payload.customer.id) : null },
    shipTo: payload.shipping_address
      ? {
          name: payload.shipping_address.name, address1: payload.shipping_address.address1, address2: payload.shipping_address.address2 || null,
          city: payload.shipping_address.city, region: payload.shipping_address.province_code, postal: payload.shipping_address.zip,
          country: payload.shipping_address.country_code,
        }
      : null,
    lines,
    totals: {
      subtotalCents: toCents(payload.subtotal_price),
      discountCents: toCents(payload.total_discounts),
      shippingCents: (payload.shipping_lines || []).reduce((a, s) => a + toCents(s.price), 0),
      taxCents: toCents(payload.total_tax),
      totalCents: toCents(payload.total_price),
    },
    financialStatus: payload.financial_status || null,
    shipByAt: opts.shipByAt || null,
    fulfillmentMode: 'merchant',
    attribution: { discountCodes: (payload.discount_codes || []).map((d) => d.code), landingSite: payload.landing_site || null },
    state: 'received',
    shipments: [],
    events: [{ type: 'received', at: new Date().toISOString(), actor: 'webhook' }],
  };
  validateCanonical(order);
  return order;
}

/** Marketplace adapters must produce this shape. Used by Amazon/TikTok adapters (to be built with sandbox access). */
export function validateCanonical(o) {
  const errs = [];
  if (!o.idempotencyKey || !o.idempotencyKey.startsWith(`${o.channel}:`)) errs.push('idempotencyKey must be channel:channelOrderId');
  if (!o.channelOrderId) errs.push('channelOrderId required (marketplace ids are preserved)');
  if (!Array.isArray(o.lines) || o.lines.length === 0) errs.push('at least one line');
  for (const l of o.lines || []) {
    if (!l.sku) errs.push(`line ${l.channelLineId}: sku missing (unmapped SKU)`);
    if (!Number.isInteger(l.qty) || l.qty < 1) errs.push(`line ${l.channelLineId}: qty must be positive integer`);
    if (!Number.isInteger(l.unitPriceCents)) errs.push(`line ${l.channelLineId}: price must be integer cents`);
  }
  if (errs.length) throw new Error(`Canonical order invalid: ${errs.join('; ')}`);
  return true;
}

/** Idempotent ingest into a store (Map). Returns {created, order}. */
export function ingest(store, order) {
  const existing = store.get(order.idempotencyKey);
  if (existing) return { created: false, order: existing };
  store.set(order.idempotencyKey, order);
  return { created: true, order };
}

/** Record a (possibly partial) shipment and return the updated order. Split shipments supported. */
export function addShipment(order, shipment) {
  const lines = order.lines.map((l) => ({ ...l }));
  for (const sl of shipment.lines) {
    const line = lines.find((l) => l.channelLineId === sl.channelLineId);
    if (!line) throw new Error(`Unknown line ${sl.channelLineId}`);
    if ((line.shippedQty || 0) + sl.qty > line.qty) throw new Error(`Over-shipment on line ${sl.channelLineId}`);
    line.shippedQty = (line.shippedQty || 0) + sl.qty;
  }
  return { ...order, lines, shipments: [...order.shipments, { ...shipment }] };
}

export function isFullyShipped(order) {
  return order.lines.every((l) => (l.shippedQty || 0) >= l.qty);
}
