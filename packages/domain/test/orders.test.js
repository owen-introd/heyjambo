import test from 'node:test';
import assert from 'node:assert/strict';
import { toCents, STATES, TRANSITIONS, canTransition, transition, normalizeShopifyOrder, ingest, addShipment, isFullyShipped, validateCanonical, IllegalTransition } from '../src/orders.js';

const shopifyPayload = {
  id: 820982911946154500, name: '#1001', email: 'Buyer@Example.com', created_at: '2026-12-01T15:00:00Z', currency: 'USD',
  financial_status: 'paid', subtotal_price: '49.98', total_discounts: '5.00', total_tax: '3.50', total_price: '53.48',
  shipping_lines: [{ price: '5.00' }], discount_codes: [{ code: 'amara10' }],
  shipping_address: { name: 'A Buyer', address1: '1 Main St', city: 'Austin', province_code: 'TX', zip: '78701', country_code: 'US' },
  line_items: [
    { id: 1, sku: 'JAMBO-CARD', quantity: 1, price: '24.99', properties: [{ name: 'personalization_text', value: 'Amara' }, { name: '_internal', value: 'x' }] },
    { id: 2, sku: 'JAMBO-DOT', quantity: 1, price: '24.99', properties: [] },
  ],
};

test('toCents avoids float errors and rounds half up', () => {
  assert.equal(toCents('24.99'), 2499);
  assert.equal(toCents('0.1'), 10);
  assert.equal(toCents('1,024.50'), 102450);
  assert.equal(toCents('19.995'), 2000);
  assert.equal(toCents('-5.00'), -500);
  assert.equal(toCents(null), 0);
  assert.throws(() => toCents('abc'));
});

test('every state has a transition entry and every target is a known state', () => {
  for (const s of STATES) assert.ok(Array.isArray(TRANSITIONS[s]), `missing transitions for ${s}`);
  for (const [from, tos] of Object.entries(TRANSITIONS)) for (const to of tos) assert.ok(STATES.includes(to), `${from} -> unknown ${to}`);
});

test('shopify normalisation preserves marketplace ids, integer cents, personalization and codes', () => {
  const o = normalizeShopifyOrder(shopifyPayload);
  assert.equal(o.idempotencyKey, 'shopify:820982911946154500');
  assert.equal(o.channelOrderNumber, '#1001');
  assert.equal(o.customer.email, 'buyer@example.com');
  assert.equal(o.totals.totalCents, 5348);
  assert.equal(o.totals.shippingCents, 500);
  assert.equal(o.lines[0].unitPriceCents, 2499);
  assert.deepEqual(o.lines[0].personalization.fields, { personalization_text: 'Amara' }); // underscore props are internal and dropped
  assert.equal(o.lines[1].personalization, null);
  assert.deepEqual(o.attribution.discountCodes, ['amara10']);
});

test('ingest is idempotent on the idempotency key', () => {
  const store = new Map();
  const a = ingest(store, normalizeShopifyOrder(shopifyPayload));
  const b = ingest(store, normalizeShopifyOrder(shopifyPayload));
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(store.size, 1);
});

test('canonical validation rejects unmapped SKU and bad qty', () => {
  const o = normalizeShopifyOrder(shopifyPayload);
  assert.throws(() => validateCanonical({ ...o, lines: [{ ...o.lines[0], sku: null }] }), /sku missing/);
  assert.throws(() => validateCanonical({ ...o, lines: [{ ...o.lines[0], qty: 0 }] }), /qty/);
});

test('happy path with personalization guard, split shipment and refund', () => {
  let o = normalizeShopifyOrder(shopifyPayload);
  o = transition(o, 'validated');
  o = transition(o, 'payment_confirmed');
  o = transition(o, 'awaiting_personalization');
  o = transition(o, 'awaiting_artwork_approval');
  o = transition(o, 'allocated');
  // guard: cannot be ready until reserved and artwork approved
  assert.throws(() => transition(o, 'ready_to_fulfill'), /not every line is reserved/);
  o = { ...o, lines: o.lines.map((l) => ({ ...l, reserved: true })) };
  assert.throws(() => transition(o, 'ready_to_fulfill'), /without approved artwork/);
  o = { ...o, lines: o.lines.map((l) => (l.personalization ? { ...l, personalization: { ...l.personalization, approvedArtworkHash: 'abc' } } : l)) };
  o = transition(o, 'ready_to_fulfill');
  o = transition(o, 'in_fulfillment');
  assert.throws(() => transition(o, 'shipped'), /not all quantity/);
  o = addShipment(o, { id: 's1', tracking: '9400', lines: [{ channelLineId: '2', qty: 1 }] });
  o = transition(o, 'partially_shipped');
  assert.equal(isFullyShipped(o), false);
  o = addShipment(o, { id: 's2', tracking: '9401', lines: [{ channelLineId: '1', qty: 1 }] });
  assert.equal(isFullyShipped(o), true);
  o = transition(o, 'shipped');
  o = transition(o, 'delivered');
  o = transition(o, 'return_requested');
  o = transition(o, 'returned');
  o = transition(o, 'refund_pending');
  assert.throws(() => transition(o, 'refunded'), /refundId/);
  o = transition(o, 'refunded', { refundId: 'r1' });
  assert.equal(o.state, 'refunded');
  assert.ok(o.events.length >= 12);
  assert.deepEqual(TRANSITIONS.refunded, []);
});

test('illegal transitions and over-shipment are rejected; exception needs a reason', () => {
  let o = normalizeShopifyOrder(shopifyPayload);
  assert.throws(() => transition(o, 'shipped'), IllegalTransition);
  assert.equal(canTransition('delivered', 'received'), false);
  assert.throws(() => transition(o, 'exception'), /reason/);
  o = transition(o, 'exception', { reason: 'unmapped sku' });
  o = transition(o, 'validated');
  assert.throws(() => addShipment(o, { id: 'x', lines: [{ channelLineId: '1', qty: 5 }] }), /Over-shipment/);
  assert.equal(o.events.at(-1).to, 'validated');
});

test('transition is pure (input order is not mutated)', () => {
  const o = normalizeShopifyOrder(shopifyPayload);
  const before = JSON.stringify(o);
  transition(o, 'validated');
  assert.equal(JSON.stringify(o), before);
});
