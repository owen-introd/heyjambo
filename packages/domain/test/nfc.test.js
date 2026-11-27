import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generatePublicToken, isValidToken, buildTagUrl, assertSafeTagUrl, buildNdefUri, buildType2Tlv, fitsChip, parseNdefUri,
  newDevice, deviceTransition, issueClaim, claimDevice, resetReturnedDevice, buildSupplierManifest, reconcileProvisioning,
  aesCmac, ReplayGuard, DEVICE_STATES,
} from '../src/nfc.js';

const hex = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

test('public tokens are unique, valid, and checksum-protected', () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) { const t = generatePublicToken(); assert.ok(isValidToken(t)); assert.equal(t.length, 26); seen.add(t); }
  assert.equal(seen.size, 5000);
  const t = generatePublicToken();
  const bad = (t[0] === '0' ? '1' : '0') + t.slice(1);
  assert.equal(isValidToken(bad), false);
  assert.equal(isValidToken('lowercase-is-invalid'), false);
});

test('tag URL gate accepts only https://hello.heyjambo.com/(t|q)/<token>', () => {
  const t = generatePublicToken();
  assert.equal(assertSafeTagUrl(buildTagUrl(t)), true);
  assert.equal(buildTagUrl(t), `https://hello.heyjambo.com/t/${t}`);
  assert.equal(buildTagUrl(t, 'qr'), `https://hello.heyjambo.com/q/${t}`);
  assert.equal(assertSafeTagUrl(buildTagUrl(t, 'qr')), true);
  assert.throws(() => buildTagUrl(t, 'sms'), /kind/);
  for (const bad of [
    `http://hello.heyjambo.com/t/${t}`, `https://evil.example/t/${t}`, `https://hello.heyjambo.com/t/${t}?email=a@b.com`, `https://hello.heyjambo.com/t/${t}#x`,
    `https://user:pw@hello.heyjambo.com/t/${t}`, `https://hello.heyjambo.com:8443/t/${t}`, 'https://hello.heyjambo.com/t/12345', 'https://hello.heyjambo.com/order/1001',
    `https://heyjambo.com/t/${t}`,   // the main website host is NOT the permanent tap host
    `https://hello.heyjambo.com/x/${t}`, `jambo://t/${t}`, 'not a url',
  ]) assert.throws(() => assertSafeTagUrl(bad), undefined, bad);
});

test('NDEF URI record has the correct bytes, round-trips, and fits NTAG213 (144 bytes)', () => {
  const t = 'ABCDEFGHJKMNPQRSTVWXYZ0123'.slice(0, 25);
  // build a valid token with right check char for deterministic test
  const token = generatePublicToken(() => Buffer.alloc(16, 7));
  const url = buildTagUrl(token);
  const ndef = buildNdefUri(url);
  assert.equal(ndef[0], 0xd1); assert.equal(ndef[1], 0x01); assert.equal(ndef[3], 0x55); assert.equal(ndef[4], 0x04);
  assert.equal(ndef[2], ndef.length - 4);
  assert.equal(parseNdefUri(ndef), url);
  const tlv = buildType2Tlv(ndef);
  assert.equal(tlv[0], 0x03); assert.equal(tlv[1], ndef.length); assert.equal(tlv.at(-1), 0xfe);
  assert.equal(fitsChip('NTAG213', tlv), true);
  assert.ok(tlv.length <= 64, `tlv ${tlv.length} bytes`);
  assert.throws(() => buildNdefUri(buildTagUrl(token, 'qr')), /QR/);   // QR paths are never written to chips
  assert.equal(t.length, 25);
});

test('device lifecycle forbids skipping QA and shipping unclaimed-state devices backwards', () => {
  let d = newDevice({ type: 'dot', chip: 'NTAG213', batchId: 'B1' });
  assert.throws(() => deviceTransition(d, 'in_stock'), /Illegal/);
  for (const s of ['programmed', 'qa_passed', 'in_stock', 'allocated', 'shipped']) d = deviceTransition(d, s);
  assert.equal(d.state, 'shipped');
  assert.throws(() => deviceTransition(d, 'in_stock'), /Illegal/);
  assert.deepEqual(DEVICE_STATES.scrapped, []);
  assert.equal(d.history.length, 5);
});

function shippedDevice(rng) {
  let d = newDevice({ type: 'card', chip: 'NTAG213', batchId: 'B1' });
  for (const s of ['programmed', 'qa_passed', 'in_stock', 'allocated', 'shipped']) d = deviceTransition(d, s);
  return issueClaim(d, rng);
}

