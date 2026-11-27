// Permanent resolver for https://hello.heyjambo.com  (founder decision D-2).
//   GET /t/{token}   NFC tap          GET /q/{token}   QR scan
//   GET /activate    device activation entry (redirects to the customer application, token is public)
//   GET /u/{username} public profile  GET /hello /lost /paused /revoked  static pages     GET /healthz  synthetic check
// Independent of Shopify and of the JAMBO Core database: reads only its own DynamoDB route table. Fails soft.
import { createHash } from 'node:crypto';
import { resolveTap, BASE, APP_BASE } from '../../../packages/domain/src/resolver.js';
import { isValidToken } from '../../../packages/domain/src/nfc.js';
import { PAGES, renderProfileHtml, SECURITY_HEADERS } from '../../../packages/domain/src/pages.js';

const html = (status, body, extra = {}) => ({ statusCode: status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra }, body });
const redirect = (location) => ({ statusCode: 302, headers: { location, 'cache-control': 'no-store', ...SECURITY_HEADERS }, body: '' });

export function uaClass(ua = '') {
  const u = String(ua).toLowerCase();
  if (!u) return 'unknown';
  if (/bot|crawl|spider|preview|facebookexternalhit|slackbot/.test(u)) return 'bot';
  if (/iphone|ipad|ios/.test(u)) return 'ios';
  if (/android/.test(u)) return 'android';
  return 'other';
}

export function createHandler({ store, log = (o) => console.log(JSON.stringify(o)), now = () => Date.now(), ipSalt = 'rotate-me' }) {
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const ipHash = (ip) => (ip ? createHash('sha256').update(`${ipSalt}|${day()}|${ip}`).digest('hex').slice(0, 16) : null);

  return async function handler(event) {
    const method = event.requestContext?.http?.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') return { statusCode: 405, headers: { allow: 'GET, HEAD', ...SECURITY_HEADERS }, body: '' };
    const path = (event.rawPath || '/').replace(/\/+$/, '') || '/';
    const headers = event.headers || {};
    const m = /^\/(t|q)\/([^/]+)$/.exec(path);

    if (path === '/healthz') return { statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{"ok":true,"service":"resolver"}' };

    if (m) {
      const kind = m[1] === 't' ? 'nfc' : 'qr';
      const token = decodeURIComponent(m[2]).toUpperCase();
      let result = { status: 404, action: 'not_found', location: null };
      let degraded = false;
      if (isValidToken(token)) {
        try {
          const route = await store.getRoute(token);
          if (route) {
            const device = { state: route.state, ownerId: 'x', profileId: route.profileSlug ? 'p' : null };
            result = resolveTap(token, new Map([[token, device]]), new Map([['x', { slug: route.profileSlug, public: !!route.profilePublic }]]));
          }
        } catch (err) {
          degraded = true;                                         // fail soft: never an error page for a tap
          result = { status: 302, action: 'hello', location: `${BASE}/hello` };
          log({ level: 'error', event: 'store_error', message: String(err && err.message || err) });
        }
      }
      log({ event: 'tap', kind, token: isValidToken(token) ? token : null, action: result.action, status: result.status, degraded,
        ipHash: ipHash(event.requestContext?.http?.sourceIp), uaClass: uaClass(headers['user-agent']), country: headers['cloudfront-viewer-country'] || null });
      return result.location ? redirect(result.location) : html(404, PAGES.notFound());
    }

    if (path === '/activate') {
      const t = String(event.queryStringParameters?.t || '').toUpperCase();
      return redirect(isValidToken(t) ? `${APP_BASE}/activate?t=${t}` : `${APP_BASE}/activate`);
    }

    const u = /^\/u\/([a-z0-9][a-z0-9_-]{1,38}[a-z0-9])$/i.exec(path);
    if (u) {
      try {
        const profile = await store.getProfile(u[1].toLowerCase());
        if (!profile || !profile.public) return html(404, PAGES.notFound());
        return html(200, renderProfileHtml(profile), { 'cache-control': 'public, max-age=60' });
      } catch (err) {
        log({ level: 'error', event: 'profile_store_error', message: String(err && err.message || err) });
        return html(503, PAGES.hello(), { 'retry-after': '30' });
      }
    }

    const page = { '/hello': 'hello', '/lost': 'lost', '/paused': 'paused', '/revoked': 'revoked' }[path];
    if (page) return html(200, PAGES[page](), { 'cache-control': 'public, max-age=300' });
    return html(404, PAGES.notFound());
  };
}
