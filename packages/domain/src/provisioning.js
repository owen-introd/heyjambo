// Batch provisioning (BL-13): generate device identities, the supplier manifest, claim codes and route items, then reconcile the
// supplier's read-back before any device is treated as programmed.
// Claim codes are SECRET: they go on the package insert only. The supplier manifest holds token, URL and NDEF bytes, nothing else.
// STATUS: Code implemented; locally unit-tested. No chip has been encoded. The encoding gate (decision D-2) stays closed until the
// domain, resolver, certificates, sample hardware and activation have been tested end to end.
import { randomBytes } from 'node:crypto';
import { newDevice, issueClaim, buildSupplierManifest, reconcileProvisioning, deviceTransition, buildTagUrl, buildNdefUri, buildType2Tlv, fitsChip, CHIPS, isValidToken } from './nfc.js';
import { routeItem } from './routes.js';

export const DEVICE_TYPES = Object.freeze(['card', 'dot', 'band']);   // product scope: no ring, key, charm or stand
const BATCH_RE = /^[A-Z0-9][A-Z0-9-]{2,30}$/;
export const MAX_BATCH = 10000;

export function provisionBatch({ type, chip, count, batchId, rng = randomBytes, now = Date.now(), existingTokens = new Set() }) {
  if (!DEVICE_TYPES.includes(type)) throw new Error(`type must be one of ${DEVICE_TYPES.join(', ')}`);
  if (!(chip in CHIPS)) throw new Error(`unknown chip ${chip}`);
  if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) throw new Error(`count must be an integer from 1 to ${MAX_BATCH}`);
  if (!BATCH_RE.test(String(batchId))) throw new Error('batchId must be 3-31 characters: A-Z, 0-9 and hyphen');

  const seen = new Set(existingTokens);
  const devices = []; const claimCodes = [];
  for (let i = 0; i < count; i++) {
    let device;
    for (let tries = 0; ; tries++) {
      device = newDevice({ type, chip, batchId }, rng);
      if (!seen.has(device.token)) break;
      if (tries >= 5) throw new Error('could not generate a unique token');
    }
    seen.add(device.token);
    const issued = issueClaim(device, rng);
    devices.push(issued.device);
    claimCodes.push({ token: device.token, code: issued.code });
  }
  const tlv = buildType2Tlv(buildNdefUri(buildTagUrl(devices[0].token)));
  if (!fitsChip(chip, tlv)) throw new Error(`NDEF record does not fit ${chip}`);

  const manifest = buildSupplierManifest(devices);
  const routes = devices.map((d) => routeItem(d, { now }));
  return { devices, claimCodes, manifest, routes, summary: { batchId, type, chip, count, tlvBytes: tlv.length, manifestSha256: manifest.sha256 } };
}

/** Parse a supplier read-back CSV: header `token,uid`. Rejects malformed rows instead of guessing. */
export function parseReadbackCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length || lines[0].trim().toLowerCase().replace(/\s/g, '') !== 'token,uid') throw new Error('read-back CSV must start with the header: token,uid');
  return lines.slice(1).map((l, i) => {
    const [token, uid, ...extra] = l.split(',').map((s) => s.trim());
    if (extra.length || !isValidToken((token || '').toUpperCase())) throw new Error(`read-back line ${i + 2}: invalid token`);
    if (!uid || !/^[0-9A-Fa-f]{14}$/.test(uid)) throw new Error(`read-back line ${i + 2}: uid must be 7 bytes in hex`);
    return { token: token.toUpperCase(), uid: uid.toUpperCase() };
  });
}

/** Mark devices programmed ONLY when the whole batch reconciles. Partial acceptance is an operator decision, not a default. */
export function applyReadback(devices, manifestRows, readback, { at = new Date().toISOString(), actor = 'supplier' } = {}) {
  const report = reconcileProvisioning(manifestRows, readback);
  if (!report.ok) return { ok: false, report, devices };
  const uidByToken = new Map(readback.map((r) => [r.token, r.uid]));
  const next = devices.map((d) => ({ ...deviceTransition(d, 'programmed', { at, actor }), uid: uidByToken.get(d.token) }));
  return { ok: true, report, devices: next };
}
