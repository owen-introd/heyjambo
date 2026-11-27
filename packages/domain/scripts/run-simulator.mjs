// Directive D-10 scenarios. Every input is an ASSUMPTION (see src/simulator.js DEFAULTS); replace with measured values after the first 50 real orders.
import { simulate, staffForSla, burst, dailyCapacity, costCompare, outsourceTriggers } from '../src/simulator.js';

const steady = (total, days) => { const base = Math.floor(total / days); const a = new Array(days).fill(base); a[0] += total - base * days; return a; };
const scenarios = [
  { id: 'S1', name: '100 orders in 1 hour', arrivals: burst(100, 1) },
  { id: 'S2', name: '100 orders/hour for 24 hours (2,400)', arrivals: burst(2400, 24) },
  { id: 'S3', name: '1,000 orders in 24 hours', arrivals: burst(1000, 24) },
  { id: 'S4', name: '5,000 orders in 24 hours (viral)', arrivals: burst(5000, 24) },
  { id: 'S5', name: '1,000 orders over 7 days', arrivals: steady(1000, 7) },
  { id: 'S6', name: '5,000 orders over 7 days', arrivals: steady(5000, 7) },
];
const stockCases = [
  { id: 'S7', name: '1,000 orders in 24 h, only 300 units on hand, restock of 700 on day 14', arrivals: burst(1000, 24), cfg: { inventoryUnits: 300, restocks: [{ day: 14, units: 700 }] } },
  { id: 'S8', name: '5,000 orders in 24 h, only 800 units on hand, no restock yet', arrivals: burst(5000, 24), cfg: { inventoryUnits: 800 } },
];
const teams = [
  { label: '1 person (founder)', staff: 1, overflow: 0 }, { label: '3 people', staff: 3, overflow: 0 }, { label: '10 people', staff: 10, overflow: 0 },
  { label: '3 people + 3PL overflow 500/day', staff: 3, overflow: 500 }, { label: '3 people + 3PL overflow 1,500/day', staff: 3, overflow: 1500 },
];
const row = (s, t, extra, r) => ({ scenario: s.id, name: s.name, team: t.label, personalizedShare: extra.personalizedShare ?? 0.25, orders: r.totalOrders, capacityPerDay: r.capacityPerDay, overflowPerDay: r.overflowPerDay,
  shipped: r.shipped, awaitingStock: r.awaitingStockOrders, peakBacklog: r.peakBacklog, calendarDaysToClear: r.daysToClear, slaBreachedOrders: r.slaBreachedOrders, slaBreachPct: Math.round(r.slaBreachShare * 1000) / 10,
  waitDaysP50: r.waitDaysP50, waitDaysP90: r.waitDaysP90, labourCost: r.costs.labour, overflowCost: r.costs.overflow, shippingCost: r.costs.shipping, totalCost: r.costs.total });
const out = { assumptions: dailyCapacity({}), rows: [], staffNeeded: [], costs: [] };
for (const s of scenarios) {
  for (const t of teams) out.rows.push(row(s, t, {}, simulate(s.arrivals, { staff: t.staff, overflowCapacityPerDay: t.overflow })));
  out.staffNeeded.push({ scenario: s.id, name: s.name, mix: '25% personalized', staffForSla: staffForSla(s.arrivals), mixNoPers: staffForSla(s.arrivals, { personalizedShare: 0 }) });
}
for (const s of stockCases) for (const t of teams.slice(0, 3)) out.rows.push(row(s, t, {}, simulate(s.arrivals, { staff: t.staff, overflowCapacityPerDay: t.overflow, ...s.cfg })));
for (const n of [100, 500, 1000, 5000, 10000, 100000]) out.costs.push({ ordersPerMonth: n, ...costCompare(n) });
out.triggerExample = outsourceTriggers({ ordersPerDay7dAvg: 70, capacityPerDay: dailyCapacity({}).capacity, backlogDays: 0, slaBreachShare7d: 0, personalizedQueue: 0 });
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
