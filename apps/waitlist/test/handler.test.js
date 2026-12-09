import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, SKUS, CONSENT_VERSION, DAILY_CAP_PER_IP } from '../src/handler.js';
import { createWaitlistStore, signupKey } from '../src/store.js';
import catalog from '../../storefront/content/catalog.json' with { type: 'json' };

const ORIGIN = 'https://heyjambo.com';
function memStore() {
  const signups = new Map(); const counters = new Map();
  return { signups, counters,
    async putSignup(s) { const k = signupKey(s.sku, s.email); if (signups.has(k)) return 'exists'; signups.set(k, s); return 'created'; },
    async bumpIp(k) { counters.set(k, (counters.get(k) || 0) + 1); return counters.get(k); } };
}
function make(over = {}) {
  const store = over.store || memStore(); const logs = [];
  const h = createHandler({ store, allowedOrigins: [ORIGIN, 'https://www.heyjambo.com'], ipSalt: 's', now: () => Date.parse('2026-12-20T12:00:00Z'), log: (o) => logs.push(o) });
  return { h, store, logs };
}
const req = (body, { method = 'POST', headers = {}, ip = '203.0.113.5', path = '/v1/waitlist', raw } = {}) => ({ rawPath: path, requestContext: { http: { method, sourceIp: ip } },
  headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
const good = { email: 'Jane.Doe@Example.com ', sku: 'JMB-CRD-SIG', consent: true };

test('the accepted SKUs are exactly the storefront catalog (the two lists cannot drift apart)', () => {
  assert.deepEqual([...SKUS].sort(), catalog.map((p) => p.sku).sort());
});

test('a valid signup stores a normalised email with consent version and time, and answers with the generic success', async () => {
  const { h, store, logs } = make();
  const r = await h(req(good));
  assert.equal(r.statusCode, 200); assert.deepEqual(JSON.parse(r.body), { status: 'ok' });
  assert.equal(r.headers['access-control-allow-origin'], ORIGIN);
  const [s] = [...store.signups.values()];
  assert.equal(s.email, 'jane.doe@example.com'); assert.equal(s.sku, 'JMB-CRD-SIG'); assert.equal(s.consentVersion, CONSENT_VERSION); assert.equal(s.consentAt, '2026-12-20T12:00:00.000Z');
  assert.ok(!JSON.stringify(logs).includes('jane.doe'), 'the email address is never logged');
});

test('a repeat signup gets the identical answer, so nobody can learn who is on the list', async () => {
  const { h, store } = make();
  const a = await h(req(good)); const b = await h(req({ ...good, email: 'JANE.DOE@example.com' }));
  assert.deepEqual([a.statusCode, a.body], [b.statusCode, b.body]);
  assert.equal(store.signups.size, 1);
  await h(req({ ...good, sku: 'JMB-DOT-SIG' }));
  assert.equal(store.signups.size, 2, 'the same person may wait for a different product');
});

test('consent is mandatory and must be literally true; invalid email and SKU are rejected', async () => {
  const { h, store } = make();
  for (const consent of [undefined, false, 'true', 1, null]) assert.equal((await h(req({ ...good, consent }))).statusCode, 422);
  for (const email of ['', 'nope', 'a@b', 'a b@c.com', '<x>@y.com', `${'a'.repeat(250)}@x.com`, 42, null]) assert.equal((await h(req({ ...good, email }))).statusCode, 422, String(email));
  for (const sku of ['JMB-RNG-SIG', '', null, 'jmb-crd-sig']) assert.equal((await h(req({ ...good, sku }))).statusCode, 422);
  assert.equal(store.signups.size, 0);
});

test('bots that fill the hidden field get the same success answer and nothing is stored', async () => {
  const { h, store, logs } = make();
  const r = await h(req({ ...good, website: 'http://spam.example' }));
  assert.equal(r.statusCode, 200); assert.equal(store.signups.size, 0);
  assert.ok(logs.some((l) => l.event === 'waitlist_honeypot'));
});

test('only the site origins may call it; preflight is answered for them and refused for others; JSON only; size capped', async () => {
  const { h } = make();
  assert.equal((await h(req(good, { headers: { origin: 'https://evil.example' } }))).statusCode, 403);
  const pre = await h(req(undefined, { method: 'OPTIONS' }));
  assert.equal(pre.statusCode, 204); assert.equal(pre.headers['access-control-allow-origin'], ORIGIN); assert.match(pre.headers['access-control-allow-methods'], /POST/);
  assert.equal((await h(req(undefined, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }))).statusCode, 403);
  assert.equal((await h(req(good, { headers: { 'content-type': 'text/plain' } }))).statusCode, 415);
  assert.equal((await h(req(good, { headers: { 'content-type': 'application/x-www-form-urlencoded' } }))).statusCode, 415);
  assert.equal((await h(req({ ...good, source: 'x'.repeat(3000) }))).statusCode, 413);
  assert.equal((await h(req(undefined, { raw: '{oops' }))).statusCode, 400);
  assert.equal((await h(req(undefined, { raw: '[1,2]' }))).statusCode, 400);
  assert.equal((await h(req(good, { method: 'GET' }))).statusCode, 405);
  assert.equal((await h(req(good, { path: '/v1/other' }))).statusCode, 404);
  const noOrigin = await h(req(good, { headers: { origin: undefined } }));   // server-to-server callers have no Origin header
  assert.equal(noOrigin.statusCode, 200); assert.equal(noOrigin.headers['access-control-allow-origin'], undefined);
});

test('per-IP daily cap: the 21st request from one address is refused; another address is unaffected', async () => {
  const { h } = make();
  for (let i = 0; i < DAILY_CAP_PER_IP; i++) assert.equal((await h(req({ ...good, email: `u${i}@example.com` }))).statusCode, 200);
  const over = await h(req({ ...good, email: 'late@example.com' }));
  assert.equal(over.statusCode, 429); assert.equal(over.headers['retry-after'], '3600');
  assert.equal((await h(req(good, { ip: '198.51.100.9' }))).statusCode, 200);
});

test('the IP address is never stored or logged, only a salted daily hash', async () => {
  const { h, store, logs } = make();
  await h(req(good, { ip: '203.0.113.77' }));
  assert.ok(![...store.counters.keys()].some((k) => k.includes('203.0.113.77')));
  assert.ok(!JSON.stringify([...store.signups.values()]).includes('203.0.113.77'));
  assert.ok(!JSON.stringify(logs).includes('203.0.113.77'));
});

test('store failures answer 503 with retry-after, never a success that was not saved', async () => {
  const a = make({ store: { putSignup: async () => { throw new Error('boom'); }, bumpIp: async () => 1 } });
  const r = await a.h(req(good)); assert.equal(r.statusCode, 503); assert.equal(r.headers['retry-after'], '30');
  const b = make({ store: { putSignup: async () => 'created', bumpIp: async () => { throw new Error('boom'); } } });
  assert.equal((await b.h(req(good))).statusCode, 503);
});

test('DynamoDB store: first consent wins (conditional create), counter is an atomic ADD with an expiry', async () => {
  const sent = []; class Put { constructor(i) { this.input = i; } } class Update { constructor(i) { this.input = i; } }
  let exists = false;
  const send = async (c) => { sent.push(c); if (c instanceof Put) { if (exists) throw Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' }); exists = true; return {}; } return { Attributes: { n: 3 } }; };
  const store = createWaitlistStore({ tableName: 'core', send, cmd: { Put, Update }, now: () => 1_000_000_000_000 });
  const s = { email: 'a@b.co', sku: 'JMB-CRD-SIG', consentVersion: 'v', consentAt: 't', source: null };
  assert.equal(await store.putSignup(s), 'created'); assert.equal(await store.putSignup(s), 'exists');
  assert.equal(sent[0].input.ConditionExpression, 'attribute_not_exists(pk)'); assert.match(sent[0].input.Item.pk, /^WL#JMB-CRD-SIG#[0-9a-f]{64}$/);
  assert.ok(!sent[0].input.Item.pk.includes('a@b.co'), 'the key holds a hash, not the address');
  assert.equal(await store.bumpIp('2026-12-20#abc'), 3);
  assert.match(sent[2].input.UpdateExpression, /^ADD n :one/); assert.equal(sent[2].input.ExpressionAttributeValues[':ttl'], 1_000_000_000 + 172800);
});

import { signupsToCsv } from '../src/export.js';
test('CSV export is sorted, quotes awkward values and neutralises spreadsheet formula injection', () => {
  const csv = signupsToCsv([
    { email: '=cmd|calc@x.com', sku: 'JMB-DOT-SIG', consentAt: '2026-12-21T00:00:00Z', consentVersion: 'v1', source: 'a,"b"', status: 'unconfirmed', pk: 'WL#secret' },
    { email: 'a@x.com', sku: 'JMB-CRD-SIG', consentAt: '2026-12-20T00:00:00Z', consentVersion: 'v1', source: null, status: 'unconfirmed' },
  ]);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'email,sku,consentAt,consentVersion,source,status');
  assert.equal(lines[1], 'a@x.com,JMB-CRD-SIG,2026-12-20T00:00:00Z,v1,,unconfirmed');
  assert.ok(lines[2].startsWith("'=cmd|calc@x.com,"));
  assert.ok(lines[2].includes('"a,""b"""'));
  assert.ok(!csv.includes('WL#secret'), 'internal keys are not exported');
});
