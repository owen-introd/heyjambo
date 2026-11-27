// NFC / device identity primitives for JAMBO Card, Dot and Band.
// STATUS: Code implemented; locally unit-tested. NOT verified against physical tags, NXP test vectors (SDM key derivation) or any reader.
import { randomBytes, createHash, createCipheriv, timingSafeEqual } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32 (no I, L, O, U)

export function base32(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function checkChar(s) {
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum = (sum + (i + 1) * ALPHABET.indexOf(s[i])) % 32;
  return ALPHABET[sum];
}

export const TOKEN_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/; // 25 random chars (125 bits) + 1 check char

/** Public device token: random, unguessable, carries NO personal data, NOT a secret (it is printed in the QR and NFC record). */
export function generatePublicToken(rng = randomBytes) {
  const body = base32(rng(16)).slice(0, 25); // 128 random bits -> 26 chars; keep 25 (125 bits)
  return body + checkChar(body);
}

export function isValidToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token) && checkChar(token.slice(0, 25)) === token[25];
}

// Approved permanent URL architecture (founder decision D-2, 2026-11-27):
//   NFC  https://hello.heyjambo.com/t/{token}     QR  https://hello.heyjambo.com/q/{token}
//   activation https://hello.heyjambo.com/activate   profiles https://hello.heyjambo.com/u/{username}
export const PUBLIC_HOST = 'hello.heyjambo.com';
export const PUBLIC_HOSTS = Object.freeze([PUBLIC_HOST]);
export const TAG_PATH = Object.freeze({ nfc: 't', qr: 'q' });

export function buildTagUrl(token, kind = 'nfc', host = PUBLIC_HOST) {
  if (!isValidToken(token)) throw new Error('invalid token');
  if (!PUBLIC_HOSTS.includes(host)) throw new Error('host not allowed');
  if (!TAG_PATH[kind]) throw new Error('kind must be nfc or qr');
  return `https://${host}/${TAG_PATH[kind]}/${token}`;
}

/** Hard gate: the only thing allowed in a public NFC/QR record is https://hello.heyjambo.com/(t|q)/<valid token>. */
export function assertSafeTagUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('not a URL'); }
  if (u.protocol !== 'https:') throw new Error('must be https (custom schemes are not read by iPhone background tag reading)');
  if (!PUBLIC_HOSTS.includes(u.hostname)) throw new Error('host not allowed');
  if (u.search || u.hash || u.username || u.password || u.port) throw new Error('no query, fragment, credentials or port allowed');
  const m = /^\/(t|q)\/([^/]+)$/.exec(u.pathname);
  if (!m || !isValidToken(m[2])) throw new Error('path must be /t/<valid public token> or /q/<valid public token>');
  return true;
}

/** NDEF short record, well-known URI type, https:// abbreviated with prefix code 0x04. */
export function buildNdefUri(url) {
  assertSafeTagUrl(url);
  if (!new URL(url).pathname.startsWith('/t/')) throw new Error('NFC records use the /t/ path; /q/ is reserved for printed QR codes');
  const rest = Buffer.from(url.slice('https://'.length), 'utf8');
  const payload = Buffer.concat([Buffer.from([0x04]), rest]);
  return Buffer.concat([Buffer.from([0xd1, 0x01, payload.length, 0x55]), payload]);
}

/** Type 2 tag memory image: TLV(NDEF) + terminator. Caller checks capacity against the chip. */
export function buildType2Tlv(ndef) {
  if (ndef.length > 254) throw new Error('NDEF too long for 1-byte TLV length');
  return Buffer.concat([Buffer.from([0x03, ndef.length]), ndef, Buffer.from([0xfe])]);
}

export const CHIPS = Object.freeze({
  NTAG213: { userBytes: 144, type: 'T2', ccByte: 0x12 },
  NTAG215: { userBytes: 504, type: 'T2', ccByte: 0x3e },
  NTAG216: { userBytes: 888, type: 'T2', ccByte: 0x6d },
  // NTAG 424 DNA is NFC Forum Type 4 with AES secure messaging; NDEF file size must be taken from the NXP datasheet (sources conflicted: 384 vs 416 bytes incl. 128 B secure file).
});