test('claim: owner of the order can claim; stranger with no code cannot; code claims work; lockout after 5 failures', () => {
  const { device, code } = shippedDevice();
  const claimed = claimDevice(device, { customerId: 'cust1', orderOwnerId: 'cust1' });
  assert.equal(claimed.state, 'claimed'); assert.equal(claimed.ownerId, 'cust1'); assert.equal(claimed.claim, null);

  let d = device;
  for (let i = 0; i < 5; i++) { try { claimDevice(d, { customerId: 'x', code: 'WRONGCODE0000000', now: 1000 }); } catch (e) { d = e.updated; } }
  assert.equal(d.claim.attempts, 5);
  assert.throws(() => claimDevice(d, { customerId: 'x', code, now: 2000 }), /locked/);       // even the right code is blocked during lockout
  const afterLock = claimDevice(d, { customerId: 'y', code, now: 1000 + 16 * 60 * 1000 });
  assert.equal(afterLock.ownerId, 'y');
});

test('claim code is not derivable from the public token and never appears in NFC/QR material', () => {
  const { device, code } = shippedDevice();
  const url = buildTagUrl(device.token);
  assert.ok(!url.includes(code));
  assert.ok(!JSON.stringify(buildSupplierManifest([device])).includes(code));
  assert.ok(!JSON.stringify(buildSupplierManifest([device])).includes(device.claim.hash));
  let d = newDevice({ type: 'card', chip: 'NTAG213', batchId: 'B1' });
  assert.throws(() => claimDevice(d, { customerId: 'c', orderOwnerId: 'c' }), /not claimable/);  // warehouse stock cannot be claimed
});

test('returned device reset unlinks owner, invalidates the old claim code and bumps generation; token is retained', () => {
  const { device, code } = shippedDevice();
  let d = claimDevice(device, { customerId: 'cust1', orderOwnerId: 'cust1' });
  d = deviceTransition(d, 'returned');
  const { device: reset, newClaimCode } = resetReturnedDevice(d);
  assert.equal(reset.state, 'reset'); assert.equal(reset.ownerId, null); assert.equal(reset.generation, 2); assert.equal(reset.token, d.token);
  assert.notEqual(newClaimCode, code);
  assert.throws(() => resetReturnedDevice(device), /only returned/);
  let r2 = deviceTransition(reset, 'qa_passed'); r2 = deviceTransition(r2, 'in_stock'); r2 = deviceTransition(r2, 'allocated'); r2 = deviceTransition(r2, 'shipped');
  assert.throws(() => claimDevice(r2, { customerId: 'old', code }), /claim failed/);  // old code no longer works
  assert.equal(claimDevice(r2, { customerId: 'new', code: newClaimCode }).ownerId, 'new');
});

test('supplier manifest contains only public data; reconciliation flags missing, duplicate and unexpected', () => {
  const devs = Array.from({ length: 5 }, () => newDevice({ type: 'dot', chip: 'NTAG213', batchId: 'B1' }));
  const m = buildSupplierManifest(devs);
  assert.equal(m.rows.length, 5);
  assert.match(m.csv, /^line,chip,public_token,url,ndef_hex,lock_after_write\n/);
  assert.equal(m.sha256.length, 64);
  const ok = reconcileProvisioning(m.rows, devs.map((d, i) => ({ token: d.token, uid: `UID${i}` })));
  assert.equal(ok.ok, true);
  const bad = reconcileProvisioning(m.rows, [
    { token: devs[0].token, uid: 'U1' }, { token: devs[1].token, uid: 'U1' }, { token: devs[1].token, uid: 'U2' }, { token: 'ZZZ', uid: 'U3' },
  ]);
  const types = bad.issues.map((i) => i.type);
  assert.ok(types.includes('duplicate_uid')); assert.ok(types.includes('duplicate_token')); assert.ok(types.includes('unexpected_token'));
  assert.equal(types.filter((t) => t === 'missing').length, 3);
});

test('AES-CMAC matches the RFC 4493 published test vectors', () => {
  const key = hex('2b7e1516 28aed2a6 abf71588 09cf4f3c');
  const M = hex('6bc1bee2 2e409f96 e93d7e11 7393172a ae2d8a57 1e03ac9c 9eb76fac 45af8e51 30c81c46 a35ce411 e5fbc119 1a0a52ef f69f2445 df4f9b17 ad2b417b e66c3710');
  assert.equal(aesCmac(key, Buffer.alloc(0)).toString('hex'), 'bb1d6929e95937287fa37d129b756746');
  assert.equal(aesCmac(key, M.subarray(0, 16)).toString('hex'), '070a16b46b4d4144f79bdd9dd04a287c');
  assert.equal(aesCmac(key, M.subarray(0, 40)).toString('hex'), 'dfa66747de9ae63030ca32611497c827');
  assert.equal(aesCmac(key, M).toString('hex'), '51f0bebf7e3b9d92fc49741779363cfe');
});

test('replay guard rejects repeated or decreasing tap counters per device', () => {
  const g = new ReplayGuard();
  assert.equal(g.accept('T1', 1), true);
  assert.equal(g.accept('T1', 2), true);
  assert.equal(g.accept('T1', 2), false);
  assert.equal(g.accept('T1', 1), false);
  assert.equal(g.accept('T2', 1), true);
});
