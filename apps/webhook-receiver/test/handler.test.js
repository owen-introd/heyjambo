import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createWebhookHandler } from '../src/handler.js';

const SECRET = 'unit-test-secret';
const sign = (b) => createHmac('sha256', SECRET).update(b).digest('base64');
function make({ failQueue = false, failSecret = false } = {}) {
  const sent = []; const logs = [];
  const h = createWebhookHandler({ getSecret: async () => { if (failSecret) throw new Error('x'); return SECRET; }, queue: { send: async (m) => { if (failQueue) throw new Error('sqs down'); sent.push(m); } }, expectedShop: 'heyjambo.myshopify.com', log: (o) => logs.push(o), now: () => Date.parse('2026-12-01T00:00:00Z') });
  return { h, sent, logs };
}
const req = (body, over = {}, headers = {}) => ({ rawPath: '/v1/webhooks/shopify', requestContext: { http: { method: 'POST' } }, body, isBase64Encoded: false,
  headers: { 'X-Shopify-Hmac-Sha256': sign(body), 'X-Shopify-Webhook-Id': 'wh-1', 'X-Shopify-Topic': 'orders/create', 'X-Shopify-Shop-Domain': 'heyjambo.myshopify.com', ...headers }, ...over });

test('valid delivery is verified, enqueued with ids, and acknowledged; body and signature are never logged', async () => {
  const { h, sent, logs } = make(); const body = JSON.stringify({ id: 1001, total_price: '29.99' });
  const r = await h(req(body));
  assert.equal(r.statusCode, 200); assert.equal(sent.length, 1);
  assert.equal(sent[0].deliveryId, 'wh-1'); assert.equal(sent[0].topic, 'orders/create'); assert.equal(sent[0].body, body);
  assert.ok(!JSON.stringify(logs).includes('29.99') && !JSON.stringify(logs).includes(sign(body)));
});

test('bad signature, tampered body, wrong shop and missing headers are rejected before anything is enqueued', async () => {
  const { h, sent } = make(); const body = '{"id":1}';
  assert.equal((await h(req(body, {}, { 'X-Shopify-Hmac-Sha256': 'AAAA' }))).statusCode, 401);
  assert.equal((await h(req(body + ' ', {}, { 'X-Shopify-Hmac-Sha256': sign(body) }))).statusCode, 401);
  assert.equal((await h(req(body, {}, { 'X-Shopify-Shop-Domain': 'evil.myshopify.com' }))).statusCode, 401);
  const noId = req(body); delete noId.headers['X-Shopify-Webhook-Id']; assert.equal((await h(noId)).statusCode, 400);
  assert.equal(sent.length, 0);
});

test('duplicate deliveries are both enqueued with the same delivery id (the consumer de-duplicates); base64 bodies are decoded exactly', async () => {
  const { h, sent } = make(); const body = '{"id":7,"note":"héllo"}';
  const ev = req(Buffer.from(body).toString('base64'), { isBase64Encoded: true }, { 'X-Shopify-Hmac-Sha256': sign(Buffer.from(body)) });
  assert.equal((await h(ev)).statusCode, 200); assert.equal((await h(ev)).statusCode, 200);
  assert.equal(sent.length, 2); assert.equal(sent[0].deliveryId, sent[1].deliveryId); assert.equal(sent[0].body, body);
});

test('queue or secret outage returns 500 so Shopify retries; oversize bodies become pointer messages', async () => {
  assert.equal((await make({ failQueue: true }).h(req('{"id":1}'))).statusCode, 500);
  assert.equal((await make({ failSecret: true }).h(req('{"id":1}'))).statusCode, 500);
  const { h, sent } = make(); const big = JSON.stringify({ id: 42, pad: 'x'.repeat(210 * 1024) });
  assert.equal((await h(req(big))).statusCode, 200);
  assert.equal(sent[0].oversize, true); assert.equal(sent[0].resourceId, 42); assert.equal(sent[0].body, undefined);
});

test('only POST to a known provider path is served', async () => {
  const { h } = make();
  assert.equal((await h({ ...req('{}'), requestContext: { http: { method: 'GET' } } })).statusCode, 405);
  assert.equal((await h(req('{}', { rawPath: '/v1/webhooks/amazon' }))).statusCode, 404);
});
