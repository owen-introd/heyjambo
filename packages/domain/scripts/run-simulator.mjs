// Runs the demand scenarios required by the assignment and prints JSON. All inputs are ASSUMPTIONS (see src/simulator.js DEFAULTS).
import { simulate, staffForSla, burst, dailyCapacity, costCompare, outsourceTriggers } from '../src/simulator.js';

const steady = (total, days) => { const base = Math.floor(total / days); const a = new Array(days).fill(base); a[0] += total - base * days; return a; };
const scenarios = [
  { id: 'S1', name: '100 orders in 1 hour (first TikTok spike)', arrivals: burst(100, 1) },
  { id: 'S2', name: '100 orders/hour sustained for 24 hours', arrivals: burst(2400, 24) },
  { id: 'S3', name: '1,000 orders in 24 hours', arrivals: burst(1000, 24) },
  { id: 'S4', name: '5,000 orders in 24 hours', arrivals: burst(5000, 24) },
  { id: 'S5', name: '1,000 orders spread over 7 days', arrivals: steady(1000, 7) },
  { id: 'S6', name: '5,000 orders spread over 7 days', arrivals: steady(5000, 7) },
];
const teams = [{ label: '1 person (founder)', staff: 1 }, { label: '3 people', staff: 3 }, { label: '10 people', staff: 10 }];
const mixes = [{ label: '25% personalized', personalizedShare: 0.25 }, { label: '0% personalized (Dot/Band only)', personalizedShare: 0 }];

const out = { assumptions: dailyCapacity({}), rows: [], staffNeeded: [], costs: [] };
for (const s of scenarios) for (const m of mixes) {
  for (const t of teams) {
    const r = simulate(s.arrivals, { staff: t.staff, personalizedShare: m.personalizedShare });
    out.rows.push({ scenario: s.id, name: s.name, mix: m.label, team: t.label, orders: r.totalOrders, capacityPerDay: r.capacityPerDay, peakBacklog: r.peakBacklog, calendarDaysToClear: r.daysToClear, slaBreachedOrders: r.slaBreachedOrders, slaBreachPct: Math.round(r.slaBreachShare * 1000) / 10 });
  }
  out.staffNeeded.push({ scenario: s.id, name: s.name, mix: m.label, staffForSla: staffForSla(s.arrivals, { personalizedShare: m.personalizedShare }) });
}
for (const n of [100, 500, 1000, 5000, 10000, 100000]) out.costs.push({ ordersPerMonth: n, ...costCompare(n) });
out.triggerExample = outsourceTriggers({ ordersPerDay7dAvg: 70, capacityPerDay: dailyCapacity({}).capacity, backlogDays: 0, slaBreachShare7d: 0, personalizedQueue: 0 });
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
