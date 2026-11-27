// Storefront configuration. Everything here is PUBLIC (it ships to the browser). Never put an Admin token or any secret in this file or in env vars read by it.
// The default mode is PREVIEW: noindex, no real checkout. "live" refuses to build until every gate below is satisfied.
const env = process.env;
export const config = Object.freeze({
  mode: env.SITE_MODE === 'live' ? 'live' : 'preview',
  origin: 'https://heyjambo.com',
  siteName: 'JAMBO',
  company: 'HeyJambo Inc.',
  tagline: 'Your world starts with hello.',
  currency: 'USD',
  showPrices: true,                    // prices are indicative until the founder approves them (FA-013)
  publishShippingCommitments: false,   // true only after the founder approves dispatch times (FA-018)
  freeShippingThresholdCents: null,    // null hides the progress bar; set only after the founder approves a threshold
  supportEmail: '',                    // set when an official support address is confirmed; the footer omits it until then
  policiesPublished: false,            // true only after counsel-reviewed policy pages exist (FA-018)
  maxQtyPerLine: 10,                   // anti-abuse cap; Shopify inventory remains the final authority
  shopDomain: env.SHOPIFY_SHOP_DOMAIN || '',
  storefrontToken: env.SHOPIFY_STOREFRONT_TOKEN || '',   // PUBLIC Storefront token only
});
