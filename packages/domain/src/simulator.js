// Viral-demand and fulfillment-capacity simulator (day-level queue model).
// STATUS: Code implemented; locally unit-tested. EVERY default below is an ASSUMPTION to be replaced with measured values
// (time-and-motion study at the first 50 real orders). Nothing here is a measured JAMBO fact.

export const DEFAULTS = Object.freeze({
  staff: 1,                 // people picking/packing (founder counts as 1)
  hoursPerDay: 8,           // scheduled hours per person per day
  efficiency: 0.80,         // productive share of scheduled time
  daysPerWeek: 6,
  pickPackMinutes: 3.0,     // per standard order (assumption)
  personalizeMinutes: 4.0,  // extra per personalized order incl. proof check, cut, kit, QA (assumption)
  labelMinutes: 0.7,        // per order with batch label purchase (assumption)
  personalizedShare: 0.25,  // share of orders needing personalization (assumption)
  printerCardsPerHour: 60,  // per printer if printing in-house (assumption); set 0 if outsourced to a print partner
  printers: 0,
  printPartnerTurnaroundDays: 3, // assumption; replace with the quoted turnaround
  slaDays: 2,               // promised handling time before ship
  laborCostPerHour: 22,     // assumption, fully loaded
  threePlFeePerOrder: 7,    // Simpl Fulfillment publishes ~$6-7; unverified quote
  threePlMonthlyMin: 750,
});

/** Orders per working day the Austin team can complete. */
export function dailyCapacity(cfg) {
  const c = { ...DEFAULTS, ...cfg };
  const minutesPerOrder = c.pickPackMinutes + c.labelMinutes + c.personalizedShare * c.personalizeMinutes;
  const minutes = c.staff * c.hoursPerDay * 60 * c.efficiency;
  const labour = minutes / minutesPerOrder;
  let print = Infinity;
  if (c.printers > 0 && c.personalizedShare > 0) print = (c.printers * c.printerCardsPerHour * c.hoursPerDay) / c.personalizedShare;
  return { capacity: Math.floor(Math.min(labour, print)), labourCapacity: Math.floor(labour), printCapacity: print === Infinity ? null : Math.floor(print), minutesPerOrder };
}

/** Run a demand profile (orders arriving per calendar day) through the daily capacity. */
export function simulate(arrivalsPerDay, cfg = {}) {
  const c = { ...DEFAULTS, ...cfg };
  const { capacity, minutesPerOrder } = dailyCapacity(c);
  const workDays = c.daysPerWeek;
  const queue = []; // each entry: arrival day, count
  const days = [];
  let backlog = 0; let breached = 0; let shipped = 0; let total = 0;
  const horizon = arrivalsPerDay.length + 120;
  for (let d = 0; d < horizon; d++) {
    const arr = d < arrivalsPerDay.length ? arrivalsPerDay[d] : 0;
    total += arr;
    if (arr) queue.push({ day: d, n: arr });
    const works = (d % 7) < workDays;
    let cap = works ? capacity : 0;
    let done = 0;
    while (cap > 0 && queue.length) {
      const batch = queue[0];
      const take = Math.min(cap, batch.n);
      batch.n -= take; cap -= take; done += take;
      const waited = d - batch.day;
      if (waited > c.slaDays) breached += take;
      if (batch.n === 0) queue.shift();
    }
    shipped += done;
    backlog = queue.reduce((a, b) => a + b.n, 0);
    days.push({ day: d + 1, arrivals: arr, shipped: done, backlog });
    if (d >= arrivalsPerDay.length && backlog === 0) break;
  }
  const lastShipDay = days.filter((x) => x.shipped > 0).length ? days.filter((x) => x.shipped > 0).slice(-1)[0].day : 0;
  return {
    totalOrders: total, shipped, capacityPerDay: capacity, minutesPerOrder,
    peakBacklog: Math.max(...days.map((x) => x.backlog)),
    daysToClear: lastShipDay,
    slaBreachedOrders: breached + queue.reduce((a, b) => a + b.n, 0),
    slaBreachShare: total ? (breached + queue.reduce((a, b) => a + b.n, 0)) / total : 0,
    days,
  };
}

/** Staff needed to ship an arrival profile within the SLA (smallest staff that keeps breach share at 0). */
export function staffForSla(arrivalsPerDay, cfg = {}, maxStaff = 200) {
  for (let s = 1; s <= maxStaff; s++) {
    const r = simulate(arrivalsPerDay, { ...cfg, staff: s });
    if (r.slaBreachedOrders === 0) return s;
  }
  return null;
}

/** Triggers that mean "stop scaling in-house, outsource now". Pure function over observed metrics. */
export function outsourceTriggers({ ordersPerDay7dAvg, capacityPerDay, backlogDays, slaBreachShare7d, personalizedQueue, printCapacityPerDay }) {
  const fired = [];
  if (capacityPerDay && ordersPerDay7dAvg >= 0.8 * capacityPerDay) fired.push('utilisation >= 80% of daily capacity (7-day average)');
  if (backlogDays > 1) fired.push('backlog older than 1 working day');
  if (slaBreachShare7d > 0.05) fired.push('more than 5% of orders breached the handling SLA over 7 days');
  if (printCapacityPerDay && personalizedQueue > printCapacityPerDay * 2) fired.push('personalization queue exceeds 2 days of print capacity');
  return { outsource: fired.length > 0, fired };
}

/** Monthly fulfilment cost: in-house marginal labour vs 3PL per-order fee (storage/packaging excluded from both). */
export function costCompare(ordersPerMonth, cfg = {}) {
  const c = { ...DEFAULTS, ...cfg };
  const minutesPerOrder = c.pickPackMinutes + c.labelMinutes + c.personalizedShare * c.personalizeMinutes;
  const inHouse = (ordersPerMonth * minutesPerOrder / 60 / c.efficiency) * c.laborCostPerHour;
  const threePl = Math.max(c.threePlMonthlyMin, ordersPerMonth * c.threePlFeePerOrder);
  return { inHouse: Math.round(inHouse), threePl: Math.round(threePl), cheaper: inHouse <= threePl ? 'in_house' : '3pl' };
}

/** Spread N orders over `hours` hours then collapse to calendar-day arrivals. */
export function burst(totalOrders, hours) {
  const days = Math.ceil(hours / 24);
  const out = new Array(days).fill(0);
  let remaining = totalOrders;
  for (let d = 0; d < days; d++) { const h = Math.min(24, hours - d * 24); const n = Math.round(totalOrders * h / hours); out[d] = Math.min(n, remaining); remaining -= out[d]; }
  out[days - 1] += remaining;
  return out;
}
