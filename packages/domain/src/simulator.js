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
  // --- D-10 additions (all ASSUMPTIONS) ---
  unitsPerOrder: 1,              // average units per order; extra units add pick/pack time
  extraMinutesPerExtraUnit: 0.5,
  inventoryUnits: Infinity,      // sellable units on hand at the start; orders beyond it become preorder/waitlist, not shipments
  restocks: [],                  // [{ day, units }]: inspected stock arriving on a day (1-based)
  overflowCapacityPerDay: 0,     // orders/day an overflow warehouse (3PL, MCF) can take on top of the team
  overflowFeePerOrder: 7,
  labelCostPerOrder: 4.75,
});

/** Orders per working day the Austin team can complete. */
export function dailyCapacity(cfg) {
  const c = { ...DEFAULTS, ...cfg };
  const minutesPerOrder = c.pickPackMinutes + (c.unitsPerOrder - 1) * c.extraMinutesPerExtraUnit + c.labelMinutes + c.personalizedShare * c.personalizeMinutes;
  const minutes = c.staff * c.hoursPerDay * 60 * c.efficiency;
  const labour = minutes / minutesPerOrder;
  let print = Infinity;
  if (c.printers > 0 && c.personalizedShare > 0) print = (c.printers * c.printerCardsPerHour * c.hoursPerDay) / c.personalizedShare;
  const team = Math.floor(Math.min(labour, print));
  return { capacity: team, teamCapacity: team, overflowCapacity: c.overflowCapacityPerDay, totalCapacity: team + c.overflowCapacityPerDay, labourCapacity: Math.floor(labour), printCapacity: print === Infinity ? null : Math.floor(print), minutesPerOrder };
}

/** Run a demand profile (orders arriving per calendar day) through the daily capacity. Inventory exhaustion, overflow and costs included. */
export function simulate(arrivalsPerDay, cfg = {}) {
  const c = { ...DEFAULTS, ...cfg };
  const cap = dailyCapacity(c);
  const workDays = c.daysPerWeek;
  const queue = [];            // { day, n } orders that CAN ship (stock reserved)
  const days = [];
  const waits = [];            // [waitDays, count] for shipped orders
  let stock = c.inventoryUnits; let awaiting = 0; let awaitingEver = 0;
  let total = 0; let shipped = 0; let shippedTeam = 0; let shippedOverflow = 0; let breached = 0; let workingDays = 0;
  const horizon = arrivalsPerDay.length + 400;
  for (let d = 0; d < horizon; d++) {
    const arr = d < arrivalsPerDay.length ? arrivalsPerDay[d] : 0;
    total += arr;
    // restocks first: they release the oldest awaiting (preorder/waitlist-backed) orders into the shipping queue
    for (const r of c.restocks) if (r.day === d + 1) stock += r.units;
    const fillableNow = Number.isFinite(stock) ? Math.floor(stock / c.unitsPerOrder) : Infinity;
    const release = Math.min(awaiting, fillableNow);
    if (release > 0) { queue.push({ day: d, n: release }); awaiting -= release; if (Number.isFinite(stock)) stock -= release * c.unitsPerOrder; }
    const canFill = Math.min(arr, Number.isFinite(stock) ? Math.floor(stock / c.unitsPerOrder) : Infinity);
    if (canFill > 0) { queue.push({ day: d, n: canFill }); if (Number.isFinite(stock)) stock -= canFill * c.unitsPerOrder; }
    if (arr - canFill > 0) { awaiting += arr - canFill; awaitingEver += arr - canFill; }
    const works = (d % 7) < workDays;
    let teamCap = works ? cap.teamCapacity : 0; let ovCap = works ? cap.overflowCapacity : 0;
    let done = 0;
    if (works && queue.length) workingDays += 1;   // a staffed day is billed only when there was work in the queue (no idle trailing day)
    while ((teamCap > 0 || ovCap > 0) && queue.length) {
      const batch = queue[0];
      const takeTeam = Math.min(teamCap, batch.n); batch.n -= takeTeam; teamCap -= takeTeam;
      const takeOv = Math.min(ovCap, batch.n); batch.n -= takeOv; ovCap -= takeOv;
      const take = takeTeam + takeOv;
      if (take === 0) break;
      done += take; shippedTeam += takeTeam; shippedOverflow += takeOv;
      const waited = d - batch.day; waits.push([waited, take]);
      if (waited > c.slaDays) breached += take;
      if (batch.n === 0) queue.shift();
    }
    shipped += done;
    const backlog = queue.reduce((a, b) => a + b.n, 0);
    days.push({ day: d + 1, arrivals: arr, shipped: done, backlog, awaitingStock: awaiting });
    const restockPending = c.restocks.some((r) => r.day > d + 1);        // never stop while stock is still due to arrive
    if (d >= arrivalsPerDay.length && backlog === 0 && !restockPending && (awaiting === 0 || !Number.isFinite(stock) || stock < c.unitsPerOrder)) break;
  }
  const pct = (p) => { const all = waits.slice().sort((a, b) => a[0] - b[0]); const n = all.reduce((a, w) => a + w[1], 0); if (!n) return 0; let acc = 0; for (const [w, k] of all) { acc += k; if (acc >= p * n) return w; } return all.at(-1)[0]; };
  const shipDays = days.filter((x) => x.shipped > 0);
  const backlogLeft = queue.reduce((a, b) => a + b.n, 0);
  const labour = c.staff * c.hoursPerDay * c.laborCostPerHour * workingDays;
  const overflowCost = shippedOverflow * c.overflowFeePerOrder;
  const shippingCost = shipped * c.labelCostPerOrder;
  return {
    totalOrders: total, shipped, shippedTeam, shippedOverflow, capacityPerDay: cap.teamCapacity, overflowPerDay: cap.overflowCapacity, minutesPerOrder: cap.minutesPerOrder,
    awaitingStockOrders: awaiting, everAwaitingStock: awaitingEver,
    peakBacklog: Math.max(...days.map((x) => x.backlog)),
    daysToClear: shipDays.length ? shipDays.at(-1).day : 0,
    slaBreachedOrders: breached + backlogLeft,
    slaBreachShare: total ? (breached + backlogLeft) / total : 0,
    waitDaysP50: pct(0.5), waitDaysP90: pct(0.9),
    costs: { labour: Math.round(labour), overflow: Math.round(overflowCost), shipping: Math.round(shippingCost), total: Math.round(labour + overflowCost + shippingCost) },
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
