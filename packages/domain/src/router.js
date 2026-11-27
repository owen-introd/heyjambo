// Fulfillment provider abstraction + deterministic routing engine.
// STATUS: Code implemented; locally unit-tested. Provider capability flags are DESIGN ASSUMPTIONS until each provider is contracted and sandbox-tested.

/**
 * Provider interface (every adapter implements this; routing only reads the descriptor):
 *   descriptor: { id, personalization, channels:[...], stock:{sku:qty}, capacityLeft, costPerOrderCents, handlingHours, kitting, marketplaceLabelApi }
 *   methods (adapter): createFulfillmentOrder(order) / getStatus(id) / cancel(id) / getInventory() / onTracking(cb)
 */
export function routeOrder(order, providers, { now = Date.now() } = {}) {
  const decisions = [];
  const needsPersonalization = order.lines.some((l) => l.personalization);
  const shipByMs = order.shipByAt ? Date.parse(order.shipByAt) : null;

  const eligible = [];
  for (const p of providers) {
    const why = [];
    if (needsPersonalization && !p.personalization) why.push('cannot personalize');
    if (!p.channels.includes(order.channel)) why.push(`does not serve channel ${order.channel}`);
    if (order.fulfillmentMode === 'marketplace_mandated' && !p.marketplaceLabelApi) why.push('marketplace requires its own label/tracking API');
    for (const l of order.lines) if ((p.stock[l.sku] || 0) < l.qty) why.push(`insufficient stock ${l.sku}`);
    if (p.capacityLeft < 1) why.push('no capacity left today');
    if (shipByMs && now + p.handlingHours * 3600 * 1000 > shipByMs) why.push('cannot meet ship-by deadline');
    decisions.push({ provider: p.id, eligible: why.length === 0, why });
    if (!why.length) eligible.push(p);
  }
  if (!eligible.length) return { provider: null, status: 'exception', reason: 'no eligible fulfillment provider', decisions };
  eligible.sort((a, b) => a.costPerOrderCents - b.costPerOrderCents || a.handlingHours - b.handlingHours || a.id.localeCompare(b.id));
  return { provider: eligible[0].id, status: 'routed', reason: 'lowest cost among eligible', decisions };
}
