import test from 'node:test';
import assert from 'node:assert/strict';
import { runChecks, emfLines, UNREGISTERED_TOKEN, LATENCY_BUDGET_MS } from '../src/check.js';
import { isValidToken } from '../../../packages/domain/src/nfc.js';

const res = (status, body = '') => ({ status, text: async () => body });
const fakeFetch = (map) => async (url) => { const path = new URL(url).pathname; const r = map(path); if (r instanceof Error) throw r; return r; };
const good = (p) => (p === '/healthz' ? res(200, '{"ok":true,"service":"resolver"}') : res(404));

test('the unregistered probe token is well formed (so it exercises the real lookup path) and is not a real device', () => {
  assert.ok(isValidToken(UNREGISTERED_TOKEN));
});

test('healthy resolver: both checks pass', async () => {
  const out = await runChecks({ host: 'hello.heyjambo.com', fetchFn: fakeFetch(good) });
  assert.equal(out.ok, true);
  assert.deepEqual(out.results.map((r) => [r.check, r.ok]), [['healthz', true], ['unknown_token_fails_soft', true]]);
});

test('a tap for an unknown token may redirect (302) or say not found (404), but a 5xx fails the check', async () => {
  assert.equal((await runChecks({ host: 'h', fetchFn: fakeFetch((p) => (p === '/healthz' ? good(p) : res(302))) })).ok, true);
  const bad = await runChecks({ host: 'h', fetchFn: fakeFetch((p) => (p === '/healthz' ? good(p) : res(502))) });
  assert.equal(bad.ok, false); assert.equal(bad.results[1].ok, false);
});

test('unhealthy bodies, wrong status, network errors and timeouts all fail without throwing', async () => {
  assert.equal((await runChecks({ host: 'h', fetchFn: fakeFetch((p) => (p === '/healthz' ? res(200, '{"ok":false}') : res(404))) })).results[0].ok, false);
  assert.equal((await runChecks({ host: 'h', fetchFn: fakeFetch((p) => (p === '/healthz' ? res(200, 'not json') : res(404))) })).results[0].ok, false);
  assert.equal((await runChecks({ host: 'h', fetchFn: fakeFetch((p) => (p === '/healthz' ? res(503) : res(404))) })).results[0].ok, false);
  const down = await runChecks({ host: 'h', fetchFn: fakeFetch(() => new Error('ECONNREFUSED')) });
  assert.equal(down.ok, false); assert.equal(down.results[0].status, 0);
  const hang = await runChecks({ host: 'h', timeoutMs: 20, fetchFn: (url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))) });
  assert.equal(hang.ok, false);
});

test('slow answers fail the latency budget even when the status is right', async () => {
  let t = 0; const now = () => (t += LATENCY_BUDGET_MS + 1);
  const out = await runChecks({ host: 'h', fetchFn: fakeFetch(good), now });
  assert.equal(out.ok, false);
});

test('EMF lines are valid JSON with the metric names the alarm uses, and no secrets or URLs', () => {
  const lines = emfLines({ env: 'prod', results: [{ check: 'healthz', ok: true, status: 200, ms: 42 }, { check: 'unknown_token_fails_soft', ok: false, status: 502, ms: 900 }], now: () => 1 });
  const [a, b] = lines.map((l) => JSON.parse(l));
  assert.equal(a._aws.CloudWatchMetrics[0].Namespace, 'JAMBO');
  assert.deepEqual(a._aws.CloudWatchMetrics[0].Dimensions, [['Env', 'Check']]);
  assert.equal(a.CheckSuccess, 1); assert.equal(b.CheckSuccess, 0); assert.equal(b.Check, 'unknown_token_fails_soft');
  assert.ok(!lines.join('').includes('http'));
});
