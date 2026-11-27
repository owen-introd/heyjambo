import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newDevice, deviceTransition, issueClaim, claimDevice, bindProfile, initiateTransfer, acceptTransfer, revokeDevice, replaceDevice,
  buildTagUrl, generatePublicToken,
} from '../src/nfc.js';
import { resolveTap, BASE } from '../src/resolver.js';
import { renderProfileHtml, PAGES, esc } from '../src/pages.js';

function shipped() {
  let d = newDevice({ type: 'dot', chip: 'NTAG213', batchId: 'B1' });
  for (const s of ['programmed', 'qa_passed', 'in_stock', 'allocated', 'shipped']) d = deviceTransition(d, s);
  return issueClaim(d);
}
function owned(ownerId = 'o1') {
  const { device } = shipped();
  return bindProfile(claimDevice(device, { customerId: ownerId, orderOwnerId: ownerId }), { ownerId, profileId: 'p1' });
}

test('profile binding: only the verified owner, only when claimed or active; claimed becomes active', () => {
  const { device } = shipped();
  const claimed = claimDevice(device, { customerId: 'o1', orderOwnerId: 'o1' });
  assert.throws(() => bindProfile(claimed, { ownerId: 'someone-else', profileId: 'p' }), /verified owner/);
  assert.throws(() => bindProfile(device, { ownerId: 'o1', profileId: 'p' }), /not bindable/);
  const bound = bindProfile(claimed, { ownerId: 'o1', profileId: 'p1' });
  assert.equal(bound.state, 'active'); assert.equal(bound.profileId, 'p1');
});

test('ownership transfer: single-use expiring code; old owner and profile binding removed; wrong codes lock out', () => {
  const d = owned('o1');
  assert.throws(() => initiateTransfer(d, { ownerId: 'stranger' }), /verified owner/);
  const { device: pending, code } = initiateTransfer(d, { ownerId: 'o1', now: 1000 });
  assert.ok(!JSON.stringify(pending).includes(code));                       // only a salted hash is stored
  assert.throws(() => acceptTransfer(pending, { newOwnerId: 'o1', code, now: 2000 }), /differ/);
  let locked = pending;
  for (let i = 0; i < 5; i++) { try { acceptTransfer(locked, { newOwnerId: 'o2', code: 'WRONG0000000000A', now: 2000 }); } catch (e) { locked = e.updated; } }
  assert.throws(() => acceptTransfer(locked, { newOwnerId: 'o2', code, now: 3000 }), /locked/);
  assert.throws(() => acceptTransfer(pending, { newOwnerId: 'o2', code, now: 1000 + 73 * 3600 * 1000 }), /expired/);
  const moved = acceptTransfer(pending, { newOwnerId: 'o2', code, now: 5000 });
  assert.equal(moved.ownerId, 'o2'); assert.equal(moved.profileId, null); assert.equal(moved.transfer, null); assert.equal(moved.generation, 2);
  assert.throws(() => acceptTransfer(moved, { newOwnerId: 'o3', code, now: 6000 }), /no transfer pending/);   // single use
});

test('revocation needs a reason, clears bindings, and the tap no longer reaches a profile', () => {
  const d = owned('o1');
  assert.throws(() => revokeDevice(d, {}), /reason/);
  const r = revokeDevice(d, { reason: 'reported stolen' });
  assert.equal(r.state, 'revoked'); assert.equal(r.profileId, null);
  const reg = new Map([[r.token, r]]);
  const res = resolveTap(r.token, reg, new Map([['o1', { slug: 'amara', public: true }]]));
  assert.equal(res.action, 'revoked'); assert.equal(res.location, `${BASE}/revoked`);
  assert.throws(() => deviceTransition(r, 'active'), /Illegal/);              // cannot be quietly re-activated
});

test('replacement: new unclaimed device inherits owner and profile; old device is revoked and linked', () => {
  const old = owned('o1');
  const { device: fresh } = shipped();
  assert.throws(() => replaceDevice(old, fresh, { ownerId: 'impostor' }), /verified owner/);
  const { old: o, replacement } = replaceDevice(old, fresh, { ownerId: 'o1' });
  assert.equal(o.state, 'revoked'); assert.equal(o.replacedBy, fresh.token);
  assert.equal(replacement.ownerId, 'o1'); assert.equal(replacement.profileId, 'p1'); assert.equal(replacement.state, 'active');
  const { device: owned2 } = shipped();
  assert.throws(() => replaceDevice(old, claimDevice(owned2, { customerId: 'x', orderOwnerId: 'x' }), { ownerId: 'o1' }), /shipped or delivered/);
});

test('resolver: chip token and QR alias token resolve identically; unknown tokens look identical to invalid ones', () => {
  const d = owned('o1');
  const qrToken = generatePublicToken();
  const reg = new Map([[d.token, d], [qrToken, d]]);
  const profiles = new Map([['o1', { slug: 'amara', public: true }]]);
  assert.deepEqual(resolveTap(d.token, reg, profiles), resolveTap(qrToken, reg, profiles));
  assert.equal(resolveTap(d.token, reg, profiles).location, 'https://hello.heyjambo.com/u/amara');
  assert.deepEqual(resolveTap(generatePublicToken(), reg, profiles), resolveTap('nope', reg, profiles));
  const priv = resolveTap(d.token, reg, new Map([['o1', { slug: 'amara', public: false }]]));
  assert.equal(priv.action, 'hello');
});

test('permanent paths: shipped device goes to /activate on the hello host, never to the main site', () => {
  const { device } = shipped();
  const res = resolveTap(device.token, new Map([[device.token, device]]), new Map());
  assert.equal(res.location, `https://hello.heyjambo.com/activate?t=${device.token}`);
  assert.ok(!res.location.includes('//heyjambo.com'));
});

test('profile page escapes markup, drops non-http links, never renders unknown fields', () => {
  const html = renderProfileHtml({ displayName: '<script>alert(1)</script>', headline: 'a & b', links: [{ label: 'Site', url: 'https://example.com' }, { label: 'Bad', url: 'javascript:alert(1)' }], secret: 'S3CR3T', ownerEmail: 'x@y.z' });
  assert.ok(!html.includes('<script>')); assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('javascript:')); assert.ok(html.includes('https://example.com'));
  assert.ok(!html.includes('S3CR3T') && !html.includes('x@y.z'));
  assert.equal(esc('"\'<>&'), '&quot;&#39;&lt;&gt;&amp;');
  for (const k of ['hello', 'lost', 'paused', 'revoked', 'notFound']) assert.ok(PAGES[k]().startsWith('<!doctype html>'));
});
