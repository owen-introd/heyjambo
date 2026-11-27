// Delayed and out-of-order webhook delivery. The directive lists "duplicate and delayed webhooks" as a required test class; duplicates were
// covered (scenario 6), delayed and out-of-order delivery was not. These tests pin the safety properties.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeShopifyOrder, ingest, transition, IllegalTransition } from '../src/orders.js';

const payload = {
  id: 9001, name: '#9001', email: 'late@example.com', created_at: '2026-12-01T15:00:00Z', currency: 'USD', financial_status: 'paid',
  subtotal_price: '29.99', total_discounts: '0.00', total_tax: '0.00', total_price: '29.99', shipping_lines: [{ price: '0.00' }], discount_codes: [],
  shipping_address: { name: 'A', address1: '1 Main St', city: 'Austin', province_code: 'TX', zip: '78701', country_code: 'US' },
  line_items: [{ id: 1, sku: 'JMB-CRD-SIG', quantity: 1, price: '29.99', properties: [] }],
};
const shipped = () => {
  let o = normalizeShopifyOrder(payload);
  for (const s of ['validated', 'payment_confirmed', 'allocated']) o = transition(o, s);
  o = { ...o, lines: o.lines.map((l) => ({ ...l, reserved: true })) };
  for (const s of ['ready_to_fulfill', 'in_fulfillment']) o = transition(o, s);
  o = { ...o, lines: o.lines.map((l) => ({ ...l, shippedQty: l.qty })), shipments: [{ id: 's1', tracking: '9400', lines: o.lines.map((l) => ({ channelLineId: l.channelLineId, qty: l.qty })) }] };
  return transition(o, 'shipped');
};

test('a delayed duplicate of the original create event does not overwrite or rewind a shipped order', () => {
  const store = new Map(); const first = normalizeShopifyOrder(payload);
  ingest(store, first);
  store.set(first.idempotencyKey, shipped());                         // the order moved on while the duplicate was in flight
  const late = ingest(store, normalizeShopifyOrder(payload));         // the delayed delivery finally arrives
  assert.equal(late.created, false);
  assert.equal(late.order.state, 'shipped');
  assert.equal(store.size, 1);
});

test('a delayed "paid" event cannot move a shipped order backwards', () => {
  const o = shipped();
  assert.throws(() => transition(o, 'payment_confirmed'), IllegalTransition);
  assert.equal(o.state, 'shipped');                                    // transition is pure: input untouched
});

test('a delayed cancellation cannot cancel an order that has already shipped', () => {
  const o = shipped();
  assert.throws(() => transition(o, 'cancelled'), IllegalTransition);
  assert.equal(o.state, 'shipped');
});

test('a "paid" event arriving BEFORE the "create" event still yields exactly one order', () => {
  const store = new Map();
  const viaPaid = ingest(store, normalizeShopifyOrder({ ...payload, financial_status: 'paid' }));   // paid topic carries the full order payload
  const viaCreate = ingest(store, normalizeShopifyOrder({ ...payload, financial_status: 'pending' }));
  assert.equal(viaPaid.created, true); assert.equal(viaCreate.created, false);
  assert.equal(store.size, 1);
});

test('a stale event is detectable: an illegal transition is a signal to log and drop, never to apply', () => {
  const o = shipped();
  let dropped = 0;
  for (const stale of ['validated', 'payment_confirmed', 'allocated', 'ready_to_fulfill', 'in_fulfillment', 'cancelled']) {
    try { transition(o, stale); } catch (e) { if (e instanceof IllegalTransition) dropped++; else throw e; }
  }
  assert.equal(dropped, 6);
});