export function fitsChip(chip, tlv) {
  const c = CHIPS[chip];
  if (!c) throw new Error(`unknown chip ${chip}`);
  return tlv.length <= c.userBytes;
}

export function parseNdefUri(ndef) {
  if (ndef[0] !== 0xd1 || ndef[3] !== 0x55) throw new Error('not a short well-known URI record');
  const len = ndef[2];
  const code = ndef[4];
  const prefixes = { 0x03: 'http://', 0x04: 'https://' };
  if (!prefixes[code]) throw new Error('unsupported prefix code');
  return prefixes[code] + ndef.subarray(5, 4 + len).toString('utf8');
}

// ---- device lifecycle -------------------------------------------------------------------------------------------
export const DEVICE_STATES = Object.freeze({
  registered: ['programmed', 'scrapped'],
  programmed: ['qa_passed', 'quarantined', 'scrapped'],
  qa_passed: ['in_stock', 'quarantined', 'scrapped'],
  in_stock: ['allocated', 'quarantined', 'scrapped'],
  allocated: ['shipped', 'in_stock', 'quarantined'],
  shipped: ['delivered', 'claimed', 'returned', 'lost'],
  delivered: ['claimed', 'returned', 'lost'],
  claimed: ['active', 'returned', 'lost', 'suspended', 'revoked'],
  active: ['suspended', 'lost', 'returned', 'revoked'],
  suspended: ['active', 'returned', 'scrapped', 'revoked'],
  lost: ['active', 'scrapped', 'revoked'],
  returned: ['reset', 'scrapped', 'quarantined'],
  reset: ['qa_passed', 'scrapped'],
  quarantined: ['qa_passed', 'scrapped', 'programmed'],
  revoked: ['scrapped', 'quarantined'],
  scrapped: [],
});

export function deviceTransition(device, to, ctx = {}) {
  if (!(DEVICE_STATES[device.state] || []).includes(to)) throw new Error(`Illegal device transition ${device.state} -> ${to}`);
  return { ...device, state: to, history: [...device.history, { from: device.state, to, at: ctx.at || new Date().toISOString(), actor: ctx.actor || 'system' }] };
}

export function newDevice({ type, chip, batchId }, rng = randomBytes) {
  const token = generatePublicToken(rng);
  return { token, type, chip, batchId, state: 'registered', ownerId: null, profileId: null, generation: 1, claim: null, transfer: null, replacedBy: null, history: [] };
}

// ---- claim secrets (never in the NFC record) --------------------------------------------------------------------
export function generateClaimCode(rng = randomBytes) {
  const code = base32(rng(10)).slice(0, 16); // 80 bits; printed on a package insert or shown in the order-confirmation page
  return code;
}

export function hashClaim(code, salt) {
  return createHash('sha256').update(salt).update(code).digest('hex');
}

export function issueClaim(device, rng = randomBytes) {
  const code = generateClaimCode(rng);
  const salt = rng(16).toString('hex');
  return { device: { ...device, claim: { salt, hash: hashClaim(code, salt), attempts: 0, lockedUntil: 0 } }, code };
}

/** Claim rules: device must have shipped; owner must prove order ownership OR present the claim code; attempts are rate limited. */
export function claimDevice(device, { customerId, orderOwnerId = null, code = null, now = Date.now() }) {
  if (!['shipped', 'delivered'].includes(device.state)) throw new Error('device not claimable in state ' + device.state);
  if (device.claim && device.claim.lockedUntil > now) throw new Error('claim temporarily locked');
  let ok = false;
  if (orderOwnerId && customerId && orderOwnerId === customerId) ok = true;
  if (!ok && code && device.claim) {
    const h = Buffer.from(hashClaim(code, device.claim.salt));
    ok = h.length === Buffer.from(device.claim.hash).length && timingSafeEqual(h, Buffer.from(device.claim.hash));
  }
  if (!ok) {
    const attempts = (device.claim ? device.claim.attempts : 0) + 1;
    const claim = { ...(device.claim || {}), attempts, lockedUntil: attempts >= 5 ? now + 15 * 60 * 1000 : 0 };
    const err = new Error('claim failed');
    err.updated = { ...device, claim };
    throw err;
  }
  const claimed = deviceTransition({ ...device, ownerId: customerId, claim: null }, 'claimed');
  return claimed;
}

