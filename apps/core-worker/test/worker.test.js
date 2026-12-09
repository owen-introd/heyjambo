import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker, Conflict } from '../src/processor.js';
import { createMemoryRepo } from '../src/repo-memory.js';
import { createDynamoRepo } from '../src/repo-dynamo.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const order = (id = 1001, over = {}) => ({ id, name: `#${id}`, created_at: '2026-12-20T11:59:00Z', currency: 'USD', email: 'Buyer@Example.com', financial_status: 'pending',
  subtotal_price: '29.99', total_discounts: '0.00', total_tax: '0.00', total_price: '29.99', shipping_lines: [], discount_codes: [],
  line_items: [{ id: 5001, sku: 'JMB-CRD-SIG', quantity: 1, price: '29.99', properties: [] }], customer: { id: 77 }, ...over });
let n = 0;
const rec = (topic, payload, over = {}) => ({ messageId: `m${++n}`, body: JSON.stringify({ provider: 'shopify', deliveryId: `d${n}`, topic, shop: 'x.myshopify.com', body: JSON.stringify(payload), ...over }) });
function make(opts = {}) {
  const repo = opts.repo || createMemoryRepo(); const logs = [];
  const w = createWorker({ repo, log: (o) => logs.push(o), now: () => NOW });
  return { repo, logs, w, run: (...records) => w({ Records: records }) };
}

test('orders/create mirrors a validated order; the same delivery twice does nothing the second time', async () => {
  const { repo, run, logs } = make();
  const r = rec('orders/create', order());
  assert.deepEqual(await run(r), { batchItemFailures: [] });
  assert.equal(repo.orders.get('shopify:1001').order.state, 'validated');
  assert.equal(repo.orders.get('shopify:1001').order.customer.email, 'buyer@example.com');
  await run(r);
  assert.equal(repo.orders.get('shopify:1001').version, 1);
  assert.deepEqual(logs.filter((l) => l.event === 'webhook_processed').map((l) => l.outcome), ['created', 'duplicate']);
});

test('orders/paid arriving BEFORE orders/create still produces one confirmed order; a second paid delivery is a no-op', async () => {
  const { repo, run } = make();
  assert.deepEqual(await run(rec('orders/paid', order(1002, { financial_status: 'paid' }))), { batchItemFailures: [] });
  assert.equal(repo.orders.get('shopify:1002').order.state, 'payment_confirmed');
  await run(rec('orders/create', order(1002, { financial_status: 'paid' })));
  await run(rec('orders/paid', order(1002, { financial_status: 'paid' })));
  const states = repo.orders.get('shopify:1002').order.events.filter((e) => e.type === 'state_changed').map((e) => e.to);
  assert.deepEqual(states, ['validated', 'payment_confirmed']);
});

test('an order that arrives already paid is confirmed in one step', async () => {
  const { repo, run, logs } = make();
  await run(rec('orders/create', order(1003, { financial_status: 'paid' })));
  assert.equal(repo.orders.get('shopify:1003').order.state, 'payment_confirmed');
  assert.equal(logs.at(-1).outcome, 'created_and_paid');
});

test('unmapped SKU becomes an operator-visible exception, is acknowledged (no retry storm) and logs the alarm event', async () => {
  const { repo, run, logs } = make();
  const bad = order(1004, { line_items: [{ id: 1, sku: null, quantity: 1, price: '1.00', properties: [] }] });
  assert.deepEqual(await run(rec('orders/create', bad)), { batchItemFailures: [] });
  assert.equal(repo.orders.has('shopify:1004'), false);
  assert.equal(repo.exceptions.length, 1); assert.match(repo.exceptions[0].reason, /sku missing/);
  assert.ok(logs.some((l) => l.event === 'order_exception' && l.level === 'error'));
});

