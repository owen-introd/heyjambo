// Analytics event de-duplication and creator/affiliate attribution without double counting.
// STATUS: Code implemented; locally unit-tested. Rules are design decisions for founder approval, not verified provider behaviour.

/** One purchase conversion per order across browser pixel, server-side (CAPI/Events API) and analytics. */
export class EventDeduper {
  constructor() { this.seen = new Set(); }
  eventId(eventName, orderId) { return `${eventName}:${orderId}`; }
  /** Returns true the first time, false for any repeat from another source. */
  firstSeen(eventName, orderId) {
    const id = this.eventId(eventName, orderId);
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }
}

/**
 * Attribution precedence (one winner per order):
 *  1. Marketplace-native affiliate on that marketplace's own orders (TikTok Shop affiliate on TikTok orders) -- platform pays, we never pay twice.
 *  2. Creator discount code applied at checkout (explicit customer action).
 *  3. Last creator link click within the window.
 *  4. None -> organic/paid.
 */
export function attribute(order, { creatorsByCode = {}, linkTouches = [], windowDays = 30, now = Date.now() } = {}) {
  if (order.channel === 'tiktok' && order.marketplaceAffiliateId) {
    return { winner: 'tiktok_affiliate', creatorId: order.marketplaceAffiliateId, payer: 'tiktok', reason: 'marketplace-native affiliate' };
  }
  for (const code of order.attribution?.discountCodes || []) {
    const c = creatorsByCode[String(code).toUpperCase()];
    if (c) return { winner: 'code', creatorId: c.id, payer: 'jambo', reason: `creator code ${code}` };
  }
  const placed = Date.parse(order.placedAt) || now;
  const eligible = linkTouches.filter((t) => placed - t.at >= 0 && placed - t.at <= windowDays * 86400000).sort((a, b) => b.at - a.at);
  if (eligible.length) return { winner: 'link', creatorId: eligible[0].creatorId, payer: 'jambo', reason: 'last creator link within window' };
  return { winner: 'none', creatorId: null, payer: null, reason: 'no creator attribution' };
}

/** Commission on net merchandise value (excludes tax and shipping), reversed for refunds. Integer cents, floor. */
export function commissionCents(order, rate, refundedMerchCents = 0) {
  const merch = Math.max(0, order.totals.subtotalCents - order.totals.discountCents - refundedMerchCents);
  return Math.floor(merch * rate);
}
