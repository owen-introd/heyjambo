import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyCapacity, simulate, staffForSla, outsourceTriggers, costCompare, burst, DEFAULTS } from '../src/simulator.js';
import { routeOrder } from '../src/router.js';
import { EventDeduper, attribute, commissionCents } from '../src/attribution.js';

test('daily capacity follows the stated assumptions', () => {
  const c = dailyCapacity({ staff: 1 });
  // 8h * 60 * 0.8 = 384 min; per order 3 + 0.7 + 0.25*4 = 4.7 min => 81.7
  assert.equal(c.minutesPerOrder, 4.7);
  assert.equal(c.capacity, 81);
  assert.equal(dailyCapacity({ staff: 3 }).capacity, 245);
  assert.ok(dailyCapacity({ staff: 10, printers: 1, printerCardsPerHour: 20 }).capacity < dailyCapacity({ staff: 10 }).capacity, 'print capacity can be the bottleneck');
});

test('burst spreads orders over hours and conserves the total', () => {
  for (const [n, h] of [[1000, 24], [5000, 24], [100, 1], [1234, 50]]) assert.equal(burst(n, h).reduce((a, b) => a + b, 0), n);
  assert.deepEqual(burst(1000, 24), [1000]);
});

test('simulation conserves orders and every order ships eventually', () => {
  const r = simulate(burst(1000, 24), { staff: 1 });
  assert.equal(r.totalOrders, 1000);
  assert.equal(r.shipped, 1000);
  assert.equal(r.peakBacklog, 919);                 // 1,000 arrive on day 1, 81 ship that day
  assert.equal(r.daysToClear, 15);                  // 13 working days at 6 days/week = 15 calendar days
  assert.equal(r.slaBreachedOrders, 757);           // only days 1-3 (3 x 81 = 243) ship within the 2-day SLA
});

test('adding staff shortens the clear time and reduces breaches monotonically', () => {
  const arr = burst(1000, 24);
  let prev = Infinity;
  for (const s of [1, 2, 4, 8, 16]) { const r = simulate(arr, { staff: s }); assert.ok(r.daysToClear <= prev); prev = r.daysToClear; }
});

test('staffForSla returns the smallest staff with zero breaches for 1,000 and 5,000 order bursts', () => {
  const s1 = staffForSla(burst(1000, 24)); const s5 = staffForSla(burst(5000, 24));
  assert.ok(s1 > 1 && s5 > s1, `${s1} / ${s5}`);
  assert.equal(simulate(burst(1000, 24), { staff: s1 }).slaBreachedOrders, 0);
  assert.ok(simulate(burst(1000, 24), { staff: s1 - 1 }).slaBreachedOrders > 0);
});

test('steady 100 orders/hour for a day exceeds a 3-person team', () => {
  const r = simulate(burst(2400, 24), { staff: 3 });
  assert.ok(r.slaBreachedOrders > 0);
});

test('outsourcing triggers fire on utilisation, backlog, breach rate, print queue', () => {
  assert.equal(outsourceTriggers({ ordersPerDay7dAvg: 10, capacityPerDay: 81, backlogDays: 0, slaBreachShare7d: 0, personalizedQueue: 0 }).outsource, false);
  assert.equal(outsourceTriggers({ ordersPerDay7dAvg: 70, capacityPerDay: 81, backlogDays: 0, slaBreachShare7d: 0, personalizedQueue: 0 }).outsource, true);
  assert.equal(outsourceTriggers({ ordersPerDay7dAvg: 10, capacityPerDay: 81, backlogDays: 2, slaBreachShare7d: 0, personalizedQueue: 0 }).fired.length, 1);
  assert.equal(outsourceTriggers({ ordersPerDay7dAvg: 10, capacityPerDay: 81, backlogDays: 0, slaBreachShare7d: 0.1, personalizedQueue: 500, printCapacityPerDay: 100 }).fired.length, 2);
});

test('cost compare: 3PL minimum makes in-house cheaper at tiny volume; per-order fee dominates later', () => {
  assert.equal(costCompare(20).cheaper, 'in_house');
  assert.equal(costCompare(100).threePl, 750);
  assert.equal(costCompare(5000).threePl, 35000);
  assert.ok(DEFAULTS.threePlFeePerOrder >= 6);
});

