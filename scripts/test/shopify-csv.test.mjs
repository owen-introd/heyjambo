import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
function parseCsv(text) {            // minimal RFC 4180 parser (quoted fields, doubled quotes)
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [head, ...body] = rows; return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const products = parseCsv(readFileSync(resolve(root, 'docs/shopify/products_import.csv'), 'utf8'));
const seed = readFileSync(resolve(root, 'packages/domain/sql/003_seed_catalog.sql'), 'utf8');

test('exactly the four launch products, with the agreed indicative prices', () => {
  const byCode = Object.fromEntries(products.map((p) => [p['Variant SKU'], p['Variant Price']]));
  assert.deepEqual(byCode, { 'JMB-CRD-SIG': '29.99', 'JMB-DOT-SIG': '19.99', 'JMB-BND-SIG': '29.99', 'JMB-CRD-CUS': '49.99' });
});
test('importing can never sell or publish anything: draft, unpublished, zero stock, oversell denied', () => {
  for (const p of products) {
    assert.equal(p.Status, 'draft'); assert.equal(p.Published, 'FALSE');
    assert.equal(p['Variant Inventory Qty'], '0'); assert.equal(p['Variant Inventory Policy'], 'deny'); assert.equal(p['Variant Inventory Tracker'], 'shopify');
  }
});
test('every CSV SKU exists in the database seed catalog (single SKU convention)', () => {
  for (const p of products) assert.ok(seed.includes(`'${p['Variant SKU']}'`), `${p['Variant SKU']} missing from 003_seed_catalog.sql`);
});
test('no out-of-scope product families at launch', () => {
  const text = readFileSync(resolve(root, 'docs/shopify/products_import.csv'), 'utf8').toLowerCase();
  for (const w of ['ring', 'keychain', 'charm', 'stand']) assert.ok(!new RegExp(`\\b${w}\\b`).test(text), `${w} must not appear`);
});
test('weights are left blank rather than invented', () => { for (const p of products) assert.equal(p['Variant Grams'], ''); });
