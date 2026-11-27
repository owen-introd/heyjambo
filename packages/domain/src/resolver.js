// Tap / QR resolver decision logic. Pure and dependency-free so the AWS Lambda and the unit tests share it.
// Never reveals owner, email, claim data or internal ids. Fail-soft: unknown or unavailable data degrades to a generic page.
import { isValidToken, PUBLIC_HOST } from './nfc.js';

export const BASE = `https://${PUBLIC_HOST}`;
export const APP_BASE = 'https://app.heyjambo.com';

/**
 * registry: Map(token -> device)  (both the chip token and a QR alias token map to the same device)
 * profiles: Map(ownerId -> { slug, public })
 * Returns { status, action, location } where location is an absolute URL or null.
 */
export function resolveTap(token, registry, profiles) {
  if (!isValidToken(token)) return { status: 404, action: 'not_found', location: null };
  const d = registry.get(token);
  if (!d) return { status: 404, action: 'not_found', location: null };    // same response shape as invalid tokens
  switch (d.state) {
    case 'claimed':
    case 'active': {
      const p = profiles.get(d.ownerId);
      if (p && p.public && d.profileId !== null) return { status: 302, action: 'profile', location: `${BASE}/u/${p.slug}` };
      return { status: 302, action: 'hello', location: `${BASE}/hello` };   // owner exists but profile private or not yet bound
    }
    case 'shipped':
    case 'delivered':
      // Activation page requires sign-in plus order ownership or a claim code. The public token in the query is not a secret.
      return { status: 302, action: 'activate', location: `${BASE}/activate?t=${token}` };
    case 'lost':
      return { status: 302, action: 'lost_mode', location: `${BASE}/lost` };
    case 'suspended':
      return { status: 302, action: 'paused', location: `${BASE}/paused` };
    case 'revoked':
      return { status: 302, action: 'revoked', location: `${BASE}/revoked` };
    default:
      return { status: 302, action: 'hello', location: `${BASE}/hello` };   // factory/stock/returned/reset: generic welcome
  }
}
