// Real-browser checks (Playwright + Chromium). Run with: npm run test:browser. Not part of the default CI job, which has no browser installed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../src/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const PAGES = ['/', '/how-it-works/', '/faq/', '/products/card/', '/products/dot/', '/products/band/', '/products/custom-card/', '/404.html'];
let server, browser, base;
before(async () => { server = await serve(4190); base = 'http://127.0.0.1:4190'; browser = await chromium.launch(); });
after(async () => { await browser.close(); server.close(); });
const open = async (vp, url, opts = {}) => { const ctx = await browser.newContext({ viewport: vp, ...opts }); const page = await ctx.newPage(); const log = { errors: [], foreign: [] };
  page.on('console', (m) => m.type() === 'error' && url !== '/404.html' && log.errors.push(m.text())); page.on('pageerror', (e) => log.errors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) log.foreign.push(r.url()); });
  await page.goto(base + url, { waitUntil: 'networkidle' }); return { ctx, page, log }; };

test('no horizontal overflow and no console errors on every page at 320, 390, 768 and 1280 px', async () => {
  for (const width of [320, 390, 768, 1280]) for (const url of PAGES) {
    const { ctx, page, log } = await open({ width, height: 800 }, url);
    const w = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    assert.ok(w.s <= w.c, `${url} @${width}px overflows: ${w.s} > ${w.c}`); assert.deepEqual(log.errors, [], `${url} @${width}px console errors`); await ctx.close();
  }
});

test('the site never contacts another origin (no analytics, fonts CDN, or trackers)', async () => {
  for (const url of PAGES) { const { ctx, log } = await open({ width: 1280, height: 800 }, url); assert.deepEqual(log.foreign, [], `${url} made foreign requests`); await ctx.close(); }
});

test('cart: add, change quantity, remove, persist across pages; Escape closes it and returns focus', async () => {
  const { ctx, page } = await open({ width: 1280, height: 800 }, '/products/card/');
  await page.fill('input[name=qty]', '2'); await page.click('button[type=submit]'); await page.waitForSelector('dialog[open]');
  assert.equal(await page.textContent('[data-cart-subtotal]'), '$59.98'); assert.equal((await page.textContent('[data-cart-count]')).trim(), '2');
  await page.click('button[aria-label="Increase quantity of JAMBO Card"]'); assert.equal(await page.textContent('[data-cart-subtotal]'), '$89.97');
  await page.keyboard.press('Escape'); await page.waitForSelector('dialog:not([open])', { state: 'attached' });   // a closed dialog is display:none, so it is never "visible"
  assert.equal(await page.evaluate(() => document.activeElement?.matches('button[type=submit]')), true, 'focus must return to the control that opened the cart');
  await page.goto(base + '/products/dot/'); assert.equal((await page.textContent('[data-cart-count]')).trim(), '3', 'cart persists across pages');
  await page.click('[data-cart-open]'); await page.click('button[aria-label="Remove JAMBO Card from the cart"]'); assert.equal(await page.isVisible('[data-cart-empty]'), true);
  await ctx.close();
});

test('preview checkout never navigates and explains why', async () => {
  const { ctx, page } = await open({ width: 1280, height: 800 }, '/products/band/');
  await page.click('button[type=submit]'); await page.waitForSelector('dialog[open]'); const before = page.url();
  await page.click('[data-checkout]'); await page.waitForFunction(() => document.querySelector('[data-cart-note]').textContent.length > 0);
  assert.match(await page.textContent('[data-cart-note]'), /preview/i); assert.equal(page.url(), before); await ctx.close();
});

test('mobile menu toggles with aria-expanded and closes on Escape', async () => {
  const { ctx, page } = await open({ width: 390, height: 800 }, '/');
  assert.equal(await page.isVisible('#site-nav'), false); await page.click('[data-nav-toggle]');
  assert.equal(await page.getAttribute('[data-nav-toggle]', 'aria-expanded'), 'true'); assert.equal(await page.isVisible('#site-nav'), true);
  await page.keyboard.press('Escape'); assert.equal(await page.getAttribute('[data-nav-toggle]', 'aria-expanded'), 'false'); await ctx.close();
});

test('personalizer preview updates live and falls back to placeholders when cleared', async () => {
  const { ctx, page } = await open({ width: 1280, height: 800 }, '/products/custom-card/');
  await page.fill('#pc-name-in', 'Amara Wanjiru'); await page.fill('#pc-title-in', 'Creative Director');
  assert.equal(await page.textContent('[data-pc-name]'), 'Amara Wanjiru'); assert.equal(await page.textContent('[data-pc-title]'), 'Creative Director'); assert.equal(await page.textContent('[data-pc-business]'), 'Your business');
  await page.fill('#pc-name-in', ''); assert.equal(await page.textContent('[data-pc-name]'), 'Your name');
  await page.fill('#pc-name-in', '<img src=x onerror=alert(1)>'); assert.equal(await page.textContent('[data-pc-name]'), '<img src=x onerror=alert(1)>', 'input is shown as text, never parsed as HTML');
  assert.equal(await page.locator('[data-pc-name] img').count(), 0); await ctx.close();
});

test('keyboard: the first Tab reveals the skip link, and focused controls show a visible outline', async () => {
  const { ctx, page } = await open({ width: 1280, height: 800 }, '/');
  await page.keyboard.press('Tab'); const first = await page.evaluate(() => ({ t: document.activeElement.textContent.trim(), left: document.activeElement.getBoundingClientRect().left })); assert.match(first.t, /Skip to content/); assert.ok(first.left >= 0, 'skip link is on screen when focused');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth); assert.match(outline, /solid 3px/); await ctx.close();
});

test('reduced motion: the hero ripple animation is switched off', async () => {
  const { ctx, page } = await open({ width: 1280, height: 800 }, '/', { reducedMotion: 'reduce' }); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.tap i')).animationName), 'none');
  await ctx.close(); const m = await open({ width: 1280, height: 800 }, '/'); assert.equal(await m.page.evaluate(() => getComputedStyle(document.querySelector('.tap i')).animationName), 'pulse'); await m.ctx.close();
});

test('200% zoom equivalent (640px wide) keeps the header usable and the page free of overflow', async () => {
  const { ctx, page } = await open({ width: 640, height: 800 }, '/products/card/'); const w = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  assert.ok(w.s <= w.c); assert.equal(await page.isVisible('[data-cart-open]'), true); await ctx.close();
});
