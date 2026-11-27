import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, burst, dailyCapacity, staffForSla, DEFAULTS } from '../src/simulator.js';

test('defaults are unchanged: 1,000 orders in a day, one person, still 15 calendar days (regression)', () => {
  const r = simulate(burst(1000, 24), { staff: 1 });
  assert.equal(r.daysToClear, 15); assert.equal(r.slaBreachedOrders, 757); assert.equal(r.awaitingStockOrders, 0);
});

test('units per order slow the pack line; overflow warehouse adds capacity on top of the team', () => {
  assert.ok(dailyCapacity({ staff: 1, unitsPerOrder: 2 }).capacity < dailyCapacity({ staff: 1 }).capacity);
  assert.equal(dailyCapacity({ staff: 1, overflowCapacityPerDay: 300 }).totalCapacity, 81 + 300);
  const alone = simulate(burst(1000, 24), { staff: 1 });
  const hybrid = simulate(burst(1000, 24), { staff: 1, overflowCapacityPerDay: 300 });
  assert.ok(hybrid.daysToClear < alone.daysToClear / 3, `${hybrid.daysToClear} vs ${alone.daysToClear}`);
  assert.equal(hybrid.shipped, 1000); assert.ok(hybrid.shippedOverflow > 0 && hybrid.shippedTeam > 0);
  assert.equal(hybrid.costs.overflow, hybrid.shippedOverflow * 7);
});

test('1,000 digital orders vs 300 physical units: 300 ship, 700 wait honestly as preorder/waitlist and never breach the shipping SLA', () => {
  const r = simulate(burst(1000, 24), { staff: 5, inventoryUnits: 300 });
  assert.equal(r.shipped, 300); assert.equal(r.awaitingStockOrders, 700); assert.equal(r.everAwaitingStock, 700);
  assert.equal(r.slaBreachedOrders, 0);
});

test('a restock releases waiting orders oldest-first and the SLA clock starts at the restock', () => {
  const r = simulate(burst(1000, 24), { staff: 10, inventoryUnits: 300, restocks: [{ day: 10, units: 700 }] });
  assert.equal(r.shipped, 1000); assert.equal(r.awaitingStockOrders, 0);
  assert.equal(r.slaBreachedOrders, 0);
  assert.ok(r.daysToClear >= 10);
});

test('a 5,000-order viral day: what the team ships, what overflow ships, honest ship-date percentiles and costs', () => {
  const team = simulate(burst(5000, 24), { staff: 3 });
  const surge = simulate(burst(5000, 24), { staff: 3, overflowCapacityPerDay: 1500 });
  assert.ok(surge.waitDaysP90 < team.waitDaysP90);
  assert.ok(surge.waitDaysP50 <= surge.waitDaysP90);
  assert.equal(surge.shipped, 5000);
  assert.equal(surge.costs.shipping, Math.round(5000 * 4.75));
  assert.ok(surge.costs.total > team.costs.shipping);
});

test('units per order scale inventory use: 2 units per order exhausts stock twice as fast', () => {
  const r = simulate([100], { staff: 5, unitsPerOrder: 2, inventoryUnits: 100 });
  assert.equal(r.shipped, 50); assert.equal(r.awaitingStockOrders, 50);
});

test('staffForSla still works with the new model', () => { assert.equal(staffForSla(burst(1000, 24)), 5); });

test('labour is charged only for days that had work: clearing on the last arrival day does not bill an extra idle day', () => {
  const perDay = DEFAULTS.hoursPerDay * DEFAULTS.laborCostPerHour;            // one person-day
  const r = simulate(burst(100, 1), { staff: 3 });                            // 100 orders in an hour, three people clear it on day 1
  assert.equal(r.daysToClear, 1);
  assert.equal(r.costs.labour, Math.round(3 * perDay * 1));                   // 1 working day, not 2
  const slow = simulate(burst(100, 1), { staff: 1 });                         // one person needs 2 days
  assert.equal(slow.daysToClear, 2);
  assert.equal(slow.costs.labour, Math.round(1 * perDay * 2));
});
