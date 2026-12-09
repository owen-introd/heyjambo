// DynamoDB repository (single table, PAY_PER_REQUEST). Keys:
//   ORDER#shopify:<id>   { order, version }            optimistic concurrency through a conditional write on `version`
//   INBOX#<provider>:<deliveryId> { done: true, ttl }  30-day dedupe window (TTL attribute `ttl`)
//   EXC#<key>#<topic>    operator-visible exception record
//   INV#<inventory_item_id>:<location_id> { available, updatedAt }   only a newer updatedAt overwrites
// `send` and `cmd` are injected so tests run without the AWS SDK; index.js passes the real client and commands.
import { Conflict } from './processor.js';

const DAY = 24 * 3600;
const isCondFail = (e) => e && (e.name === 'ConditionalCheckFailedException' || e.__type?.endsWith('ConditionalCheckFailedException'));

export function createDynamoRepo({ tableName, send, cmd, now = () => Date.now() }) {
  const get = async (pk) => (await send(new cmd.Get({ TableName: tableName, Key: { pk }, ConsistentRead: true }))).Item || null;
  return {
    async getOrder(key) { const it = await get(`ORDER#${key}`); return it ? { order: it.order, version: it.version } : null; },
    async putOrderIfAbsent(order) {
      try {
        await send(new cmd.Put({ TableName: tableName, Item: { pk: `ORDER#${order.idempotencyKey}`, order, version: 1 }, ConditionExpression: 'attribute_not_exists(pk)' }));
        return { order, version: 1 };
      } catch (e) {
        if (!isCondFail(e)) throw e;
        const it = await get(`ORDER#${order.idempotencyKey}`);
        return { order: it.order, version: it.version };
      }
    },
    async saveOrder(order, expectedVersion) {
      try {
        await send(new cmd.Put({ TableName: tableName, Item: { pk: `ORDER#${order.idempotencyKey}`, order, version: expectedVersion + 1 }, ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': expectedVersion } }));
        return { order, version: expectedVersion + 1 };
      } catch (e) { if (isCondFail(e)) throw new Conflict(); throw e; }
    },
    async isDone(key) { return !!(await get(`INBOX#${key}`)); },
    async markDone(key) { await send(new cmd.Put({ TableName: tableName, Item: { pk: `INBOX#${key}`, done: true, ttl: Math.floor(now() / 1000) + 30 * DAY } })); },
    async putException(e) { await send(new cmd.Put({ TableName: tableName, Item: { pk: `EXC#${e.key}#${e.topic}`, ...e } })); },
    async upsertInventoryLevel({ key, available, updatedAt }) {
      try {
        await send(new cmd.Put({ TableName: tableName, Item: { pk: `INV#${key}`, available, updatedAt },
          ConditionExpression: 'attribute_not_exists(pk) OR updatedAt < :u', ExpressionAttributeValues: { ':u': updatedAt } }));
        return 'applied';
      } catch (e) { if (isCondFail(e)) return 'stale'; throw e; }
    },
  };
}
