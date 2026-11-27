import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { verifyShopifyHmac, verifyTimestampedHmac, WebhookInbox, Outbox } from '../src/webhooks.js';

const SECRET = 'test-secret-not-real';
const body = JSON.stringify({ id: 1, name: '#1001' });

test('shopify HMAC matches an independent openssl computation', () => {
  const viaOpenssl = execFileSync('openssl', ['dgst', '-sha256', '-hmac', SECRET, '-binary'], { input: body }).toString('base64');
  assert.equal(verifyShopifyHmac(body, viaOpenssl, SECRET), true);
});

test('shopify HMAC rejects tampered body, wrong secret, missing header', () => {
  const good = createHmac('sha256', SECRET).update(body).digest('base64');
  assert.equal(verifyShopifyHmac(body + ' ', good, SECRET), false);
  assert.equal(verifyShopifyHmac(body, good, 'other'), false);
  assert.equal(verifyShopifyHmac(body, '', SECRET), false);
  assert.equal(verifyShopifyHmac(body, 'short', SECRET), false);
});

test('timestamped HMAC enforces a replay window', () => {
  const ts = '1800000000';
  const sig = createHmac('sha256', SECRET).update(`${ts}.`).update(body).digest('hex');
  const now = 1800000000 * 1000;
  assert.equal(verifyTimestampedHmac({ rawBody: body, signatureHex: sig, timestamp: ts, secret: SECRET, now }), true);
  assert.equal(verifyTimestampedHmac({ rawBody: body, signatureHex: sig, timestamp: ts, secret: SECRET, now: now + 6 * 60 * 1000 }), false);
});

function makeInbox() {
  const outbox = new Outbox({ maxAttempts: 3, baseDelayMs: 1000 });
  const verify = (provider, raw, headers) => verifyShopifyHmac(raw, headers['x-shopify-hmac-sha256'], SECRET);
  return { outbox, inbox: new WebhookInbox({ verify, outbox }) };
}
const sign = (b) => createHmac('sha256', SECRET).update(b).digest('base64');

test('inbox verifies first, dedupes redeliveries, and enqueues exactly once', () => {
  const { inbox, outbox } = makeInbox();
  const msg = { provider: 'shopify', deliveryId: 'wh-1', topic: 'orders/create', rawBody: body, headers: { 'x-shopify-hmac-sha256': sign(body) } };
  assert.equal(inbox.receive(msg).status, 'accepted');
  assert.equal(inbox.receive(msg).status, 'duplicate');
  assert.equal(inbox.receive({ ...msg, deliveryId: 'wh-2', headers: { 'x-shopify-hmac-sha256': 'bad' } }).status, 'rejected');
  assert.equal(inbox.receive({ ...msg, deliveryId: '' }).status, 'rejected');
  assert.equal(outbox.items.size, 1);
});

test('outbox retries with exponential backoff, dead-letters after max attempts, and supports replay', async () => {
  const outbox = new Outbox({ maxAttempts: 3, baseDelayMs: 1000 });
  outbox.enqueue({ type: 'shopify.orders/create', dedupeKey: 'k1', payload: { id: 1 } });
  let fail = true; let calls = 0;
  const handlers = { 'shopify.orders/create': async () => { calls++; if (fail) throw new Error('db down'); } };
  let r = await outbox.drain(handlers, 0);
  assert.deepEqual(r, { done: 0, retried: 1, dead: 0, deferred: 0 });
  r = await outbox.drain(handlers, 500);            // not yet due (next at 1000)
  assert.equal(calls, 1);
  r = await outbox.drain(handlers, 1000);           // attempt 2, next +2000
  assert.equal(outbox.items.get(1).nextAt, 3000);
  r = await outbox.drain(handlers, 3000);           // attempt 3 -> dead
  assert.equal(r.dead, 1);
  assert.equal(outbox.deadLetters().length, 1);
  fail = false;
  outbox.replay(1);
  r = await outbox.drain(handlers, 4000);
  assert.equal(r.done, 1);
  assert.equal(outbox.items.get(1).status, 'done');
});

test('enqueue de-duplicates on dedupeKey and unknown handler fails safely into retry', async () => {
  const outbox = new Outbox({ maxAttempts: 2 });
  const a = outbox.enqueue({ type: 'x', dedupeKey: 'same', payload: {} });
  const b = outbox.enqueue({ type: 'x', dedupeKey: 'same', payload: {} });
  assert.equal(a, b);
  const r = await outbox.drain({}, 0);
  assert.equal(r.retried, 1);
  assert.throws(() => outbox.replay(a), /only dead-lettered/);
});

test('backoff is capped', () => {
  const o = new Outbox({ baseDelayMs: 1000, capDelayMs: 5000 });
  assert.equal(o.backoff(1), 1000);
  assert.equal(o.backoff(10), 5000);
});
