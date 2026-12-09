import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { provisionBatch, parseReadbackCsv, applyReadback, MAX_BATCH } from '../src/provisioning.js';
import { routeItem, profileItem, planRouteLoad, applyRouteLoad, ROUTE_KEYS, PROFILE_KEYS } from '../src/routes.js';
import { reconcileProvisioning, assertSafeTagUrl, newDevice } from '../src/nfc.js';

const batch = (over = {}) => provisionBatch({ type: 'card', chip: 'NTAG213', count: 50, batchId: 'B-2027-01', ...over });

test('a batch has unique tokens, claim codes that match hashes, and a supplier manifest with no secrets', () => {
  const b = batch();
  assert.equal(b.devices.length, 50);
  assert.equal(new Set(b.devices.map((d) => d.token)).size, 50);
  assert.equal(b.claimCodes.length, 50);
  for (const [i, d] of b.devices.entries()) {
    assert.equal(d.state, 'registered');
    assert.equal(createHash('sha256').update(d.claim.salt).update(b.claimCodes[i].code).digest('hex'), d.claim.hash);
    assertSafeTagUrl(b.manifest.rows[i].url);
  }
  for (const c of b.claimCodes) assert.ok(!b.manifest.csv.includes(c.code), 'claim code must never reach the supplier');
  for (const d of b.devices) { assert.ok(!b.manifest.csv.includes(d.claim.hash)); assert.ok(!b.manifest.csv.includes(d.claim.salt)); }
  assert.equal(b.summary.manifestSha256, createHash('sha256').update(b.manifest.csv).digest('hex'));
});

test('invalid batch requests are refused: type, chip, count, batch id', () => {
  assert.throws(() => batch({ type: 'ring' }), /type must be/);
  assert.throws(() => batch({ type: 'keychain' }), /type must be/);
  assert.throws(() => batch({ chip: 'NTAG999' }), /unknown chip/);
  assert.throws(() => batch({ count: 0 }), /count/);
  assert.throws(() => batch({ count: MAX_BATCH + 1 }), /count/);
  assert.throws(() => batch({ count: 1.5 }), /count/);
  assert.throws(() => batch({ batchId: 'bad id!' }), /batchId/);
});

test('a token collision with an existing token is regenerated, never reused', () => {
  const first = batch({ count: 3 });
  const second = batch({ count: 3, existingTokens: new Set(first.devices.map((d) => d.token)) });
  const all = new Set([...first.devices, ...second.devices].map((d) => d.token));
  assert.equal(all.size, 6);
});

test('route items hold only the allowlisted keys and no personal or claim data', () => {
  const d = { ...newDevice({ type: 'card', chip: 'NTAG213', batchId: 'B-1' }), state: 'claimed', ownerId: 'cust_secret', profileId: 'p1', claim: { hash: 'x' } };
  const item = routeItem(d, { profile: { slug: 'jane-doe', public: true, email: 'jane@example.com' } });
  assert.deepEqual(Object.keys(item).sort(), [...ROUTE_KEYS].sort());
  assert.equal(item.profileSlug, 'jane-doe'); assert.equal(item.profilePublic, true);
  assert.ok(!JSON.stringify(item).includes('cust_secret') && !JSON.stringify(item).includes('jane@example.com'));
  const prof = profileItem({ slug: 'jane-doe', displayName: 'Jane', headline: 'h', links: [{ label: 'a', url: 'https://x.test' }, { label: 'bad', url: 'javascript:alert(1)' }], photoUrl: 'http://insecure.test/p.png', public: true, email: 'jane@example.com', ownerId: 'cust_secret' });
  assert.deepEqual(Object.keys(prof).sort(), [...PROFILE_KEYS].sort());
  assert.equal(prof.links.length, 1); assert.equal(prof.photoUrl, null);
  assert.throws(() => routeItem({ token: 'nope', state: 'registered' }), /valid public token/);
  assert.throws(() => profileItem({ slug: '../etc', displayName: 'x' }), /slug/);
});

test('load plan: creates new, skips unchanged, updates changed, blocks reviving a revoked route', () => {
  const b = batch({ count: 4 });
  const [a, c, d, e] = b.routes;
  const existing = new Map([[c.pk, { ...c, updatedAt: 'older' }], [d.pk, { ...d, state: 'programmed' }], [e.pk, { ...e, state: 'revoked' }]]);
  const plan = planRouteLoad(existing, [a, c, { ...d, state: 'in_stock' }, { ...e, state: 'active' }]);
  assert.deepEqual(plan.create.map((x) => x.pk), [a.pk]);
  assert.deepEqual(plan.unchanged.map((x) => x.pk), [c.pk]);
  assert.deepEqual(plan.update.map((x) => x.pk), [d.pk]);
  assert.deepEqual(plan.blocked, [{ pk: e.pk, from: 'revoked', to: 'active' }]);
});

test('apply writes 25 per call, retries unprocessed items with backoff, and fails loudly when it cannot finish', async () => {
  const items = batch({ count: 60 }).routes;
  const calls = []; let flaky = true; const sleeps = [];
  const batchWrite = async (req) => {
    const [[table, reqs]] = Object.entries(req); calls.push(reqs.length);
    if (flaky && calls.length === 1) { flaky = false; return { UnprocessedItems: { [table]: reqs.slice(20) } }; }
    return { UnprocessedItems: {} };
  };
  const out = await applyRouteLoad({ batchWrite, tableName: 't', items, sleep: async (ms) => sleeps.push(ms) });
  assert.equal(out.written, 60);
  assert.deepEqual(calls.slice(0, 2), [25, 5]);
  assert.equal(sleeps.length, 1);
  await assert.rejects(applyRouteLoad({ batchWrite: async (r) => ({ UnprocessedItems: r }), tableName: 't', items: items.slice(0, 3), sleep: async () => {}, maxRetries: 2 }), /gave up/);
});

test('read-back CSV: strict parsing; reconcile flags missing, duplicate, unexpected; only a clean batch becomes programmed', () => {
  const b = batch({ count: 3 });
  const uid = (n) => `04A1B2C3D4E5${String(n).padStart(2, '0')}`;
  const csv = ['token,uid', ...b.devices.map((d, i) => `${d.token},${uid(i)}`)].join('\n');
  const rows = parseReadbackCsv(csv);
  const ok = applyReadback(b.devices, b.manifest.rows, rows);
  assert.equal(ok.ok, true);
  assert.ok(ok.devices.every((d) => d.state === 'programmed' && d.uid));
  const missing = applyReadback(b.devices, b.manifest.rows, rows.slice(1));
  assert.equal(missing.ok, false); assert.equal(missing.devices[0].state, 'registered');
  assert.deepEqual(missing.report.issues.map((i) => i.type), ['missing']);
  const dupUid = applyReadback(b.devices, b.manifest.rows, [rows[0], { ...rows[1], uid: rows[0].uid }, rows[2]]);
  assert.equal(dupUid.ok, false);
  assert.throws(() => parseReadbackCsv('wrong,header\n'), /header/);
  assert.throws(() => parseReadbackCsv(`token,uid\nBAD,${uid(1)}`), /invalid token/);
  assert.throws(() => parseReadbackCsv(`token,uid\n${b.devices[0].token},XYZ`), /uid/);
  assert.equal(reconcileProvisioning(b.manifest.rows, rows).ok, true);
});
