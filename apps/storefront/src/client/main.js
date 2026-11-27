// Storefront behaviour. No framework, no third-party requests. All DOM is built with textContent (never innerHTML).
import { createCartStore } from './cart.js';
import { startCheckout } from './checkout.js';
import { formatMoney } from './money.js';

document.documentElement.classList.add('js');   // enables the collapsible mobile menu (CSS keeps the nav visible without JavaScript)
const cfg = JSON.parse(document.getElementById('site-config').textContent);
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const money = (c) => formatMoney(c, cfg.currency);
const el = (tag, attrs = {}, text = '') => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text) n.textContent = text; return n; };

let storage = null; try { storage = window.localStorage; } catch { /* blocked: cart lives in memory for this page */ }
const store = createCartStore({ catalog: cfg.catalog, storage, maxQty: cfg.maxQty });
const live = $('#live-status');
const announce = (m) => { if (live) { live.textContent = ''; setTimeout(() => { live.textContent = m; }, 30); } };

// ---------- cart drawer ----------
const drawer = $('#cart-drawer');
let opener = null;
function openCart(from) { opener = from || document.activeElement; if (drawer && !drawer.open) { drawer.showModal(); document.documentElement.classList.add('lock'); } }
function closeCart() { if (drawer?.open) drawer.close(); }
drawer?.addEventListener('close', () => { document.documentElement.classList.remove('lock'); opener?.focus?.(); });
drawer?.addEventListener('click', (e) => { if (e.target === drawer) closeCart(); });          // click on the backdrop
$$('[data-cart-open]').forEach((b) => b.addEventListener('click', () => openCart(b)));
$$('[data-cart-close]').forEach((b) => b.addEventListener('click', closeCart));

function render(s) {
  $$('[data-cart-count]').forEach((n) => { n.textContent = String(s.count); n.hidden = s.count === 0; });
  const list = $('[data-cart-lines]'); if (!list) return;
  list.replaceChildren();
  $('[data-cart-empty]').hidden = s.count > 0;
  $('[data-cart-footer]').hidden = s.count === 0;
  for (const l of s.lines) {
    const li = el('li', { class: 'cart-line' });
    const info = el('div', { class: 'cart-line-info' });
    const name = el('a', { href: `/products/${l.handle}/` }, l.name); info.append(name);
    info.append(el('p', { class: 'muted' }, `${money(l.unitCents)} each`));
    const ctl = el('div', { class: 'qty', role: 'group', 'aria-label': `Quantity for ${l.name}` });
    const minus = el('button', { type: 'button', 'aria-label': `Decrease quantity of ${l.name}` }, '−');
    const q = el('output', { 'aria-live': 'polite' }, String(l.qty));
    const plus = el('button', { type: 'button', 'aria-label': `Increase quantity of ${l.name}` }, '+');
    minus.addEventListener('click', () => store.setQty(l.sku, l.qty - 1));
    plus.addEventListener('click', () => store.setQty(l.sku, l.qty + 1));
    ctl.append(minus, q, plus);
    const rm = el('button', { type: 'button', class: 'link', 'aria-label': `Remove ${l.name} from the cart` }, 'Remove');
    rm.addEventListener('click', () => { store.remove(l.sku); announce(`${l.name} removed`); });
    li.append(info, ctl, el('p', { class: 'cart-line-total' }, money(l.lineCents)), rm);
    list.append(li);
  }
  $('[data-cart-subtotal]').textContent = money(s.subtotalCents);
  const bar = $('[data-free-ship]');
  if (bar && cfg.freeShippingThresholdCents) {
    const remaining = Math.max(0, cfg.freeShippingThresholdCents - s.subtotalCents);
    bar.hidden = false; $('[data-free-ship-text]', bar).textContent = remaining ? `Add ${money(remaining)} for free shipping` : 'Free shipping unlocked';
    $('progress', bar).value = Math.min(s.subtotalCents, cfg.freeShippingThresholdCents); $('progress', bar).max = cfg.freeShippingThresholdCents;
  }
}
store.subscribe(render); render(store.summary());

// ---------- add to cart ----------
$$('[data-product-form]').forEach((form) => form.addEventListener('submit', (e) => {
  e.preventDefault();
  const sku = form.dataset.sku; const qty = Math.max(1, Math.min(cfg.maxQty, parseInt(new FormData(form).get('qty') || '1', 10) || 1));
  store.add(sku, qty); announce('Added to cart'); openCart(form.querySelector('button[type=submit]'));
}));

// ---------- checkout ----------
const checkoutBtn = $('[data-checkout]'); const note = $('[data-cart-note]');
checkoutBtn?.addEventListener('click', async () => {
  checkoutBtn.disabled = true; note.textContent = '';
  try {
    const r = await startCheckout({ mode: cfg.mode, summary: store.summary(), variantMap: cfg.variantMap, shopDomain: cfg.shopDomain, storefrontToken: cfg.storefrontToken });
    if (r.ok) { window.location.assign(r.url); return; }
    note.textContent = r.reason === 'preview' ? 'Checkout opens when the store is connected. This is a preview.' : 'This item is not available for checkout yet.';
  } catch { note.textContent = 'Checkout could not start. Please try again in a moment.'; }
  checkoutBtn.disabled = false;
});

// ---------- mobile navigation ----------
const navBtn = $('[data-nav-toggle]'); const nav = $('#site-nav');
navBtn?.addEventListener('click', () => { const open = navBtn.getAttribute('aria-expanded') === 'true'; navBtn.setAttribute('aria-expanded', String(!open)); nav.classList.toggle('open', !open); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && navBtn?.getAttribute('aria-expanded') === 'true') { navBtn.setAttribute('aria-expanded', 'false'); nav.classList.remove('open'); navBtn.focus(); } });

// ---------- personalization preview (illustrative only; final artwork is generated and approved with the customer) ----------
const pc = $('[data-personalizer]');
if (pc) {
  const fields = { name: ['[data-pc-name]', 'Your name'], business: ['[data-pc-business]', 'Your business'], title: ['[data-pc-title]', 'Your title'] };
  $$('input[data-pc]', pc).forEach((input) => input.addEventListener('input', () => {
    const [sel, fallback] = fields[input.dataset.pc]; $(sel).textContent = input.value.trim() || fallback;
  }));
}
