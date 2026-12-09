// Route loader (BL-03): copies device routes from the platform data model into the resolver's DynamoDB route table.
// The resolver is deliberately independent of Core and Shopify, so the route table holds only what a tap needs:
//   TOKEN#<token>   { state, profileSlug, profilePublic, generation, updatedAt }
//   PROFILE#<slug>  { displayName, headline, links[], photoUrl, public }
// Privacy rule: owner ids, emails, claim data and order data NEVER enter the route table. Tests assert the exact key allowlist.
// STATUS: Code implemented; locally unit-tested with a fake DynamoDB batch writer. Not run against AWS.
import { isValidToken, DEVICE_STATES } from './nfc.js';

export const ROUTE_KEYS = Object.freeze(['pk', 'state', 'profileSlug', 'profilePublic', 'generation', 'updatedAt']);
export const PROFILE_KEYS = Object.freeze(['pk', 'displayName', 'headline', 'links', 'photoUrl', 'public']);
// A route in one of these states is never moved back by the loader; reviving a device is a deliberate operator action.
const TERMINAL = new Set(['revoked', 'scrapped']);
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;

export function routeItem(device, { profile = null, now = Date.now() } = {}) {
  if (!device || !isValidToken(device.token)) throw new Error('route needs a device with a valid public token');
  if (!(device.state in DEVICE_STATES)) throw new Error(`unknown device state ${device.state}`);
  let profileSlug = null;
  let profilePublic = false;
  if (profile) {
    if (!SLUG_RE.test(String(profile.slug))) throw new Error('invalid profile slug');
    profileSlug = profile.slug;
    profilePublic = profile.public === true;
  }
  return { pk: `TOKEN#${device.token}`, state: device.state, profileSlug, profilePublic, generation: device.generation ?? 1, updatedAt: new Date(now).toISOString() };
}

export function profileItem(profile) {
  if (!SLUG_RE.test(String(profile?.slug))) throw new Error('invalid profile slug');
  const links = (profile.links || []).filter((l) => /^https?:\/\//i.test(String(l.url))).slice(0, 12).map((l) => ({ label: String(l.label).slice(0, 60), url: String(l.url) }));
  return {
    pk: `PROFILE#${profile.slug}`,
    displayName: String(profile.displayName || '').slice(0, 80),
    headline: String(profile.headline || '').slice(0, 160),
    links,
    photoUrl: profile.photoUrl && /^https:\/\//i.test(profile.photoUrl) ? profile.photoUrl : null,
    public: profile.public === true,
  };
}

const same = (a, b, keys) => keys.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));

/**
 * Compare desired items with what is already in the table and decide what the loader may do.
 * existing: Map(pk -> item). Returns { create, update, unchanged, blocked } (blocked = would revive a terminal route).
 * updatedAt and generation-only churn never causes a write.
 */
export function planRouteLoad(existing, desired) {
  const plan = { create: [], update: [], unchanged: [], blocked: [] };
  for (const item of desired) {
    const keys = item.pk.startsWith('TOKEN#') ? ['state', 'profileSlug', 'profilePublic'] : PROFILE_KEYS.filter((k) => k !== 'pk');
    const cur = existing.get(item.pk);
    if (!cur) { plan.create.push(item); continue; }
    if (item.pk.startsWith('TOKEN#') && TERMINAL.has(cur.state) && cur.state !== item.state) { plan.blocked.push({ pk: item.pk, from: cur.state, to: item.state }); continue; }
    if (same(cur, item, keys)) plan.unchanged.push(item); else plan.update.push(item);
  }
  return plan;
}

export const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

/**
 * Write items with DynamoDB BatchWriteItem semantics (25 per call, retry UnprocessedItems with backoff).
 * batchWrite(requestItems) -> { UnprocessedItems } ; injected so tests never need the AWS SDK.
 */
export async function applyRouteLoad({ batchWrite, tableName, items, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxRetries = 6 }) {
  let written = 0;
  for (const group of chunk(items, 25)) {
    let pending = { [tableName]: group.map((Item) => ({ PutRequest: { Item } })) };
    for (let attempt = 0; ; attempt++) {
      const out = await batchWrite(pending);
      const left = out?.UnprocessedItems?.[tableName] || [];
      written += (pending[tableName].length - left.length);
      if (!left.length) break;
      if (attempt >= maxRetries) throw new Error(`gave up with ${left.length} unprocessed items after ${maxRetries} retries; nothing further was written`);
      pending = { [tableName]: left };
      await sleep(Math.min(100 * 2 ** attempt, 5000));
    }
  }
  return { written };
}
