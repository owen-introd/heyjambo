// Hands the cart to Shopify-hosted checkout. Card data never touches this site. In preview mode it refuses, by design.
import { createStorefrontClient } from '../../../../packages/storefront-client/src/index.js';

export async function startCheckout({ mode, summary, variantMap, shopDomain, storefrontToken, clientFactory = createStorefrontClient }) {
  if (mode !== 'live') return { ok: false, reason: 'preview' };
  if (!summary.lines.length) return { ok: false, reason: 'empty' };
  const lines = [];
  for (const l of summary.lines) {
    const merchandiseId = variantMap[l.sku];
    if (!merchandiseId) return { ok: false, reason: 'unmapped', sku: l.sku };        // never guess a variant
    lines.push({ merchandiseId, quantity: l.qty });
  }
  const client = clientFactory({ shopDomain, accessToken: storefrontToken });
  const cart = await client.createCart(lines);
  return { ok: true, url: client.checkoutUrl(cart) };                                // throws if the host is not the shop's own
}
