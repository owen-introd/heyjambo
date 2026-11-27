// Tap / QR resolver: maps a public token to a safe destination. Never reveals owner, email, claim data or internal ids.
// Fail-soft by design: unknown or unavailable data degrades to a generic brand page, never to an error page.
import { isValidToken } from './nfc.js';

const BASE = 'https://heyjambo.com';

/** registry: Map(token -> device). profiles: Map(ownerId -> {slug, public}) */
export function resolveTap(token, registry, profiles) {
  if (!isValidToken(token)) return { status: 404, action: 'not_found', location: null };
  const d = registry.get(token);
  if (!d) return { status: 404, action: 'not_found', location: null };    // same response shape as invalid tokens
  switch (d.state) {
    case 'claimed':
    case 'active': {
      const p = profiles.get(d.ownerId);
      if (p && p.public) return { status: 302, action: 'profile', location: `${BASE}/u/${p.slug}` };
      return { status: 302, action: 'hello', location: `${BASE}/hello` };   // owner exists but profile private/unset
    }
    case 'shipped':
    case 'delivered':
      return { status: 302, action: 'claim_prompt', location: `${BASE}/claim/${token}` };   // page requires sign-in or claim code
    case 'lost':
      return { status: 302, action: 'lost_mode', location: `${BASE}/lost` };
    case 'suspended':
      return { status: 302, action: 'paused', location: `${BASE}/paused` };
    default:
      return { status: 302, action: 'hello', location: `${BASE}/hello` };   // factory/stock/returned/reset: generic welcome
  }
}
