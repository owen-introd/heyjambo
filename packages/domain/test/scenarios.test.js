// Component-level executions of the assignment's 14 mandatory scenarios.
// IMPORTANT: these run against in-memory fixtures. They are NOT end-to-end tests: no Shopify, Amazon, TikTok, carrier or device is involved.
// Scenarios 1-4 (as written) need real sandboxes/samples and are NOT executed here; only their testable components are exercised.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { normalizeShopifyOrder, ingest, transition, addShipment } from '../src/orders.js';
import { InventoryBook, InsufficientStock } from '../src/inventory.js';
import { WebhookInbox, Outbox, verifyShopifyHmac, RateLimited, TokenBucket } from '../src/webhooks.js';
import { newDevice, deviceTransition, issueClaim, claimDevice, resetReturnedDevice, buildTagUrl, bindProfile } from '../src/nfc.js';
import { resolveTap } from '../src/resolver.js';
import { routeOrder } from '../src/router.js';
import { commissionCents } from '../src/attribution.js';
import { simulate, burst } from '../src/simulator.js';

const SECRET = 's3cret';
const sign = (b) => createHmac('sha256', SECRET).update(b).digest('base64');
const payload = (id, sku = 'DOT', qty = 1) => ({
  id, name: `#${id}`, email: `b${id}@example.com`, created_at: '2026-12-10T10:00:00Z', currency: 'USD', subtotal_price: '14.99', total_discounts: '0.00', total_tax: '0.00', total_price: '14.99',
  shipping_lines: [], line_items: [{ id: id * 10, sku, quantity: qty, price: '14.99', properties: [] }],
});

function makeSystem({ stock = {}, bundles = {} } = {}) {
  const book = new InventoryBook();
  for (const [sku, n] of Object.entries(stock)) { book.receive(sku, n, 'PO'); book.inspect(sku, n, 0, 'PO'); }
  for (const [b, comps] of Object.entries(bundles)) book.defineBundle(b, comps);
  const orders = new Map(); const reservations = new Map();
  const outbox = new Outbox({ maxAttempts: 3, baseDelayMs: 1000 });
  const inbox = new WebhookInbox({ verify: (p, raw, h) => verifyShopifyHmac(raw, h['x-shopify-hmac-sha256'], SECRET), outbox });
  const handlers = {
    'shopify.orders/create': async (raw) => {
      const o0 = normalizeShopifyOrder(raw);
      const { created, order } = ingest(orders, o0);
      if (!created) return;                                      // idempotent: a replay changes nothing
      let o = transition(order, 'validated'); o = transition(o, 'payment_confirmed');
      try {
        const ids = o.lines.flatMap((l) => book.reserve(`${o.idempotencyKey}/${l.channelLineId}`, l.sku, l.qty, 'shopify'));
        reservations.set(o.idempotencyKey, ids);
        o = transition(o, 'allocated');
      } catch (e) { if (!(e instanceof InsufficientStock)) throw e; o = transition(o, 'awaiting_stock'); }
      orders.set(o.idempotencyKey, o);
    },
  };
  const deliver = (raw, deliveryId) => { const body = JSON.stringify(raw); return inbox.receive({ provider: 'shopify', deliveryId, topic: 'orders/create', rawBody: body, headers: { 'x-shopify-hmac-sha256': sign(body) } }); };
  return { book, orders, reservations, outbox, inbox, handlers, deliver };
}

test('Scenario 5 (component level) - bundle reserves and deducts every component', () => {
  const s = makeSystem({ stock: { CARD: 10, DOT: 10, BAND: 10 }, bundles: { COLLECTION: [{ sku: 'CARD', qty: 1 }, { sku: 'DOT', qty: 1 }, { sku: 'BAND', qty: 1 }] } });
  const ids = s.book.reserve('o1', 'COLLECTION', 2, 'shopify');
  assert.equal(ids.length, 3);
  for (const sku of ['CARD', 'DOT', 'BAND']) assert.equal(s.book.reservedFor(sku), 2);
  s.book.commit(ids);
  for (const sku of ['CARD', 'DOT', 'BAND']) assert.equal(s.book.onHand.get(sku), 8);
  assert.equal(s.book.atp('COLLECTION'), 8);
});

test('Scenario 6 (component level) - the same order delivered many times creates one order, one reservation', async () => {
  const s = makeSystem({ stock: { DOT: 5 } });
  const p = payload(1001);
  assert.equal(s.deliver(p, 'wh-A').status, 'accepted');
  assert.equal(s.deliver(p, 'wh-A').status, 'duplicate');          // same delivery redelivered
  assert.equal(s.deliver(p, 'wh-B').status, 'accepted');           // Shopify retry/other subscription: new delivery id, same order
  assert.equal(s.deliver(p, 'wh-C').status, 'accepted');
  const r = await s.outbox.drain(s.handlers, 0);
  assert.equal(r.done, 3);
  assert.equal(s.orders.size, 1);
  assert.equal(s.book.reservedFor('DOT'), 1);                      // deducted once
  assert.equal(s.book.atp('DOT'), 4);
});

