import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, uaClass } from '../src/handler.js';
import { generatePublicToken } from '../../../packages/domain/src/nfc.js';

const T = generatePublicToken(() => Buffer.alloc(16, 5));
const ev = (path, extra = {}) => ({ rawPath: path, requestContext: { http: { method: 'GET', sourceIp: '203.0.113.9' } }, headers: { 'user-agent': 'Mozilla iPhone', 'cloudfront-viewer-country': 'US' }, ...extra });
function make(routes = {}, profiles = {}, opts = {}) {
  const logs = [];
  const store = { getRoute: async (t) => { if (opts.down) throw new Error('dynamodb unavailable'); return routes[t] || null; }, getProfile: async (s) => { if (opts.down) throw new Error('down'); return profiles[s] || null; } };
  return { h: createHandler({ store, log: (o) => logs.push(o), now: () => Date.parse('2026-12-01T00:00:00Z') }), logs };
}

test('NFC and QR paths resolve the same device to the same place; QR is logged as kind qr', async () => {
  const { h, logs } = make({ [T]: { state: 'active', profileSlug: 'amara', profilePublic: true } });
  const a = await h(ev(`/t/${T}`)); const b = await h(ev(`/q/${T}`));
  assert.equal(a.statusCode, 302); assert.equal(a.headers.location, 'https://hello.heyjambo.com/u/amara');
  assert.equal(b.headers.location, a.headers.location);
  assert.deepEqual(logs.map((l) => l.kind), ['nfc', 'qr']);
  assert.equal(logs[0].uaClass, 'ios'); assert.equal(logs[0].country, 'US');
  assert.match(logs[0].ipHash, /^[0-9a-f]{16}$/); assert.ok(!JSON.stringify(logs).includes('203.0.113.9'));   // raw IP never logged
});

test('unclaimed shipped device goes to activation; lowercase tokens are tolerated', async () => {
  const { h } = make({ [T]: { state: 'shipped', profileSlug: null, profilePublic: false } });
  const r = await h(ev(`/t/${T.toLowerCase()}`));
  assert.equal(r.headers.location, `https://hello.heyjambo.com/activate?t=${T}`);
  const act = await h(ev('/activate', { queryStringParameters: { t: T } }));
  assert.equal(act.headers.location, `https://app.heyjambo.com/activate?t=${T}`);
  const bad = await h(ev('/activate', { queryStringParameters: { t: '../../etc/passwd' } }));
  assert.equal(bad.headers.location, 'https://app.heyjambo.com/activate');        // junk is dropped, never reflected
});

test('unknown and malformed tokens return the identical 404 page without touching the store', async () => {
  let reads = 0;
  const h = createHandler({ store: { getRoute: async () => { reads++; return null; }, getProfile: async () => null }, log: () => {} });
  const known = await h(ev(`/t/${generatePublicToken()}`)); const junk = await h(ev('/t/not-a-token'));
  assert.equal(known.statusCode, 404); assert.equal(junk.statusCode, 404); assert.equal(known.body, junk.body);
  assert.equal(reads, 1);                                                          // only the well-formed token hits DynamoDB
});

test('fail soft: when the store is down a tap lands on a friendly page, never an error', async () => {
  const { h, logs } = make({}, {}, { down: true });
  const r = await h(ev(`/t/${T}`));
  assert.equal(r.statusCode, 302); assert.equal(r.headers.location, 'https://hello.heyjambo.com/hello');
  assert.ok(logs.some((l) => l.event === 'store_error') && logs.some((l) => l.degraded === true));
  const p = await h(ev('/u/amara')); assert.equal(p.statusCode, 503); assert.equal(p.headers['retry-after'], '30');
  const hz = await h(ev('/healthz')); assert.equal(hz.statusCode, 200);            // health check does not depend on the store
});

test('public profile renders only public, escaped data; private or missing profiles are 404', async () => {
  const { h } = make({}, { amara: { public: true, displayName: '<b>Amara</b>', headline: 'Founder', links: [{ label: 'Site', url: 'https://example.com' }], ownerEmail: 'leak@example.com' }, secret: { public: false, displayName: 'Hidden' } });
  const ok = await h(ev('/u/Amara'));
  assert.equal(ok.statusCode, 200); assert.ok(ok.body.includes('&lt;b&gt;Amara&lt;/b&gt;')); assert.ok(!ok.body.includes('leak@example.com'));
  assert.equal((await h(ev('/u/secret'))).statusCode, 404); assert.equal((await h(ev('/u/nobody'))).statusCode, 404);
  assert.equal((await h(ev('/u/..%2f..'))).statusCode, 404);
});

test('security headers on every page, no caching of taps, methods restricted, static pages and revoked state', async () => {
  const { h } = make({ [T]: { state: 'revoked', profileSlug: null, profilePublic: false } });
  const r = await h(ev(`/t/${T}`)); assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.equal(r.headers.location, 'https://hello.heyjambo.com/revoked');
  const page = await h(ev('/revoked')); assert.equal(page.statusCode, 200); assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  const post = await h({ ...ev('/hello'), requestContext: { http: { method: 'POST' } } }); assert.equal(post.statusCode, 405);
  assert.equal(uaClass('Googlebot'), 'bot'); assert.equal(uaClass('Mozilla Android 14'), 'android'); assert.equal(uaClass(''), 'unknown');
});
