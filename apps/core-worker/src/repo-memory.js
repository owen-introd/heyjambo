// In-memory repository: used by tests and local runs. Same contract as the DynamoDB repository.
import { Conflict } from './processor.js';

export function createMemoryRepo() {
  const orders = new Map(); const inbox = new Set(); const exceptions = []; const inventory = new Map();
  const copy = (o) => structuredClone(o);
  return {
    orders, inbox, exceptions, inventory,
    async getOrder(key) { const r = orders.get(key); return r ? { order: copy(r.order), version: r.version } : null; },
    async putOrderIfAbsent(order) {
      const cur = orders.get(order.idempotencyKey);
      if (cur) return { order: copy(cur.order), version: cur.version };
      orders.set(order.idempotencyKey, { order: copy(order), version: 1 });
      return { order: copy(order), version: 1 };
    },
    async saveOrder(order, expectedVersion) {
      const cur = orders.get(order.idempotencyKey);
      if (!cur || cur.version !== expectedVersion) throw new Conflict();
      orders.set(order.idempotencyKey, { order: copy(order), version: expectedVersion + 1 });
      return { order: copy(order), version: expectedVersion + 1 };
    },
    async isDone(key) { return inbox.has(key); },
    async markDone(key) { inbox.add(key); },
    async putException(e) { exceptions.push(e); },
    async upsertInventoryLevel({ key, available, updatedAt }) {
      const cur = inventory.get(key);
      if (cur && Date.parse(cur.updatedAt) >= Date.parse(updatedAt)) return 'stale';
      inventory.set(key, { available, updatedAt });
      return 'applied';
    },
  };
}
