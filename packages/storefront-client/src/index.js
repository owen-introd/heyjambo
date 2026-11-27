// Headless commerce client for the existing HeyJambo.com frontend (decision D-1).
// Shopify owns catalog, cart, checkout, payments, orders, inventory, discounts. The frontend only renders and hands off to Shopify-hosted checkout.
// STATUS: Code implemented, mock-tested. Query shapes follow the long-standing Storefront API cart and product objects; they MUST be validated against
// the pinned API version on a development store before use (see ADR-001). Pin and upgrade the version quarterly.
export const DEFAULT_API_VERSION = '2026-10';   // reported latest stable on 2026-11-27: verify at shopify.dev before pinning

const PRODUCT_FIELDS = `id handle title availableForSale
  variants(first: 25) { nodes { id sku title availableForSale currentlyNotInStock price { amount currencyCode } selectedOptions { name value } } }
  sellMode: metafield(namespace: "jambo", key: "sell_mode") { value }
  shipDate: metafield(namespace: "jambo", key: "ship_date") { value }`;
const CART_FIELDS = `id checkoutUrl totalQuantity
  cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } }
  discountCodes { code applicable }
  attributes { key value }
  lines(first: 50) { nodes { id quantity merchandise { ... on ProductVariant { id sku title } } attributes { key value } } }`;

export class StorefrontError extends Error {
  constructor(message, { status = null, errors = null, retryAfterMs = null } = {}) { super(message); this.name = 'StorefrontError'; Object.assign(this, { status, errors, retryAfterMs }); }
}

export function createStorefrontClient({ shopDomain, accessToken, apiVersion = DEFAULT_API_VERSION, checkoutHosts = [], fetchImpl = globalThis.fetch, maxRetries = 2, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (!/^[a-z0-9-]+\.myshopify\.com$/i.test(shopDomain) && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(shopDomain)) throw new Error('invalid shop domain');
  if (!accessToken) throw new Error('Storefront access token required (public token; never the Admin token)');
  const endpoint = `https://${shopDomain}/api/${apiVersion}/graphql.json`;
  const allowedCheckoutHosts = new Set([shopDomain.toLowerCase(), ...checkoutHosts.map((h) => h.toLowerCase())]);

  async function query(gql, variables = {}) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shopify-storefront-access-token': accessToken }, body: JSON.stringify({ query: gql, variables }) });
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const ra = Number(res.headers?.get?.('retry-after')); await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 250 * 2 ** attempt); continue;
      }
      if (!res.ok) throw new StorefrontError(`Storefront API HTTP ${res.status}`, { status: res.status, retryAfterMs: Number(res.headers?.get?.('retry-after')) * 1000 || null });
      const body = await res.json();
      if (body.errors?.length) throw new StorefrontError(`Storefront API error: ${body.errors[0].message}`, { errors: body.errors });
      return body.data;
    }
  }
  const userErrors = (node) => { if (node?.userErrors?.length) throw new StorefrontError(`Cart error: ${node.userErrors[0].message}`, { errors: node.userErrors }); return node; };

  return {
    endpoint,
    query,
    async getProduct(handle) {
      const d = await query(`query($handle: String!) { product(handle: $handle) { ${PRODUCT_FIELDS} } }`, { handle });
      return d.product;
    },
    async listProducts(first = 20) {
      const d = await query(`query($first: Int!) { products(first: $first) { nodes { ${PRODUCT_FIELDS} } } }`, { first });
      return d.products.nodes;
    },
    /** lines: [{ merchandiseId, quantity, attributes? }]. creator: optional creator code recorded as a cart attribute and discount code. */
    async createCart(lines, { discountCodes = [], attributes = [], note = null, creatorCode = null } = {}) {
      assertLines(lines);
      const attrs = [...attributes]; const codes = [...discountCodes];
      if (creatorCode) { attrs.push({ key: 'jambo_creator', value: String(creatorCode).toUpperCase() }); codes.push(String(creatorCode).toUpperCase()); }
      const d = await query(`mutation($input: CartInput!) { cartCreate(input: $input) { cart { ${CART_FIELDS} } userErrors { field message } } }`, { input: { lines, discountCodes: codes, attributes: attrs, note } });
      return userErrors(d.cartCreate).cart;
    },
    async addLines(cartId, lines) {
      assertLines(lines);
      const d = await query(`mutation($cartId: ID!, $lines: [CartLineInput!]!) { cartLinesAdd(cartId: $cartId, lines: $lines) { cart { ${CART_FIELDS} } userErrors { field message } } }`, { cartId, lines });
      return userErrors(d.cartLinesAdd).cart;
    },
    async updateLines(cartId, lines) {
      const d = await query(`mutation($cartId: ID!, $lines: [CartLineUpdateInput!]!) { cartLinesUpdate(cartId: $cartId, lines: $lines) { cart { ${CART_FIELDS} } userErrors { field message } } }`, { cartId, lines });
      return userErrors(d.cartLinesUpdate).cart;
    },
    async removeLines(cartId, lineIds) {
      const d = await query(`mutation($cartId: ID!, $lineIds: [ID!]!) { cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { cart { ${CART_FIELDS} } userErrors { field message } } }`, { cartId, lineIds });
      return userErrors(d.cartLinesRemove).cart;
    },
    async getCart(cartId) {
      const d = await query(`query($id: ID!) { cart(id: $id) { ${CART_FIELDS} } }`, { id: cartId });
      return d.cart;
    },
    /** Shopify-hosted checkout hand-off. Refuses any URL that is not https on an allowed host (no open redirects). */
    checkoutUrl(cart) {
      if (!cart?.checkoutUrl) throw new StorefrontError('cart has no checkoutUrl');
      let u; try { u = new URL(cart.checkoutUrl); } catch { throw new StorefrontError('invalid checkoutUrl'); }
      if (u.protocol !== 'https:' || !allowedCheckoutHosts.has(u.hostname.toLowerCase())) throw new StorefrontError(`checkout host not allowed: ${u.hostname}`);
      return u.toString();
    },
  };
}

function assertLines(lines) {
  if (!Array.isArray(lines) || !lines.length) throw new Error('at least one line is required');
  for (const l of lines) {
    if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(l.merchandiseId || '')) throw new Error('merchandiseId must be a ProductVariant GID');
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 99) throw new Error('quantity must be an integer from 1 to 99');
  }
}

/** UI helper: what the product page should show, from availability plus the jambo.sell_mode metafield maintained by JAMBO Core. */
export function buyButtonState(product) {
  const mode = product?.sellMode?.value || (product?.availableForSale ? 'in_stock' : 'out_of_stock');
  const shipDate = product?.shipDate?.value || null;
  if (mode === 'in_stock') return { label: 'Add to cart', enabled: true, note: 'Ships in 1-2 business days' };
  if (mode === 'preorder' && shipDate) return { label: 'Preorder', enabled: true, note: `Estimated ship date ${shipDate}` };
  if (mode === 'waitlist') return { label: 'Join the waitlist', enabled: true, note: 'No payment taken. A waitlist spot is not an order.' };
  return { label: 'Out of stock', enabled: false, note: '' };
}
