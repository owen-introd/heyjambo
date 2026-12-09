// POST /v1/waitlist  { email, sku, consent: true }   (BL-33)
// A waitlist signup is NOT an order, NOT a reservation and NOT a payment (decision D-6). It records consent so the founder can tell people
// when a product is available. Privacy and abuse rules:
//   * explicit consent is required and the consent text VERSION is stored with a timestamp;
//   * the same answer for new and repeat signups (no way to learn who is already on the list);
//   * bots that fill the hidden field get the same success answer and nothing is stored;
//   * CORS allows only the configured site origins; JSON only; 2 KB body cap; per-IP daily cap;
//   * the IP address is never stored: only a salted, daily-rotating hash, used for the cap and then expired.
// STATUS: Code implemented; locally unit-tested with a fake store. Not deployed. No confirmation email is sent (no email provider is chosen).
import { createHash } from 'node:crypto';

export const SKUS = Object.freeze(['JMB-CRD-SIG', 'JMB-DOT-SIG', 'JMB-BND-SIG', 'JMB-CRD-CUS']);
export const CONSENT_VERSION = 'waitlist-v1';   // bump when the consent wording shown next to the form changes
export const DAILY_CAP_PER_IP = 20;
const MAX_BODY = 2048;
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

const json = (status, obj, headers = {}) => ({ statusCode: status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }, body: JSON.stringify(obj) });

export function createHandler({ store, allowedOrigins, ipSalt = 'rotate-me', now = () => Date.now(), log = (o) => console.log(JSON.stringify(o)) }) {
  const origins = new Set(allowedOrigins);
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const ipHash = (ip) => createHash('sha256').update(`${ipSalt}|${day()}|${ip || 'unknown'}`).digest('hex').slice(0, 24);

  return async function handler(event) {
    const method = event.requestContext?.http?.method || 'POST';
    const h = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const origin = h.origin;
    const cors = origin && origins.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : { vary: 'Origin' };

    if ((event.rawPath || '') !== '/v1/waitlist') return json(404, { error: 'not_found' });
    if (method === 'OPTIONS') {
      if (!origin || !origins.has(origin)) return { statusCode: 403, headers: { vary: 'Origin' }, body: '' };
      return { statusCode: 204, headers: { ...cors, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' }, body: '' };
    }
    if (method !== 'POST') return json(405, { error: 'method_not_allowed' }, { allow: 'POST, OPTIONS' });
    if (origin && !origins.has(origin)) return json(403, { error: 'origin_not_allowed' });
    if (!/^application\/json(\s*;|$)/i.test(h['content-type'] || '')) return json(415, { error: 'json_only' }, cors);

    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64') : Buffer.from(event.body || '', 'utf8');
    if (raw.length > MAX_BODY) return json(413, { error: 'too_large' }, cors);
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return json(400, { error: 'invalid_json' }, cors); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'invalid_json' }, cors);

    const ok = () => json(200, { status: 'ok' }, cors);
    if (body.website) { log({ event: 'waitlist_honeypot' }); return ok(); }   // bots: same answer, nothing stored

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || email.length > 254 || !EMAIL_RE.test(email)) return json(422, { error: 'invalid_email' }, cors);
    if (!SKUS.includes(body.sku)) return json(422, { error: 'invalid_sku' }, cors);
    if (body.consent !== true) return json(422, { error: 'consent_required' }, cors);

    const hash = ipHash(event.requestContext?.http?.sourceIp);
    let count;
    try { count = await store.bumpIp(`${day()}#${hash}`); } catch (e) { log({ level: 'error', event: 'waitlist_store_error', op: 'bumpIp' }); return json(503, { error: 'unavailable' }, { ...cors, 'retry-after': '30' }); }
    if (count > DAILY_CAP_PER_IP) return json(429, { error: 'too_many_requests' }, { ...cors, 'retry-after': '3600' });

    try {
      const result = await store.putSignup({ email, sku: body.sku, consentVersion: CONSENT_VERSION, consentAt: new Date(now()).toISOString(), source: typeof body.source === 'string' ? body.source.slice(0, 40) : null });
      log({ event: 'waitlist_signup', sku: body.sku, result });   // the email address is never logged
    } catch (e) { log({ level: 'error', event: 'waitlist_store_error', op: 'putSignup' }); return json(503, { error: 'unavailable' }, { ...cors, 'retry-after': '30' }); }
    return ok();
  };
}