test('cancellation: allowed states cancel; a cancel after shipment is an exception, not a silent state change', async () => {
  const { repo, run } = make();
  await run(rec('orders/create', order(1005)));
  await run(rec('orders/cancelled', order(1005)));
  assert.equal(repo.orders.get('shopify:1005').order.state, 'cancelled');
  await run(rec('orders/cancelled', order(1005)));   // different delivery, already cancelled
  await run(rec('orders/create', order(1006)));
  repo.orders.get('shopify:1006').order.state = 'shipped';
  await run(rec('orders/cancelled', order(1006)));
  assert.equal(repo.orders.get('shopify:1006').order.state, 'shipped');
  assert.match(repo.exceptions.at(-1).reason, /needs an operator/);
});

test('refunds: partial is recorded, full moves a shipped order to refund_pending, duplicates are ignored, early refunds retry', async () => {
  const { repo, run } = make();
  await run(rec('orders/create', order(1007)));
  repo.orders.get('shopify:1007').order.state = 'shipped';
  const refund = (id, amount) => ({ id, order_id: 1007, transactions: [{ kind: 'refund', status: 'success', amount }] });
  await run(rec('refunds/create', refund(9001, '10.00')));
  assert.equal(repo.orders.get('shopify:1007').order.state, 'shipped');
  await run(rec('refunds/create', refund(9001, '10.00')));
  assert.equal(repo.orders.get('shopify:1007').order.refunds.length, 1, 'same refund id counted once');
  await run(rec('refunds/create', refund(9002, '19.99')));
  assert.equal(repo.orders.get('shopify:1007').order.state, 'refund_pending');
  assert.equal(repo.orders.get('shopify:1007').order.refunds.reduce((a, r) => a + r.cents, 0), 2999);
  const early = rec('refunds/create', { id: 1, order_id: 4242, transactions: [] });
  assert.deepEqual(await run(early), { batchItemFailures: [{ itemIdentifier: early.messageId }] });
});

test('inventory levels: newest wins, stale updates are ignored, null (not stocked) is kept', async () => {
  const { repo, run, logs } = make();
  const inv = (available, updated_at) => ({ inventory_item_id: 11, location_id: 22, available, updated_at });
  await run(rec('inventory_levels/update', inv(10, '2026-12-20T10:00:00Z')));
  await run(rec('inventory_levels/update', inv(7, '2026-12-20T11:00:00Z')));
  await run(rec('inventory_levels/update', inv(99, '2026-12-20T09:00:00Z')));
  assert.equal(repo.inventory.get('11:22').available, 7);
  assert.deepEqual(logs.filter((l) => l.event === 'webhook_processed').map((l) => l.outcome), ['inventory_applied', 'inventory_applied', 'inventory_stale']);
  await run(rec('inventory_levels/update', { inventory_item_id: 11, location_id: 22, available: null, updated_at: '2026-12-20T12:00:00Z' }));
  assert.equal(repo.inventory.get('11:22').available, null);
});

test('one bad message never blocks the batch: only it is reported failed, the rest are processed', async () => {
  const { repo, run } = make();
  const oversize = { messageId: 'big', body: JSON.stringify({ provider: 'shopify', deliveryId: 'dbig', topic: 'orders/create', oversize: true, resourceId: 5 }) };
  const poison = { messageId: 'poison', body: 'not json at all' };
  const good = rec('orders/create', order(1008));
  const out = await run(oversize, poison, good);
  assert.deepEqual(out.batchItemFailures.map((f) => f.itemIdentifier).sort(), ['big', 'poison']);
  assert.ok(repo.orders.has('shopify:1008'));
});

test('unknown topics and providers are acknowledged and ignored; invalid JSON bodies become exceptions', async () => {
  const { repo, run } = make();
  assert.deepEqual(await run(rec('products/update', { id: 1 })), { batchItemFailures: [] });
  assert.deepEqual(await run({ messageId: 'amz', body: JSON.stringify({ provider: 'amazon', deliveryId: 'a1', topic: 'x', body: '{}' }) }), { batchItemFailures: [] });
  assert.deepEqual(await run({ messageId: 'bad', body: JSON.stringify({ provider: 'shopify', deliveryId: 'b1', topic: 'orders/create', body: '{oops' }) }), { batchItemFailures: [] });
  assert.equal(repo.exceptions.length, 1); assert.match(repo.exceptions[0].reason, /not valid JSON/);
});

