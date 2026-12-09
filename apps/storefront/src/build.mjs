// Static build: tokens -> CSS, esbuild -> JS, templates -> HTML. Output goes to dist/. Deterministic, no network access.
import { build as esbuild } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as cfg } from '../site.config.mjs';
import { homePage, howPage, faqPage, productPage, notFoundPage } from './pages.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '../..');
const dist = join(root, 'dist');
if (!dist.endsWith('/apps/storefront/dist')) throw new Error('refusing to clean an unexpected path: ' + dist);
const catalog = JSON.parse(readFileSync(join(root, 'content/catalog.json'), 'utf8'));
// SHOPIFY_VARIANTS_FILE exists so tests can exercise the fail-closed gate with an empty mapping; the default is the committed file.
const variants = JSON.parse(readFileSync(process.env.SHOPIFY_VARIANTS_FILE ? resolve(process.env.SHOPIFY_VARIANTS_FILE) : join(root, 'content/shopify-variants.json'), 'utf8'));
const tokens = JSON.parse(readFileSync(join(repo, 'brand/jambo.tokens.json'), 'utf8'));
const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 10);

// ---- fail-closed gates for a live build ----
if (cfg.mode === 'live') {
  const missing = [];
  if (!cfg.shopDomain) missing.push('SHOPIFY_SHOP_DOMAIN');
  if (!cfg.storefrontToken) missing.push('SHOPIFY_STOREFRONT_TOKEN (public Storefront token)');
  if (!cfg.policiesPublished) missing.push('policiesPublished (counsel-reviewed policy pages, FA-018)');
  for (const p of catalog) if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variants[p.sku] || '')) missing.push(`Shopify variant id for ${p.sku}`);
  if (missing.length) throw new Error('Cannot build a LIVE site. Missing: ' + missing.join('; '));
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'assets/fonts'), { recursive: true });

// ---- CSS ----
const c = tokens.colors;
const tokenCss = `:root{--red:${c['brand.red']};--green:${c['brand.green']};--bg:${c.background};--surface:${c.surface};--text:${c['text.primary']};--muted:${c['text.muted']};--border:${c.border};--action:${c['action.accessible']};--success-on-light:${c['success.text.on.light']};--radius-card:${tokens.radiusCardPx}px;--radius-btn:${tokens.radiusButton};--space:${tokens.spacingBasePx}px;--font-display:'${tokens.typography.display} Variable',Montserrat,system-ui,sans-serif;--font-body:'${tokens.typography.body} Variable',Inter,system-ui,sans-serif}`;
const css = readFileSync(join(root, 'src/styles.css'), 'utf8').replace('/*TOKENS*/', tokenCss);
const cssName = `styles.${hash(css)}.css`;
writeFileSync(join(dist, 'assets', cssName), css);

// ---- fonts (self-hosted, OFL) ----
for (const [pkg, file] of [['montserrat', 'montserrat-latin-wght-normal.woff2'], ['inter', 'inter-latin-wght-normal.woff2']]) {
  cpSync(join(root, `node_modules/@fontsource-variable/${pkg}/files/${file}`), join(dist, 'assets/fonts', file));
}

// ---- JS ----
const result = await esbuild({ entryPoints: [join(root, 'src/client/main.js')], bundle: true, minify: true, format: 'esm', target: 'es2022', write: false, legalComments: 'none' });
const js = result.outputFiles[0].text;
const jsName = `app.${hash(js)}.js`;
writeFileSync(join(dist, 'assets', jsName), js);

// ---- public assets (approved logos, byte-identical) ----
cpSync(join(root, 'public'), dist, { recursive: true });

// ---- browser config: only public values; shop details exist only in a live build ----
const live = cfg.mode === 'live';
const browserCfg = {
  mode: cfg.mode, currency: cfg.currency, maxQty: cfg.maxQtyPerLine, freeShippingThresholdCents: cfg.freeShippingThresholdCents,
  catalog: catalog.map(({ sku, name, handle, priceCents }) => ({ sku, name, handle, priceCents })),
  shopDomain: live ? cfg.shopDomain : '', storefrontToken: live ? cfg.storefrontToken : '', variantMap: live ? variants : {},
};
const configJson = JSON.stringify(browserCfg).replace(/</g, '\\u003c');

// ---- pages ----
const pages = [['/index.html', homePage({ cfg, catalog })], ['/how-it-works/index.html', howPage({ cfg })], ['/faq/index.html', faqPage({ cfg })], ['/404.html', notFoundPage({ cfg })],
  ...catalog.map((product) => [`/products/${product.handle}/index.html`, productPage({ cfg, product, catalog })])];
for (const [path, html] of pages) {
  const out = join(dist, path); mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html.replace('{{CSS}}', cssName).replace('{{JS}}', jsName).replace('{{CONFIG}}', configJson));
}

// ---- crawl controls: previews must never be indexed ----
writeFileSync(join(dist, 'robots.txt'), live ? `User-agent: *\nAllow: /\nSitemap: ${cfg.origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
if (live) writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter(([p]) => p !== '/404.html').map(([p]) => `  <url><loc>${cfg.origin}${p.replace('index.html', '')}</loc></url>`).join('\n')}\n</urlset>\n`);

console.log(`built ${pages.length} pages (${cfg.mode} mode) -> ${dist}`);
