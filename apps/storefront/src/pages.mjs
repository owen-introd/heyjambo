// Page templates. All copy is original. Claims are limited to what the architecture actually provides, and each is tracked in README "Claims to confirm".
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents, cur = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(cents / 100);

export const FAQ = [
  ['How does a JAMBO work?', 'Each JAMBO holds a short web link. Tap it on an NFC-enabled phone, or scan its QR code, and your profile page opens. You choose what that page shows.'],
  ['Does the other person need an app?', 'No. Their phone opens your page in its browser. Phones without NFC can scan the QR code with the camera.'],
  ['What is stored on the JAMBO itself?', 'Only a link with a random identifier. Your name, email and contact details are never written onto the device, so a lost JAMBO does not expose them.'],
  ['Can I change what it shows?', 'Yes. The link on the JAMBO never changes; you update the page behind it whenever you like.'],
  ['What if I lose it, or want to give it to someone?', 'You can disable a lost JAMBO and replace it, and you can transfer a JAMBO to a new owner so the old owner no longer controls it.'],
  ['Can I personalize a card?', 'Yes. The Custom Card lets you add your name, business name, title and logo. You approve a preview before anything is printed.'],
  ['When will my order ship?', 'We will publish dispatch times before orders open, so what you read here matches what we can deliver.'],
];