test('a concurrent update conflict is retried against fresh state, and gives up after the limit', async () => {
  const repo = createMemoryRepo(); const real = repo.saveOrder; let calls = 0;
  repo.saveOrder = async (o, v) => { if (++calls === 1) throw new Conflict(); return real(o, v); };
  const { run } = make({ repo });
  await run(rec('orders/create', order(1009, { financial_status: 'paid' })));
  assert.equal(repo.orders.get('shopify:1009').order.state, 'payment_confirmed');
  const stuck = createMemoryRepo(); stuck.saveOrder = async () => { throw new Conflict(); };
  const s = make({ repo: stuck }); const r = rec('orders/paid', order(1010, { financial_status: 'paid' }));
  assert.deepEqual(await s.run(r), { batchItemFailures: [{ itemIdentifier: r.messageId }] });
});

// ---- DynamoDB repository against a fake that implements the three condition expressions it relies on ---------------
function fakeDynamo() {
  const items = new Map(); const sent = [];
  class Cmd { constructor(input) { this.input = input; } }
  class Get extends Cmd {} class Put extends Cmd {}
  const condFail = () => Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });
  const send = async (c) => {
    sent.push(c);
    const i = c.input;
    if (c instanceof Get) { assert.equal(i.ConsistentRead, true); return { Item: items.get(i.Key.pk) ? structuredClone(items.get(i.Key.pk)) : undefined }; }
    const cur = items.get(i.Item.pk);
    if (i.ConditionExpression === 'attribute_not_exists(pk)' && cur) throw condFail();
    if (i.ConditionExpression === 'version = :v' && (!cur || cur.version !== i.ExpressionAttributeValues[':v'])) throw condFail();
    if (i.ConditionExpression === 'attribute_not_exists(pk) OR updatedAt < :u' && cur && !(cur.updatedAt < i.ExpressionAttributeValues[':u'])) throw condFail();
    items.set(i.Item.pk, structuredClone(i.Item));
    return {};
  };
  return { items, sent, send, cmd: { Get, Put } };
}

test('the DynamoDB repository gives the worker the same behaviour as the in-memory one', async () => {
  const f = fakeDynamo();
  const repo = createDynamoRepo({ tableName: 'core', send: f.send, cmd: f.cmd, now: () => NOW });
  const { run } = make({ repo });
  await run(rec('orders/create', order(2001, { financial_status: 'paid' })));
  await run(rec('orders/paid', order(2001, { financial_status: 'paid' })));
  const stored = f.items.get('ORDER#shopify:2001');
  assert.equal(stored.order.state, 'payment_confirmed'); assert.equal(stored.version, 2);
  const inbox = [...f.items.keys()].filter((k) => k.startsWith('INBOX#'));
  assert.equal(inbox.length, 2);
  assert.equal(f.items.get(inbox[0]).ttl, Math.floor(NOW / 1000) + 30 * 86400);
  await run(rec('inventory_levels/update', { inventory_item_id: 1, location_id: 2, available: 5, updated_at: '2026-12-20T10:00:00Z' }));
  await run(rec('inventory_levels/update', { inventory_item_id: 1, location_id: 2, available: 1, updated_at: '2026-12-20T09:00:00Z' }));
  assert.equal(f.items.get('INV#1:2').available, 5);
  await assert.rejects(repo.saveOrder(stored.order, 99), Conflict);
  const bad = order(2002, { line_items: [{ id: 1, sku: null, quantity: 1, price: '1.00', properties: [] }] });
  await run(rec('orders/create', bad));
  assert.ok([...f.items.keys()].some((k) => k.startsWith('EXC#shopify:2002#orders/create')));
  assert.ok(f.sent.every((c) => c.input.TableName === 'core'));
});