// ---- ownership transfer, revocation and replacement (D-2) ---------------------------------------------------------
/** Associate a device with a profile. Only the verified owner may bind, and only while the device is claimed or active. */
export function bindProfile(device, { ownerId, profileId }) {
  if (!['claimed', 'active'].includes(device.state)) throw new Error('device not bindable in state ' + device.state);
  if (!ownerId || device.ownerId !== ownerId) throw new Error('only the verified owner can bind a profile');
  const moved = { ...device, profileId };
  return device.state === 'claimed' ? deviceTransition(moved, 'active') : moved;
}

/** Owner starts a transfer: a single-use, expiring transfer code is issued (stored as a salted hash). */
export function initiateTransfer(device, { ownerId, now = Date.now(), ttlMs = 72 * 3600 * 1000 }, rng = randomBytes) {
  if (!['claimed', 'active'].includes(device.state)) throw new Error('device not transferable in state ' + device.state);
  if (!ownerId || device.ownerId !== ownerId) throw new Error('only the verified owner can transfer');
  const code = generateClaimCode(rng);
  const salt = rng(16).toString('hex');
  return { device: { ...device, transfer: { salt, hash: hashClaim(code, salt), attempts: 0, lockedUntil: 0, expiresAt: now + ttlMs } }, code };
}

/** New owner accepts. Code is single-use, expires, and is rate limited. Old owner and old profile binding are removed. */
export function acceptTransfer(device, { newOwnerId, code, now = Date.now() }) {
  const t = device.transfer;
  if (!t) throw new Error('no transfer pending');
  if (t.lockedUntil > now) throw new Error('transfer temporarily locked');
  if (t.expiresAt < now) throw new Error('transfer expired');
  if (!newOwnerId || newOwnerId === device.ownerId) throw new Error('new owner must differ from current owner');
  const h = Buffer.from(hashClaim(String(code || ''), t.salt));
  const ok = h.length === Buffer.from(t.hash).length && timingSafeEqual(h, Buffer.from(t.hash));
  if (!ok) {
    const attempts = t.attempts + 1;
    const err = new Error('transfer failed');
    err.updated = { ...device, transfer: { ...t, attempts, lockedUntil: attempts >= 5 ? now + 15 * 60 * 1000 : 0 } };
    throw err;
  }
  return { ...device, ownerId: newOwnerId, profileId: null, transfer: null, generation: device.generation + 1,
    history: [...device.history, { from: device.state, to: device.state, at: new Date(now).toISOString(), actor: 'transfer', note: 'ownership transferred' }] };
}

/** Revoke: the device stops resolving to any profile. Used for theft, fraud, or recalled hardware. Reversible only by ops via reset. */
export function revokeDevice(device, { reason, actor = 'ops' }) {
  if (!reason) throw new Error('revocation requires a reason');
  const next = deviceTransition(device, 'revoked', { actor });
  return { ...next, profileId: null, claim: null, transfer: null, revokeReason: reason };
}

/** Replacement: owner proves ownership of the OLD device; the NEW (unclaimed, shipped or delivered) device inherits ownership and profile; the old device is revoked. */
export function replaceDevice(oldDevice, newDevice, { ownerId, reason = 'replacement' }) {
  if (!oldDevice.ownerId || oldDevice.ownerId !== ownerId) throw new Error('only the verified owner can replace a device');
  if (!['shipped', 'delivered'].includes(newDevice.state)) throw new Error('replacement device must be shipped or delivered and unclaimed');
  if (newDevice.ownerId) throw new Error('replacement device is already owned');
  const profileId = oldDevice.profileId;
  const revoked = revokeDevice(oldDevice, { reason, actor: 'replacement' });
  let fresh = deviceTransition({ ...newDevice, ownerId, claim: null }, 'claimed');
  if (profileId) fresh = deviceTransition({ ...fresh, profileId }, 'active');
  return { old: { ...revoked, replacedBy: newDevice.token }, replacement: fresh };
}

