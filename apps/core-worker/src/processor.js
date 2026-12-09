// Webhook queue worker (BL-04). Consumes the messages written by apps/webhook-receiver and applies them to the order and inventory mirrors.
// Guarantees: at-least-once delivery is safe (inbox dedupe plus idempotent handlers); one bad message never blocks the batch (partial batch
// failures); permanent problems become visible exception records instead of retry storms; transient problems retry then dead-letter (alarmed).
// NOT done here, by design: stock reservation. The authoritative reservation is the SQL function reserve_order_line() in the Core database,
// which is not deployed. Until it is, Shopify's own inventory is the sellable-stock authority (decision D-6, inventory writer split).
// STATUS: Code implemented; locally unit-tested with synthetic payloads. Not connected to a live Shopify store or AWS.
import { normalizeShopifyOrder, transition, canTransition, toCents } from '../../../packages/domain/src/orders.js';

export class Conflict extends Error { constructor(msg = 'concurrent update') { super(msg); this.name = 'Conflict'; } }
export class PermanentError extends Error { constructor(msg) { super(msg); this.name = 'PermanentError'; } }
export const TOPICS = Object.freeze(['orders/create', 'orders/paid', 'orders/cancelled', 'refunds/create', 'inventory_levels/update']);

export function createWorker({ repo, log = (o) => console.log(JSON.stringify(o)), now = () => Date.now(), maxConflictRetries = 3 }) {
  const at = () => new Date(now()).toISOString();

  async function exception(key, topic, reason) {
    await repo.putException({ key, topic, reason: String(reason).slice(0, 500), at: at() });
    log({ level: 'error', event: 'order_exception', key, topic, reason: String(reason).slice(0, 200) });   // a metric filter alarms on this
  }

  // Load the order, creating it from the payload if the create webhook has not arrived yet (Shopify does not guarantee ordering).
  async function ensureOrder(payload, topic) {
    const key = `shopify:${payload.id}`;
    const found = await repo.getOrder(key);
    if (found) return found;
    let canonical;
    try { canonical = normalizeShopifyOrder(payload); } catch (e) { await exception(key, topic, e.message); return null; }
    const validated = transition(canonical, 'validated', { at: at(), actor: 'worker' });
    return repo.putOrderIfAbsent(validated);
  }

  async function advanceToPaid(rec) {
    let order = rec.order;
    if (order.state === 'received') order = transition(order, 'validated', { at: at(), actor: 'worker' });
    if (order.state !== 'validated') return { rec, changed: false };
    order = transition(order, 'payment_confirmed', { at: at(), actor: 'shopify', reason: 'orders/paid' });
    return { rec: await repo.saveOrder(order, rec.version), changed: true };
  }

  const handlers = {
    async 'orders/create'(p) {
      const rec = await ensureOrder(p, 'orders/create');
      if (!rec) return 'exception';
      if (p.financial_status === 'paid') return (await advanceToPaid(rec)).changed ? 'created_and_paid' : 'created';
      return 'created';
    },
    async 'orders/paid'(p) {
      const rec = await ensureOrder(p, 'orders/paid');
      if (!rec) return 'exception';
      return (await advanceToPaid(rec)).changed ? 'paid' : 'already_paid';
    },
    async 'orders/cancelled'(p) {
      const rec = await ensureOrder(p, 'orders/cancelled');
      if (!rec) return 'exception';
      if (rec.order.state === 'cancelled') return 'already_cancelled';
      if (!canTransition(rec.order.state, 'cancelled')) {
        await exception(rec.order.idempotencyKey, 'orders/cancelled', `cancelled in Shopify while in state ${rec.order.state}: needs an operator`);
        return 'exception';
      }
      await repo.saveOrder(transition(rec.order, 'cancelled', { at: at(), actor: 'shopify', reason: 'orders/cancelled' }), rec.version);
      return 'cancelled';
    },
    async 'refunds/create'(p) {
      if (p.id == null || p.order_id == null) throw new PermanentError('refund payload missing id or order_id');
      const rec = await repo.getOrder(`shopify:${p.order_id}`);
      if (!rec) throw new Error(`order shopify:${p.order_id} not mirrored yet`);   // transient: the create webhook may still be in flight
      const refundId = String(p.id);
      if ((rec.order.refunds || []).some((r) => r.refundId === refundId)) return 'duplicate_refund';
      const cents = (p.transactions || []).filter((t) => t.kind === 'refund' && (t.status || 'success') === 'success').reduce((a, t) => a + toCents(t.amount), 0);
      let order = { ...rec.order, refunds: [...(rec.order.refunds || []), { refundId, cents, at: at() }],
        events: [...rec.order.events, { type: 'refund_recorded', refundId, cents, at: at(), actor: 'shopify' }] };
      const total = order.refunds.reduce((a, r) => a + r.cents, 0);
      if (total >= order.totals.totalCents && canTransition(order.state, 'refund_pending')) order = transition(order, 'refund_pending', { at: at(), actor: 'shopify', reason: `refund ${refundId}` });
      await repo.saveOrder(order, rec.version);
      return total >= order.totals.totalCents ? 'refunded_in_full' : 'refund_recorded';
    },
    async 'inventory_levels/update'(p) {
      if (p.inventory_item_id == null || p.location_id == null) throw new PermanentError('inventory payload missing ids');
      const res = await repo.upsertInventoryLevel({ key: `${p.inventory_item_id}:${p.location_id}`, available: p.available ?? null, updatedAt: p.updated_at || at() });
      return res === 'applied' ? 'inventory_applied' : 'inventory_stale';
    },
  };

  async function processMessage(msg) {
    if (msg.provider !== 'shopify') { log({ level: 'warn', event: 'unknown_provider', provider: msg.provider }); return 'ignored'; }
    const key = `${msg.provider}:${msg.deliveryId}`;
    if (await repo.isDone(key)) return 'duplicate';
    if (msg.oversize) throw new Error(`oversize payload for ${msg.topic}: Admin API fetch is not implemented (resourceId ${msg.resourceId})`);   // retries, then DLQ alarm
    const handler = handlers[msg.topic];
    if (!handler) { log({ level: 'warn', event: 'unknown_topic', topic: msg.topic }); await repo.markDone(key); return 'ignored'; }
    let payload;
    try { payload = JSON.parse(msg.body); } catch { await exception(key, msg.topic, 'body is not valid JSON'); await repo.markDone(key); return 'exception'; }
    try {
      const out = await handler(payload);
      await repo.markDone(key);
      return out;
    } catch (e) {
      if (e instanceof PermanentError) { await exception(key, msg.topic, e.message); await repo.markDone(key); return 'exception'; }
      throw e;
    }
  }

  async function withConflictRetry(fn) {
    for (let attempt = 1; ; attempt++) {
      try { return await fn(); } catch (e) { if (!(e instanceof Conflict) || attempt >= maxConflictRetries) throw e; }
    }
  }

  /** SQS event source handler with ReportBatchItemFailures. */
  return async function handler(event) {
    const batchItemFailures = [];
    for (const rec of event.Records || []) {
      try {
        const msg = JSON.parse(rec.body);
        const outcome = await withConflictRetry(() => processMessage(msg));
        log({ event: 'webhook_processed', topic: msg.topic, outcome });   // never log payloads
      } catch (e) {
        log({ level: 'error', event: 'webhook_failed', messageId: rec.messageId, error: String(e.message || e).slice(0, 200) });
        batchItemFailures.push({ itemIdentifier: rec.messageId });
      }
    }
    return { batchItemFailures };
  };
}
