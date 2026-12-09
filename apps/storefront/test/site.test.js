import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { root, repo, dist, pages, rel, dom, tokens, catalog, walk, contrast, visibleText } from './helpers.js';

const EXPECTED = ['/index.html', '/how-it-works/index.html', '/faq/index.html', '/404.html', ...catalog.map((p) => `/products/${p.handle}/index.html`)];

test('every expected page is built', () => { assert.deepEqual(pages().map(rel).sort(), [...EXPECTED].sort()); });

test('page basics: language, unique title, description, one h1, main landmark, skip link target', () => {
  const titles = new Set();
  for (const p of pages()) {
    const d = dom(p), name = rel(p);
    assert.equal(d.documentElement.getAttribute('lang'), 'en', name);
    const title = d.querySelector('title')?.textContent.trim(); assert.ok(title && title.length >= 10, `${name} title`); assert.ok(!titles.has(title), `${name} duplicate title`); titles.add(title);
    const desc = d.querySelector('meta[name=description]')?.getAttribute('content') || ''; assert.ok(desc.length >= 50 && desc.length <= 200, `${name} description length ${desc.length}`);
    assert.equal(d.querySelectorAll('h1').length, 1, `${name} must have exactly one h1`);
    assert.ok(d.querySelector('main#main'), `${name} main`); assert.ok(d.querySelector('.skip[href="#main"]'), `${name} skip link`);
    assert.ok(d.querySelector('header') && d.querySelector('footer'), `${name} landmarks`);
    for (const n of d.querySelectorAll('nav')) assert.ok(n.getAttribute('aria-label'), `${name} every nav needs a label`);
  }
});

test('headings never skip a level', () => {
  for (const p of pages()) { let prev = 0; for (const h of dom(p).querySelectorAll('h1,h2,h3,h4')) { const lvl = Number(h.tagName[1]); assert.ok(lvl <= prev + 1, `${rel(p)}: h${lvl} after h${prev}`); prev = lvl; } }
});

test('accessibility: alt text, labelled controls, unique ids, no inline styles or handlers', () => {
  for (const p of pages()) {
    const d = dom(p), name = rel(p);
    for (const img of d.querySelectorAll('img')) assert.ok(img.hasAttribute('alt'), `${name} img without alt: ${img.getAttribute('src')}`);
    for (const el of d.querySelectorAll('input,select,textarea')) { const id = el.getAttribute('id'); assert.ok(id && d.querySelector(`label[for="${id}"]`), `${name} unlabeled control ${id}`); }
    for (const b of d.querySelectorAll('button')) assert.ok((b.textContent.trim() || b.getAttribute('aria-label')), `${name} button without a name`);
    const ids = [...d.querySelectorAll('[id]')].map((e) => e.getAttribute('id')); assert.equal(new Set(ids).size, ids.length, `${name} duplicate ids`);
    assert.equal(d.querySelectorAll('[style]').length, 0, `${name} inline style attributes would break the CSP`);
    for (const el of d.querySelectorAll('*')) for (const a of el.getAttributeNames()) assert.ok(!/^on/i.test(a), `${name} inline handler ${a}`);
    assert.equal(d.querySelectorAll('script:not([src]):not([type="application/json"])').length, 0, `${name} inline script`);
  }
});