function layout({ cfg, title, description, path, body, current = '', jsonLd = '' }) {
  const live = cfg.mode === 'live';
  const url = `${cfg.origin}${path}`;
  const csp = ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
    `connect-src 'self'${live && cfg.shopDomain ? ` https://${cfg.shopDomain}` : ''}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'"].join('; ');
  const nav = [['/#shop', 'Shop', 'shop'], ['/how-it-works/', 'How it works', 'how'], ['/products/custom-card/', 'Personalized', 'custom'], ['/faq/', 'FAQ', 'faq']];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${live ? '' : '<meta name="robots" content="noindex, nofollow">\n'}<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">
<meta name="theme-color" content="#0A0A0A">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" type="image/svg+xml" href="/brand/JAMBO_Symbol.svg">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(cfg.siteName)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}">
<link rel="preload" href="/assets/fonts/montserrat-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/{{CSS}}">
${jsonLd}</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${live ? '' : `<div class="banner" role="note"><div class="container"><span class="dot" aria-hidden="true"></span><span><strong>Preview.</strong> Not open for orders yet. Nothing here is a live offer.</span></div></div>\n`}<header class="site-header">
  <div class="container bar">
    <a class="brand" href="/" aria-label="JAMBO home"><img src="/brand/JAMBO_Primary_White_Wordmark.svg" alt="JAMBO" width="120" height="28"></a>
    <button class="icon-btn nav-toggle" type="button" data-nav-toggle aria-expanded="false" aria-controls="site-nav">Menu</button>
    <nav id="site-nav" aria-label="Main">
      ${nav.map(([href, label, key]) => `<a href="${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a>`).join('\n      ')}
    </nav>
    <button class="icon-btn" type="button" data-cart-open aria-label="Open cart">Cart <span class="badge-count" data-cart-count hidden>0</span></button>
  </div>
</header>
<main id="main" tabindex="-1">
${body}
</main>
<footer class="site-footer">
  <div class="container">
    <div class="foot-grid">
      <div><img src="/brand/JAMBO_Primary_White_Wordmark.svg" alt="JAMBO" width="120" height="28"><p>${esc(cfg.tagline)}</p></div>
      <nav aria-label="Shop"><h2>Shop</h2><ul><li><a href="/products/card/">Card</a></li><li><a href="/products/dot/">Dot</a></li><li><a href="/products/band/">Band</a></li><li><a href="/products/custom-card/">Custom Card</a></li></ul></nav>
      <nav aria-label="Learn"><h2>Learn</h2><ul><li><a href="/how-it-works/">How it works</a></li><li><a href="/faq/">FAQ</a></li>${cfg.supportEmail ? `<li><a href="mailto:${esc(cfg.supportEmail)}">Contact</a></li>` : ''}</ul></nav>
      ${cfg.policiesPublished ? `<nav aria-label="Policies"><h2>Policies</h2><ul><li><a href="/policies/shipping/">Shipping</a></li><li><a href="/policies/returns/">Returns</a></li><li><a href="/policies/privacy/">Privacy</a></li><li><a href="/policies/terms/">Terms</a></li></ul></nav>` : ''}
    </div>
    <p>&copy; ${new Date().getUTCFullYear()} ${esc(cfg.company)} All rights reserved.</p>
  </div>
</footer>
<dialog id="cart-drawer" class="drawer" aria-labelledby="cart-title">
  <div class="drawer-inner">
    <div class="drawer-head"><h2 id="cart-title">Your cart</h2><button class="icon-btn" type="button" data-cart-close aria-label="Close cart">Close</button></div>
    <div class="drawer-body">
      <p data-cart-empty>Your cart is empty.</p>
      <div data-free-ship hidden><p data-free-ship-text class="muted"></p><progress value="0" max="1"></progress></div>
      <ul class="cart-lines" data-cart-lines></ul>
    </div>
    <div class="drawer-foot" data-cart-footer hidden>
      <div class="row"><span>Subtotal</span><span data-cart-subtotal>$0.00</span></div>
      <p class="muted">Taxes and shipping are calculated at checkout.</p>
      <button class="btn primary block" type="button" data-checkout>${live ? 'Checkout' : 'Checkout (preview)'}</button>
      <p class="muted" data-cart-note role="status"></p>
    </div>
  </div>
</dialog>
<div class="sr-only" id="live-status" role="status" aria-live="polite"></div>
<script type="application/json" id="site-config">{{CONFIG}}</script>
<script type="module" src="/assets/{{JS}}"></script>
</body>
</html>`;
}

const productCard = (p, cfg) => `<article class="card">
  <figure class="media"><img src="/brand/JAMBO_Symbol.svg" alt=""><figcaption>Product photography coming</figcaption></figure>
  <span class="tag">Signature Black</span>
  <h3><a href="/products/${p.handle}/">${esc(p.name)}</a></h3>
  <p class="muted">${esc(p.summary)}</p>
  ${cfg.showPrices ? `<p class="price">${money(p.priceCents)} <small>indicative</small></p>` : ''}
  <a class="btn secondary" href="/products/${p.handle}/">View ${esc(p.kind)}</a>
</article>`;

export function homePage({ cfg, catalog }) {
  const standard = catalog.filter((p) => !p.personalized);
  const body = `<section class="hero"><div class="container hero-grid">
  <div>
    <span class="eyebrow">NFC and QR digital profile cards</span>
    <h1>Your world starts with <span class="accent-red">hello.</span></h1>
    <p class="lead">JAMBO turns a tap into an introduction. One card, one link, always up to date.</p>
    <div class="cta-row"><a class="btn primary" href="#shop">Shop Card, Dot and Band</a><a class="btn secondary" href="/how-it-works/">See how it works</a></div>
  </div>
  <div class="tap" aria-hidden="true"><i></i><i></i><i></i><img src="/brand/JAMBO_Symbol.svg" alt=""></div>
</div></section>
<section class="section alt" aria-labelledby="why"><div class="container">
  <h2 id="why" class="sr-only">Why JAMBO</h2>
  <div class="strip">
    <div><strong>Nothing to install</strong>The person you meet taps or scans, and your page opens in their browser.</div>
    <div><strong>A link, not your data</strong>The device holds a random link. No personal details are written onto it.</div>
    <div><strong>Yours to control</strong>Change what it shows, transfer it, or disable and replace it if it goes missing.</div>
  </div>
</div></section>
<section class="section" id="shop" aria-labelledby="shop-h"><div class="container">
  <span class="eyebrow">The lineup</span><h2 id="shop-h">Pick how you share</h2>
  <p class="lead">Three ways to carry your link. Each comes in Signature Black.</p>
  <div class="grid">${standard.map((p) => productCard(p, cfg)).join('\n')}</div>
</div></section>
<section class="section alt" aria-labelledby="how-h"><div class="container">
  <span class="eyebrow">How it works</span><h2 id="how-h">Three steps to hello</h2>
  <ol class="steps">
    <li><h3>Get your JAMBO</h3><p class="muted">Choose a Card, Dot or Band. Each one carries its own unique link.</p></li>
    <li><h3>Activate it</h3><p class="muted">Use the one-time code in the box to claim your JAMBO and set up your profile page.</p></li>
    <li><h3>Tap to share</h3><p class="muted">Someone taps or scans, and your page opens. Update it any time without changing the device.</p></li>
  </ol>
</div></section>
<section class="section" aria-labelledby="custom-h"><div class="container hero-grid">
  <div><span class="eyebrow">Personalized</span><h2 id="custom-h">Make the card yours</h2>
    <p class="lead">Add your name, business name and title, then your logo. You approve a preview before anything is printed.</p>
    <a class="btn primary" href="/products/custom-card/">Design your Custom Card</a></div>
  <div class="pcard" aria-hidden="true"><header><img src="/brand/JAMBO_Symbol.svg" alt=""></header><div><p class="pc-name">Your name</p><p class="pc-business">Your business</p><p class="pc-title">Your title</p></div></div>
</div></section>
<section class="section alt faq" aria-labelledby="faq-h"><div class="container prose">
  <span class="eyebrow">Questions</span><h2 id="faq-h">Good to know</h2>
  ${FAQ.slice(0, 4).map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n  ')}
  <p><a href="/faq/">All questions</a></p>
</div></section>`;
  return layout({ cfg, title: 'JAMBO: Your world starts with hello', description: 'JAMBO cards, dots and bands share your profile with a tap or a scan. Personalize a card with your name, business and title.', path: '/', body });
}

export function howPage({ cfg }) {
  const body = `<section class="section"><div class="container prose">
  <span class="eyebrow">How it works</span><h1>A tap that opens your world</h1>
  <p class="lead">Every JAMBO has a unique link. What that link shows is up to you.</p>
  <h2>1. Tap or scan</h2><p>Hold a phone near your JAMBO, or scan its QR code. The phone opens your page in its browser, with nothing for the other person to install.</p>
  <h2>2. Your page opens</h2><p>Your profile page shows what you choose: your name, business, links and ways to get in touch.</p>
  <h2>3. You stay in control</h2>
  <ul class="list-check"><li>Change what the page shows without touching the device.</li><li>Transfer a JAMBO to a new owner, and the old owner loses control.</li><li>Disable a lost JAMBO and replace it.</li></ul>
  <h2>Your card holds a link, not your data</h2>
  <p>The device stores a web link with a random identifier and nothing else: no name, email or phone number. The activation code that proves you own a JAMBO is printed in the box and is never stored on the device.</p>
  <div class="cta-row"><a class="btn primary" href="/#shop">Shop JAMBO</a><a class="btn secondary" href="/faq/">Read the FAQ</a></div>
</div></section>`;
  return layout({ cfg, title: 'How JAMBO works', description: 'Tap or scan a JAMBO and your profile page opens. The device holds only a link, never your personal details.', path: '/how-it-works/', body, current: 'how' });
}

export function faqPage({ cfg }) {
  const body = `<section class="section faq"><div class="container prose"><span class="eyebrow">FAQ</span><h1>Questions, answered</h1>
  ${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n  ')}
</div></section>`;
  return layout({ cfg, title: 'JAMBO FAQ: how cards, dots and bands work', description: 'Answers about how JAMBO cards, dots and bands work, what is stored on them, and how personalization works.', path: '/faq/', body, current: 'faq' });
}

export function productPage({ cfg, product: p, catalog }) {
  const others = catalog.filter((x) => x.handle !== p.handle && !x.personalized);
  const personalizer = p.personalized ? `<div class="card" data-personalizer>
    <h2>Design your card</h2>
    <p class="muted">This is an illustrative preview. We generate the final artwork and send you a proof to approve before printing.</p>
    <div class="field"><label for="pc-name-in">Name</label><input id="pc-name-in" data-pc="name" maxlength="40" autocomplete="name" placeholder="Your name"></div>
    <div class="field"><label for="pc-biz-in">Business name</label><input id="pc-biz-in" data-pc="business" maxlength="40" autocomplete="organization" placeholder="Your business"></div>
    <div class="field"><label for="pc-title-in">Professional title</label><input id="pc-title-in" data-pc="title" maxlength="40" autocomplete="organization-title" placeholder="Your title"></div>
    <div class="pcard" role="img" aria-label="Preview of your personalized card"><header><img src="/brand/JAMBO_Symbol.svg" alt=""></header><div><p class="pc-name" data-pc-name>Your name</p><p class="pc-business" data-pc-business>Your business</p><p class="pc-title" data-pc-title>Your title</p></div></div>
    <p class="muted">After checkout you will get a secure link to add your logo. A unique QR code is generated for your card.</p>
  </div>` : '';
  const body = `<div class="container crumbs"><a href="/">Home</a> / <a href="/#shop">Shop</a> / ${esc(p.name)}</div>
<div class="container product-head">
  <span class="tag">${esc(p.colour)}</span>
  <h1>${esc(p.name)}</h1>
  <p class="lead">${esc(p.summary)}</p>
</div>
<div class="container product">
  <div>${personalizer || '<figure class="media"><img src="/brand/JAMBO_Symbol.svg" alt=""><figcaption>Product photography coming</figcaption></figure>'}</div>
  <div class="buy">
    ${cfg.showPrices ? `<p class="price">${money(p.priceCents)} <small>${cfg.mode === 'live' ? '' : 'indicative price'}</small></p>` : ''}
    <form data-product-form data-sku="${esc(p.sku)}">
      <p class="swatch">Colour: ${esc(p.colour)}</p>
      <div class="field"><label for="qty-${esc(p.handle)}">Quantity</label><input id="qty-${esc(p.handle)}" name="qty" type="number" min="1" max="${cfg.maxQtyPerLine}" value="1" inputmode="numeric"></div>
      <button class="btn primary block" type="submit">Add to cart</button>
    </form>
    <noscript><p class="muted">The cart needs JavaScript.</p></noscript>
    ${cfg.publishShippingCommitments ? '' : '<p class="muted">Dispatch details will be published before orders open.</p>'}
    <h2>In the box</h2>
    <ul class="list-check"><li>Your JAMBO in ${esc(p.colour)}</li><li>An activation card with your one-time code</li><li>A link to set up your profile page</li></ul>
    <h2>Good to know</h2>
    <ul class="list-check"><li>Opens in the other person's browser: nothing to install.</li><li>Only a link is stored on the device, never your details.</li><li>Transfer it, or disable and replace it if it is lost.</li></ul>
  </div>
</div>
<section class="section alt"><div class="container"><h2>Pairs well with</h2><div class="grid">${others.map((o) => productCard(o, cfg)).join('\n')}</div></div></section>`;
  return layout({ cfg, title: `${p.name} (${p.colour}) | JAMBO`, description: `${p.name}: ${p.summary} Shares your profile with a tap or a scan.`, path: `/products/${p.handle}/`, body, current: p.personalized ? 'custom' : 'shop' });
}

export function notFoundPage({ cfg }) {
  const body = `<section class="section"><div class="container prose"><span class="eyebrow">404</span><h1>That page does not exist</h1><p class="lead">The link may be old or mistyped.</p><a class="btn primary" href="/">Back to home</a></div></section>`;
  return layout({ cfg, title: 'Page not found | JAMBO', description: 'This page could not be found. Try the home page, the shop or the FAQ.', path: '/404.html', body });
}