test('Scenario 7 (component level) - three channels race for the last 10 units without overselling', () => {
  const book = new InventoryBook();
  book.receive('DOT', 10, 'PO'); book.inspect('DOT', 10, 0, 'PO');
  book.setChannelCap('DOT', 'tiktok', 4); book.setChannelCap('DOT', 'amazon', 3);
  const wins = { shopify: 0, tiktok: 0, amazon: 0 };
  for (let i = 0; i < 60; i++) { const ch = ['tiktok', 'amazon', 'shopify'][i % 3]; try { book.reserve(`r${i}`, 'DOT', 1, ch); wins[ch]++; } catch (e) { assert.ok(e instanceof InsufficientStock); } }
  assert.equal(wins.tiktok, 4); assert.equal(wins.amazon, 3); assert.equal(wins.shopify, 3);
  assert.equal(wins.tiktok + wins.amazon + wins.shopify, 10);
  assert.equal(book.atp('DOT'), 0);
});

test('Scenario 8 (component level) - 1,000 orders in a day are durably recorded, stock is protected, backlog is visible', async () => {
  const s = makeSystem({ stock: { DOT: 600 } });
  for (let i = 1; i <= 1000; i++) assert.equal(s.deliver(payload(5000 + i), `wh-${i}`).status, 'accepted');
  assert.equal(s.outbox.items.size, 1000);                          // everything is queued before any processing: nothing lost if workers are slow
  const r = await s.outbox.drain(s.handlers, 0);
  assert.equal(r.done, 1000);
  assert.equal(s.orders.size, 1000);
  const states = {}; for (const o of s.orders.values()) states[o.state] = (states[o.state] || 0) + 1;
  assert.deepEqual(states, { allocated: 600, awaiting_stock: 400 });   // 400 visibly waiting for stock, not oversold
  assert.equal(s.book.reservedFor('DOT'), 600);
  const sim = simulate(burst(600, 24), { staff: 3 });
  assert.ok(sim.peakBacklog > 0 && sim.shipped === 600, 'fulfilment backlog is computable and visible');
});

test('Scenario 9 (component level) - provider rejects: retries, then reroutes by rule, then escalates', async () => {
  const P = (id, cost, extra = {}) => ({ id, personalization: false, channels: ['shopify'], stock: { DOT: 5 }, capacityLeft: 10, costPerOrderCents: cost, handlingHours: 24, marketplaceLabelApi: false, ...extra });
  const order = { channel: 'shopify', fulfillmentMode: 'merchant', shipByAt: null, lines: [{ sku: 'DOT', qty: 1, personalization: null }] };
  const providers = [P('austin', 300), P('3pl', 700), P('mcf', 900)];
  assert.equal(routeOrder(order, providers).provider, 'austin');
  const outbox = new Outbox({ maxAttempts: 3, baseDelayMs: 1000 });
  outbox.enqueue({ type: 'fulfil.austin', payload: { order: 1 } });
  const down = { 'fulfil.austin': async () => { throw new Error('austin printer offline'); } };
  await outbox.drain(down, 0); await outbox.drain(down, 1000); const last = await outbox.drain(down, 3000);
  assert.equal(last.dead, 1);                                       // retries exhausted -> dead letter -> operator/auto reroute
  const rerouted = routeOrder(order, providers.filter((p) => p.id !== 'austin'));
  assert.equal(rerouted.provider, '3pl');
  assert.equal(routeOrder(order, []).status, 'exception');          // nothing eligible -> escalates, never silently drops
});

test('Scenario 10 (component level) - return and refund restock inventory, reverse commission, reach terminal refunded state', () => {
  const book = new InventoryBook(); book.receive('DOT', 5, 'PO'); book.inspect('DOT', 5, 0, 'PO');
  let o = normalizeShopifyOrder({ ...payload(2001), subtotal_price: '14.99', total_price: '14.99', discount_codes: [{ code: 'AMARA10' }] });
  const ids = book.reserve('o', 'DOT', 1, 'shopify'); book.commit(ids);
  o = transition(o, 'validated'); o = transition(o, 'payment_confirmed'); o = transition(o, 'allocated');
  o = { ...o, lines: o.lines.map((l) => ({ ...l, reserved: true })) };
  o = transition(o, 'ready_to_fulfill'); o = transition(o, 'in_fulfillment');
  o = addShipment(o, { id: 's', tracking: 'T', lines: [{ channelLineId: o.lines[0].channelLineId, qty: 1 }] });
  o = transition(o, 'shipped'); o = transition(o, 'delivered'); o = transition(o, 'return_requested'); o = transition(o, 'returned');
  assert.equal(book.onHand.get('DOT'), 4);
  book.receive('DOT', 1, 'RMA'); book.inspect('DOT', 1, 0, 'RMA');   // returned unit re-enters only after inspection
  assert.equal(book.onHand.get('DOT'), 5);
  assert.equal(commissionCents(o, 0.2), 299);
  assert.equal(commissionCents(o, 0.2, 1499), 0);                    // full refund reverses the commission
  o = transition(o, 'refund_pending'); o = transition(o, 'refunded', { refundId: 're_1' });
  assert.equal(o.state, 'refunded');
});