test('every internal link and asset resolves to a built file (and #shop exists)', () => {
  const files = new Set(walk(dist).map(rel));
  for (const p of pages()) {
    const d = dom(p);
    for (const el of d.querySelectorAll('[href],[src]')) {
      const ref = el.getAttribute('href') ?? el.getAttribute('src');
      if (!ref || ref.startsWith('mailto:') || ref.startsWith('#')) continue;
      assert.ok(!/^https?:\/\//.test(ref) || ref.startsWith('https://heyjambo.com'), `${rel(p)} external reference ${ref}`);
      const [path, hash] = ref.split('#'); let target = path.startsWith('https://heyjambo.com') ? path.slice('https://heyjambo.com'.length) : path;
      if (target.endsWith('/')) target += 'index.html'; if (!target.startsWith('/')) target = '/' + target;
      if (el.tagName === 'LINK' && el.getAttribute('rel') === 'canonical') continue;
      assert.ok(files.has(target), `${rel(p)} -> ${ref} does not exist`);
      if (hash && target === '/index.html') assert.ok(dom(join(dist, 'index.html')).getElementById(hash), `missing anchor #${hash}`);
    }
  }
});

test('PREVIEW is protected: noindex everywhere, robots disallows all, banner shown, no sitemap, no shop details shipped', () => {
  for (const p of pages()) { const d = dom(p); assert.match(d.querySelector('meta[name=robots]')?.getAttribute('content') || '', /noindex/, `${rel(p)} noindex`); assert.ok(d.querySelector('.banner'), `${rel(p)} preview banner`); }
  assert.match(readFileSync(join(dist, 'robots.txt'), 'utf8'), /Disallow: \//); assert.ok(!existsSync(join(dist, 'sitemap.xml')));
  const cfg = JSON.parse(dom(join(dist, 'index.html')).getElementById('site-config').textContent);
  assert.equal(cfg.mode, 'preview'); assert.equal(cfg.shopDomain, ''); assert.equal(cfg.storefrontToken, ''); assert.deepEqual(cfg.variantMap, {});
});

test('security: strict CSP, nothing remote, no eval or inline allowances', () => {
  for (const p of pages()) {
    const csp = dom(p).querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '';
    assert.match(csp, /default-src 'self'/); assert.match(csp, /object-src 'none'/); assert.ok(!/unsafe-/.test(csp), `${rel(p)} unsafe CSP`); assert.ok(!/https?:\/\//.test(csp), `${rel(p)} preview CSP must allow no remote origin`);
  }
});

test('colour discipline: CSS contains no colour other than the approved tokens', () => {
  const css = readFileSync(join(dist, 'assets', readdirSync(join(dist, 'assets')).find((f) => f.endsWith('.css'))), 'utf8');
  const allowed = new Set(Object.values(tokens.colors).map((c) => c.toLowerCase()));
  const hexes = (css.match(/#[0-9a-fA-F]{3,8}\b/g) || []).map((h) => h.toLowerCase());
  for (const h of hexes) assert.ok(allowed.has(h), `colour ${h} is not an approved token`);
  assert.ok(!/rgba?\(|hsla?\(/i.test(css), 'use var(--token) or color-mix of tokens, not rgb/hsl literals');
  for (const key of ['brand.red', 'brand.green', 'background']) assert.ok(css.includes(tokens.colors[key]), `${key} must be applied`);
});

test('text and UI colour pairs meet WCAG contrast', () => {
  const c = tokens.colors;
  const pairs = [['text on background', c['text.primary'], c.background, 7], ['muted on background', c['text.muted'], c.background, 4.5], ['muted on surface', c['text.muted'], c.surface, 4.5],
    ['text on surface', c['text.primary'], c.surface, 4.5], ['button text on accessible red', c['text.primary'], c['action.accessible'], 4.5], ['badge text on green', c.background, c['brand.green'], 4.5],
    ['green on background (graphics)', c['brand.green'], c.background, 3], ['red on background (large display text only)', c['brand.red'], c.background, 3], ['success text on white', c['success.text.on.light'], '#FFFFFF', 4.5]];
  for (const [name, fg, bg, min] of pairs) assert.ok(contrast(fg, bg) >= min, `${name}: ${contrast(fg, bg).toFixed(2)} < ${min}`);
  assert.ok(contrast(c['text.primary'], c['brand.red']) < 4.5, 'guard: white on the raw brand red is NOT used for text (that is why action.accessible exists)');
});

test('red is only used for large display text, never body copy, and buttons use the accessible red', () => {
  const css = readFileSync(join(dist, 'assets', readdirSync(join(dist, 'assets')).find((f) => f.endsWith('.css'))), 'utf8');
  assert.match(css, /\.btn\.primary\s*\{[^}]*background:\s*var\(--action\)/);
  const redText = [...css.matchAll(/([^{}]+)\{[^}]*(?<![-\w])color:\s*var\(--red\)[^}]*\}/g)];
  assert.ok(redText.length >= 1, 'the red accent rule must exist (guards against a pattern that matches nothing)');
  for (const m of redText) assert.ok(/accent-red/.test(m[1]), `raw red used as text color in ${m[1].trim()}`);
});

test('approved logos are present, byte-identical, and the only logo artwork used', () => {
  const approved = JSON.parse(readFileSync(join(repo, 'brand/approved-logos.json'), 'utf8')).files;
  for (const [name, hash] of Object.entries(approved)) assert.equal(createHash('sha256').update(readFileSync(join(dist, 'brand', name))).digest('hex'), hash, name);
  assert.deepEqual(readdirSync(join(dist, 'brand')).sort(), Object.keys(approved).sort());
  for (const p of pages()) for (const img of dom(p).querySelectorAll('img')) assert.match(img.getAttribute('src'), /^\/brand\/JAMBO_(Symbol|Primary_White_Wordmark)\.svg$/, `${rel(p)} unexpected image ${img.getAttribute('src')}`);
});

test('honesty guard: no fake urgency, invented proof, unapproved shipping promises or legal claims', () => {
  const banned = [/countdown|hurry|limited[- ]time|ends (today|soon)|only \d+ left|selling fast|last chance|flash sale|black friday/i, /\d+% off|\bsale\b|was \$\d|save \$\d/i, /testimonial|\breviews?\b|\brated\b|★|as seen|best[- ]selling|#1\b|number one/i,
    /guarantee|money[- ]back|lifetime warranty/i, /free shipping/i, /\d\s*[-–]\s*\d\s*business days|ships (in|within)|next[- ]day|overnight/i, /trademark|™|®|patent/i, /waterproof|bluetooth|battery|ntag|\bnfc type\b/i];
  for (const p of pages()) { const t = visibleText(dom(p)); for (const re of banned) assert.ok(!re.test(t), `${rel(p)} contains "${(t.match(re) || [])[0]}"`); }
});

test('catalog matches the Shopify import draft (SKUs, names and prices)', () => {
  const csv = readFileSync(join(repo, 'docs/shopify/products_import.csv'), 'utf8').trim().split('\n').slice(1);
  const bySku = Object.fromEntries(csv.map((l) => { const cells = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '')); return [cells[9], { title: cells[1], price: cells[15] }]; }));
  assert.equal(catalog.length, 4);
  for (const p of catalog) { assert.ok(bySku[p.sku], `${p.sku} missing from the import draft`); assert.equal((p.priceCents / 100).toFixed(2), bySku[p.sku].price); assert.match(bySku[p.sku].title, new RegExp(p.name.replace('JAMBO ', ''))); }
  assert.ok(!catalog.some((p) => /ring|key|charm|stand/i.test(p.name)), 'no out-of-scope families at launch');
});

test('performance budget: tiny CSS and JS, two self-hosted fonts, light pages', () => {
  const asset = (ext) => readFileSync(join(dist, 'assets', readdirSync(join(dist, 'assets')).find((f) => f.endsWith(ext))));
  assert.ok(gzipSync(asset('.css')).length < 20_000, 'css gzip budget'); assert.ok(gzipSync(asset('.js')).length < 30_000, 'js gzip budget');
  assert.deepEqual(readdirSync(join(dist, 'assets/fonts')).sort(), ['inter-latin-wght-normal.woff2', 'montserrat-latin-wght-normal.woff2']);
  for (const p of pages()) assert.ok(readFileSync(p).length < 40_000, `${rel(p)} html size`);
  for (const p of pages()) assert.equal(dom(p).querySelectorAll('link[rel=preload][as=font][crossorigin]').length, 2, `${rel(p)} font preloads`);
});

test('a LIVE build fails closed without Shopify config, variant ids and published policies, and leaves dist untouched', () => {
  const before = readFileSync(join(dist, 'index.html'), 'utf8');
  const emptyMap = join(mkdtempSync(join(tmpdir(), 'jambo-variants-')), 'empty.json'); writeFileSync(emptyMap, '{}');
  const r = spawnSync('node', ['src/build.mjs'], { cwd: root, env: { ...process.env, SITE_MODE: 'live', SHOPIFY_SHOP_DOMAIN: '', SHOPIFY_STOREFRONT_TOKEN: '', SHOPIFY_VARIANTS_FILE: emptyMap }, encoding: 'utf8' });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Cannot build a LIVE site/); assert.match(r.stderr, /SHOPIFY_SHOP_DOMAIN/); assert.match(r.stderr, /policiesPublished/); assert.match(r.stderr, /JMB-CRD-SIG/);
  assert.equal(readFileSync(join(dist, 'index.html'), 'utf8'), before, 'a failed live build must not damage the existing output');
});

test('the committed Shopify variant mapping covers every catalog SKU with a well-formed variant id', () => {
  const map = JSON.parse(readFileSync(join(root, 'content/shopify-variants.json'), 'utf8'));
  for (const p of catalog) assert.match(map[p.sku] || '', /^gid:\/\/shopify\/ProductVariant\/\d+$/, `${p.sku} variant id`);
  assert.deepEqual(Object.keys(map).sort(), catalog.map((p) => p.sku).sort(), 'no stray SKUs in the mapping');
});

test('personalization page: three labelled fields, length limits, illustrative-only disclaimer, no logo upload on the page', () => {
  const d = dom(join(dist, 'products/custom-card/index.html'));
  assert.equal(d.querySelectorAll('input[data-pc]').length, 3);
  for (const i of d.querySelectorAll('input[data-pc]')) assert.ok(Number(i.getAttribute('maxlength')) <= 40);
  assert.match(visibleText(d), /illustrative preview/i); assert.equal(d.querySelectorAll('input[type=file]').length, 0);
});