const baseOrder = { channel: 'shopify', fulfillmentMode: 'merchant', shipByAt: null, lines: [{ sku: 'DOT', qty: 1, personalization: null }] };
const P = (o) => ({ id: 'x', personalization: false, channels: ['shopify', 'tiktok'], stock: { DOT: 10, CARD: 10 }, capacityLeft: 50, costPerOrderCents: 700, handlingHours: 24, kitting: false, marketplaceLabelApi: false, ...o });

test('routing: personalized orders go only to a personalization-capable provider', () => {
  const order = { ...baseOrder, lines: [{ sku: 'CARD', qty: 1, personalization: { fields: {} } }] };
  const r = routeOrder(order, [P({ id: 'mcf', costPerOrderCents: 500 }), P({ id: 'austin', personalization: true, costPerOrderCents: 900 })]);
  assert.equal(r.provider, 'austin');
});

test('routing: picks the cheapest eligible, honours stock, capacity, channel and deadline', () => {
  const t0 = Date.parse('2026-12-01T00:00:00Z');
  const ps = [P({ id: 'cheap-no-stock', costPerOrderCents: 100, stock: {} }), P({ id: 'cheap-full', costPerOrderCents: 150, capacityLeft: 0 }), P({ id: 'ok', costPerOrderCents: 700 }), P({ id: 'slow', costPerOrderCents: 300, handlingHours: 200 })];
  const r = routeOrder({ ...baseOrder, shipByAt: '2026-12-03T00:00:00Z' }, ps, { now: t0 });
  assert.equal(r.provider, 'ok');
  assert.equal(r.decisions.find((d) => d.provider === 'slow').why[0], 'cannot meet ship-by deadline');
  assert.equal(routeOrder({ ...baseOrder, channel: 'amazon' }, ps, { now: t0 }).status, 'exception');
});

test('routing: marketplace-mandated logistics only to providers with the marketplace label API', () => {
  const o = { ...baseOrder, channel: 'tiktok', fulfillmentMode: 'marketplace_mandated' };
  assert.equal(routeOrder(o, [P({ id: 'a' })]).status, 'exception');
  assert.equal(routeOrder(o, [P({ id: 'a' }), P({ id: 'b', marketplaceLabelApi: true, costPerOrderCents: 900 })]).provider, 'b');
});

test('analytics: one purchase event per order across pixel, server and analytics sources', () => {
  const d = new EventDeduper();
  assert.equal(d.firstSeen('purchase', '1001'), true);
  assert.equal(d.firstSeen('purchase', '1001'), false);
  assert.equal(d.firstSeen('purchase', '1002'), true);
});

test('attribution: precedence tiktok affiliate > code > last link; never two winners', () => {
  const creators = { AMARA10: { id: 'c1' } };
  const order = { channel: 'shopify', placedAt: '2026-12-10T00:00:00Z', attribution: { discountCodes: ['amara10'] } };
  const touch = [{ creatorId: 'c2', at: Date.parse('2026-12-05T00:00:00Z') }];
  assert.equal(attribute(order, { creatorsByCode: creators, linkTouches: touch }).creatorId, 'c1');
  assert.equal(attribute({ ...order, attribution: { discountCodes: [] } }, { creatorsByCode: creators, linkTouches: touch }).creatorId, 'c2');
  assert.equal(attribute({ ...order, attribution: { discountCodes: [] }, placedAt: '2027-02-01T00:00:00Z' }, { linkTouches: touch }).winner, 'none');
  assert.equal(attribute({ channel: 'tiktok', marketplaceAffiliateId: 'tt9', placedAt: order.placedAt, attribution: { discountCodes: ['amara10'] } }, { creatorsByCode: creators }).payer, 'tiktok');
});

test('commission excludes tax and shipping and reverses on refund', () => {
  const o = { totals: { subtotalCents: 4998, discountCents: 500, shippingCents: 500, taxCents: 350, totalCents: 5348 } };
  assert.equal(commissionCents(o, 0.2), 899);       // floor((4998-500)*0.2)
  assert.equal(commissionCents(o, 0.2, 2499), 399); // after refunding one $24.99 line
});