function shippedDevice() {
  let d = newDevice({ type: 'card', chip: 'NTAG213', batchId: 'B' });
  for (const s of ['programmed', 'qa_passed', 'in_stock', 'allocated', 'shipped']) d = deviceTransition(d, s);
  return issueClaim(d);
}

test('Scenario 11 (component level) - knowing only the public NFC/QR URL does not let anyone claim a device', () => {
  const { device, code } = shippedDevice();
  const url = buildTagUrl(device.token);
  const registry = new Map([[device.token, device]]);
  const tap = resolveTap(url.split('/t/')[1], registry, new Map());
  assert.equal(tap.location, `https://hello.heyjambo.com/activate?t=${device.token}`);
  assert.equal(tap.action, 'activate');                          // the tap only leads to a page that demands sign-in or a claim code
  assert.ok(!JSON.stringify(tap).includes(code) && !JSON.stringify(tap).includes(device.claim.hash));
  assert.throws(() => claimDevice(device, { customerId: 'attacker' }), /claim failed/);
  assert.throws(() => claimDevice(device, { customerId: 'attacker', code: 'GUESSGUESSGUESS0' }), /claim failed/);
  let d = device; for (let i = 0; i < 5; i++) { try { claimDevice(d, { customerId: 'attacker', code: 'AAAAAAAAAAAAAAAA', now: 0 }); } catch (e) { d = e.updated; } }
  assert.throws(() => claimDevice(d, { customerId: 'attacker', code: 'BBBBBBBBBBBBBBBB', now: 1 }), /locked/);    // brute force is rate limited
  assert.equal(resolveTap('not-a-token', registry, new Map()).status, 404);
  assert.deepEqual(resolveTap('0'.repeat(26), registry, new Map()), resolveTap('not-a-token', registry, new Map()));   // unknown and invalid look identical
});

test('Scenario 12 (component level) - a returned device is revoked, reset and cannot be claimed with the old code', () => {
  const { device, code } = shippedDevice();
  let d = claimDevice(device, { customerId: 'owner1', orderOwnerId: 'owner1' });
  d = bindProfile(d, { ownerId: 'owner1', profileId: 'p1' });      // device-to-profile association
  const profiles = new Map([['owner1', { slug: 'amara', public: true }]]);
  const registry = new Map([[d.token, d]]);
  assert.equal(resolveTap(d.token, registry, profiles).location, 'https://hello.heyjambo.com/u/amara');
  d = deviceTransition(d, 'returned');
  registry.set(d.token, d);
  assert.equal(resolveTap(d.token, registry, profiles).action, 'hello');   // the old owner's profile is no longer reachable from this device
  const { device: reset, newClaimCode } = resetReturnedDevice(d);
  let r = deviceTransition(reset, 'qa_passed'); r = deviceTransition(r, 'in_stock'); r = deviceTransition(r, 'allocated'); r = deviceTransition(r, 'shipped');
  assert.throws(() => claimDevice(r, { customerId: 'owner1', code }), /claim failed/);
  assert.equal(claimDevice(r, { customerId: 'owner2', code: newClaimCode }).ownerId, 'owner2');
});

test('Scenario 13 (component level) - provider 429s lose no orders, are not retried uncontrollably, and finish', async () => {
  // Fake provider: allows 5 calls per "second" window, answers 429 + Retry-After otherwise.
  let clock = 0; let calls = 0; let accepted = 0; let windowStart = 0; let inWindow = 0;
  const provider = () => {
    calls++;
    if (clock - windowStart >= 1000) { windowStart = clock; inWindow = 0; }
    if (inWindow >= 5) throw new RateLimited(1000 - (clock - windowStart) + 1);
    inWindow++; accepted++;
  };
  const outbox = new Outbox({ maxAttempts: 3, baseDelayMs: 1000, maxDeferrals: 50 });
  for (let i = 0; i < 100; i++) outbox.enqueue({ type: 'push', dedupeKey: `o${i}`, payload: { i } });
  let guard = 0;
  while ([...outbox.items.values()].some((i) => i.status === 'pending') && guard++ < 500) {
    await outbox.drain({ push: async () => provider() }, clock);
    clock += 100;
  }
  assert.equal(accepted, 100);                                       // every order delivered exactly once
  assert.equal(outbox.deadLetters().length, 0);
  assert.ok(calls < 100 * 3, `retry amplification bounded: ${calls} calls for 100 orders`);
  // proactive limiter: a Shopify-style cost bucket never admits more than capacity + refill
  let t = 0; const bucket = new TokenBucket({ capacity: 100, refillPerSec: 50, now: () => t });
  let admitted = 0; for (let ms = 0; ms < 2000; ms += 10) { t = ms; while (bucket.tryTake(10)) admitted += 10; }
  assert.ok(admitted <= 100 + 50 * 2 + 10, `admitted ${admitted} cost points`);
});
