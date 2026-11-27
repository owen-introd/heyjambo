import test from 'node:test';
import assert from 'node:assert/strict';
import { createCartStore, STORAGE_KEY } from '../src/client/cart.js';
import { startCheckout } from '../src/client/checkout.js';
import { formatMoney } from '../src/client/money.js';
import { createStorefrontClient } from '../../../packages/storefront-client/src/index.js';
import { catalog } from './helpers.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
const store = (storage = mem()) => createCartStore({ catalog, storage, maxQty: 10 });

test('add, change, remove and totals use integer cents', () => {
  const s = store(); s.add('JMB-CRD-SIG', 2); s.add('JMB-DOT-SIG'); s.setQty('JMB-DOT-SIG', 3); const t = s.summary();
  assert.equal(t.count, 5); assert.equal(t.subtotalCents, 2 * 2999 + 3 * 1999); assert.ok(Number.isInteger(t.subtotalCents));
  s.setQty('JMB-DOT-SIG', 0); assert.equal(s.summary().lines.length, 1); s.remove('JMB-CRD-SIG'); assert.equal(s.summary().count, 0);
});
test('quantity is capped, unknown SKUs and bad quantities are rejected', () => {
  const s = store(); s.add('JMB-BND-SIG', 8); s.add('JMB-BND-SIG', 8); assert.equal(s.summary().count, 10);
  assert.throws(() => s.add('NOPE', 1), /unknown sku/); assert.throws(() => s.add('JMB-BND-SIG', 0), /positive integer/); assert.throws(() => s.add('JMB-BND-SIG', 1.5), /positive integer/);
});
test('cart persists, and tampered or malformed storage is discarded safely', () => {
  const st = mem(); store(st).add('JMB-CRD-CUS', 1); assert.equal(store(st).summary().count, 1);
  st.setItem(STORAGE_KEY, 'not json'); assert.equal(store(st).summary().count, 0);
  st.setItem(STORAGE_KEY, JSON.stringify([{ sku: 'EVIL', qty: 5 }, { sku: 'JMB-DOT-SIG', qty: -2 }, { sku: 'JMB-DOT-SIG', qty: 999 }, null])); assert.equal(store(st).summary().count, 10);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }; const s = store(blocked); s.add('JMB-CRD-SIG'); assert.equal(s.summary().count, 1);   // still works in memory
});
test('subscribers are notified on every change', () => { const s = store(); const seen = []; s.subscribe((x) => seen.push(x.count)); s.add('JMB-CRD-SIG'); s.add('JMB-CRD-SIG'); s.clear(); assert.deepEqual(seen, [1, 2, 0]); });
test('money formatting', () => { assert.equal(formatMoney(2999), '$29.99'); assert.equal(formatMoney(5), '$0.05'); });

const GID = (n) => `gid://shopify/ProductVariant/${n}`;
const summary = () => { const s = store(); s.add('JMB-CRD-SIG', 2); s.add('JMB-DOT-SIG'); return s.summary(); };
const mockFetch = (checkoutUrl) => async () => ({ ok: true, status: 200, json: async () => ({ data: { cartCreate: { cart: { id: 'gid://shopify/Cart/1', checkoutUrl, totalQuantity: 3, lines: { nodes: [] }, cost: {}, discountCodes: [], attributes: [] }, userErrors: [] } } }), headers: new Map() });

test('PREVIEW never starts checkout', async () => { assert.deepEqual(await startCheckout({ mode: 'preview', summary: summary(), variantMap: {} }), { ok: false, reason: 'preview' }); });
test('live: an unmapped SKU stops checkout (a variant is never guessed)', async () => {
  const r = await startCheckout({ mode: 'live', summary: summary(), variantMap: { 'JMB-CRD-SIG': GID(1) }, shopDomain: 'heyjambo.myshopify.com', storefrontToken: 'public-token' }); assert.equal(r.ok, false); assert.equal(r.reason, 'unmapped'); assert.equal(r.sku, 'JMB-DOT-SIG');
});
test('live: builds the cart with variant ids and returns the shop-hosted checkout URL', async () => {
  let sent; const clientFactory = (o) => createStorefrontClient({ ...o, fetchImpl: async (u, init) => { sent = JSON.parse(init.body); return mockFetch('https://heyjambo.myshopify.com/cart/c/abc')(u, init); } });
  const r = await startCheckout({ mode: 'live', summary: summary(), variantMap: { 'JMB-CRD-SIG': GID(1), 'JMB-DOT-SIG': GID(2) }, shopDomain: 'heyjambo.myshopify.com', storefrontToken: 'public-token', clientFactory });
  assert.equal(r.ok, true); assert.equal(r.url, 'https://heyjambo.myshopify.com/cart/c/abc');
  assert.deepEqual(sent.variables.input.lines, [{ merchandiseId: GID(1), quantity: 2 }, { merchandiseId: GID(2), quantity: 1 }]);
});
test('live: a checkout URL on any other host is refused (no open redirect)', async () => {
  const clientFactory = (o) => createStorefrontClient({ ...o, fetchImpl: mockFetch('https://evil.example/checkout') });
  await assert.rejects(startCheckout({ mode: 'live', summary: summary(), variantMap: { 'JMB-CRD-SIG': GID(1), 'JMB-DOT-SIG': GID(2) }, shopDomain: 'heyjambo.myshopify.com', storefrontToken: 'public-token', clientFactory }), /checkout host not allowed/);
});
test('empty cart does not start checkout', async () => { assert.deepEqual(await startCheckout({ mode: 'live', summary: { lines: [] }, variantMap: {} }), { ok: false, reason: 'empty' }); });
