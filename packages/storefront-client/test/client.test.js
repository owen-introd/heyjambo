import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorefrontClient, buyButtonState, StorefrontError, DEFAULT_API_VERSION } from '../src/index.js';

const VARIANT = 'gid://shopify/ProductVariant/123456789';
function mock(responses) {
  const calls = []; let i = 0;
  const fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); const r = responses[Math.min(i++, responses.length - 1)]; return { ok: r.status < 400, status: r.status, headers: { get: (k) => (r.headers || {})[k.toLowerCase()] ?? null }, json: async () => r.json }; };
  return { fetchImpl, calls };
}
const client = (m, extra = {}) => createStorefrontClient({ shopDomain: 'heyjambo.myshopify.com', accessToken: 'public-token', fetchImpl: m.fetchImpl, sleep: async () => {}, ...extra });

test('requests go to the versioned Storefront endpoint with the public token header', async () => {
  const m = mock([{ status: 200, json: { data: { product: { id: 'p', handle: 'jmb-crd-sig', title: 'Card', availableForSale: true } } } }]);
  const p = await client(m).getProduct('jmb-crd-sig');
  assert.equal(p.handle, 'jmb-crd-sig');
  assert.equal(m.calls[0].url, `https://heyjambo.myshopify.com/api/${DEFAULT_API_VERSION}/graphql.json`);
  assert.equal(m.calls[0].init.headers['x-shopify-storefront-access-token'], 'public-token');
  assert.deepEqual(m.calls[0].body.variables, { handle: 'jmb-crd-sig' });
});

test('cart creation validates lines, records the creator code as attribute and discount, and returns the cart', async () => {
  const m = mock([{ status: 200, json: { data: { cartCreate: { cart: { id: 'gid://shopify/Cart/c1', checkoutUrl: 'https://heyjambo.myshopify.com/cart/c/c1' }, userErrors: [] } } } }]);
  const cart = await client(m).createCart([{ merchandiseId: VARIANT, quantity: 2 }], { creatorCode: 'amara10' });
  assert.equal(cart.id, 'gid://shopify/Cart/c1');
  const input = m.calls[0].body.variables.input;
  assert.deepEqual(input.discountCodes, ['AMARA10']); assert.deepEqual(input.attributes, [{ key: 'jambo_creator', value: 'AMARA10' }]);
  await assert.rejects(() => client(m).createCart([{ merchandiseId: 'bad', quantity: 1 }]), /GID/);
  await assert.rejects(() => client(m).createCart([{ merchandiseId: VARIANT, quantity: 0 }]), /quantity/);
  await assert.rejects(() => client(m).createCart([]), /at least one/);
});

test('userErrors and GraphQL errors surface as StorefrontError; 429 and 5xx retry with Retry-After then succeed', async () => {
  const bad = mock([{ status: 200, json: { data: { cartLinesAdd: { cart: null, userErrors: [{ field: ['lines'], message: 'Out of stock' }] } } } }]);
  await assert.rejects(() => client(bad).addLines('gid://shopify/Cart/c1', [{ merchandiseId: VARIANT, quantity: 1 }]), (e) => e instanceof StorefrontError && /Out of stock/.test(e.message));
  const gq = mock([{ status: 200, json: { errors: [{ message: 'Throttled' }] } }]);
  await assert.rejects(() => client(gq).getCart('x'), /Throttled/);
  const retry = mock([{ status: 429, headers: { 'retry-after': '1' }, json: {} }, { status: 503, json: {} }, { status: 200, json: { data: { cart: { id: 'c' } } } }]);
  assert.equal((await client(retry).getCart('c')).id, 'c'); assert.equal(retry.calls.length, 3);
  const dead = mock([{ status: 500, json: {} }]);
  await assert.rejects(() => client(dead).getCart('c'), (e) => e.status === 500);
});

test('checkout hand-off allows only https on the shop domain or approved checkout hosts', () => {
  const c = client(mock([]), { checkoutHosts: ['checkout.heyjambo.com'] });
  assert.match(c.checkoutUrl({ checkoutUrl: 'https://heyjambo.myshopify.com/cart/c/c1' }), /^https:\/\/heyjambo\.myshopify\.com/);
  assert.match(c.checkoutUrl({ checkoutUrl: 'https://checkout.heyjambo.com/cart/c/c1' }), /checkout\.heyjambo\.com/);
  for (const bad of ['http://heyjambo.myshopify.com/x', 'https://evil.example/x', 'javascript:alert(1)', 'not a url']) assert.throws(() => c.checkoutUrl({ checkoutUrl: bad }), StorefrontError);
  assert.throws(() => c.checkoutUrl({}), /no checkoutUrl/);
});

test('the Admin token can never be passed by mistake: a token is required and domains are validated', () => {
  assert.throws(() => createStorefrontClient({ shopDomain: 'heyjambo.myshopify.com', accessToken: '' }), /token required/);
  assert.throws(() => createStorefrontClient({ shopDomain: 'bad domain!', accessToken: 't' }), /invalid shop domain/);
});

test('buy button reflects in stock, preorder with a supplier-backed date, waitlist, and out of stock', () => {
  assert.deepEqual(buyButtonState({ availableForSale: true }), { label: 'Add to cart', enabled: true, note: 'Ships in 1-2 business days' });
  assert.equal(buyButtonState({ sellMode: { value: 'preorder' }, shipDate: { value: '2027-01-20' } }).label, 'Preorder');
  assert.equal(buyButtonState({ sellMode: { value: 'preorder' } }).enabled, false);          // no supplier date: never offered
  assert.match(buyButtonState({ sellMode: { value: 'waitlist' } }).note, /not an order/);
  assert.equal(buyButtonState({ availableForSale: false }).enabled, false);
});