/** Returned-device reset: unlink owner, invalidate old claim, bump generation, require fresh QA. Token stays (it is printed on the product). */
export function resetReturnedDevice(device, rng = randomBytes) {
  if (device.state !== 'returned') throw new Error('only returned devices can be reset');
  const base = deviceTransition(device, 'reset');
  const { device: withClaim, code } = issueClaim({ ...base, ownerId: null, profileId: null, transfer: null, generation: device.generation + 1 }, rng);
  return { device: withClaim, newClaimCode: code };
}

// ---- provisioning manifest -------------------------------------------------------------------------------------
/** Supplier-facing manifest: token + URL + NDEF hex only. Claim codes and hashes never leave the platform. */
export function buildSupplierManifest(devices) {
  const rows = devices.map((d, i) => {
    const url = buildTagUrl(d.token);
    return { line: i + 1, chip: d.chip, public_token: d.token, url, ndef_hex: buildNdefUri(url).toString('hex'), lock_after_write: true };
  });
  const csv = ['line,chip,public_token,url,ndef_hex,lock_after_write', ...rows.map((r) => [r.line, r.chip, r.public_token, r.url, r.ndef_hex, r.lock_after_write].join(','))].join('\n') + '\n';
  return { rows, csv, sha256: createHash('sha256').update(csv).digest('hex') };
}

/** Compare supplier read-back (token,uid) against the manifest. Flags missing, duplicate UIDs, unexpected tokens. */
export function reconcileProvisioning(manifestRows, readback) {
  const expected = new Set(manifestRows.map((r) => r.public_token));
  const seenTok = new Set(); const seenUid = new Set();
  const issues = [];
  for (const r of readback) {
    if (!expected.has(r.token)) issues.push({ type: 'unexpected_token', token: r.token });
    if (seenTok.has(r.token)) issues.push({ type: 'duplicate_token', token: r.token });
    if (r.uid && seenUid.has(r.uid)) issues.push({ type: 'duplicate_uid', uid: r.uid });
    seenTok.add(r.token); if (r.uid) seenUid.add(r.uid);
  }
  for (const t of expected) if (!seenTok.has(t)) issues.push({ type: 'missing', token: t });
  return { ok: issues.length === 0, issues };
}

// ---- NTAG 424 DNA support primitives ---------------------------------------------------------------------------
// AES-CMAC per RFC 4493 (verified with the RFC's published vectors in tests). The NXP session-key derivation (AN12196) is NOT implemented.
function xor(a, b) { return Buffer.from(a.map((x, i) => x ^ b[i])); }
function shiftLeft(buf) {
  const out = Buffer.alloc(16); let carry = 0;
  for (let i = 15; i >= 0; i--) { out[i] = ((buf[i] << 1) & 0xff) | carry; carry = (buf[i] & 0x80) ? 1 : 0; }
  return out;
}
function aesEcb(key, block) { const c = createCipheriv('aes-128-ecb', key, null); c.setAutoPadding(false); return Buffer.concat([c.update(block), c.final()]); }

export function aesCmac(key, msg) {
  const Rb = 0x87;
  const L = aesEcb(key, Buffer.alloc(16));
  const K1 = shiftLeft(L); if (L[0] & 0x80) K1[15] ^= Rb;
  const K2 = shiftLeft(K1); if (K1[0] & 0x80) K2[15] ^= Rb;
  const n = Math.max(1, Math.ceil(msg.length / 16));
  const complete = msg.length > 0 && msg.length % 16 === 0;
  let last;
  if (complete) last = xor(msg.subarray((n - 1) * 16, n * 16), K1);
  else {
    const rem = msg.subarray((n - 1) * 16);
    const padded = Buffer.concat([rem, Buffer.from([0x80]), Buffer.alloc(16 - rem.length - 1)]);
    last = xor(padded, K2);
  }
  let X = Buffer.alloc(16);
  for (let i = 0; i < n - 1; i++) X = aesEcb(key, xor(X, msg.subarray(i * 16, (i + 1) * 16)));
  return aesEcb(key, xor(X, last));
}

/** Anti-replay: each tap's read counter must strictly increase per device. Prevents a copied tap URL from being re-accepted. */
export class ReplayGuard {
  constructor() { this.last = new Map(); }
  accept(token, counter) {
    const prev = this.last.get(token);
    if (prev !== undefined && counter <= prev) return false;
    this.last.set(token, counter);
    return true;
  }
}
