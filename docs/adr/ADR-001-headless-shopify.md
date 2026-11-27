# ADR-001: Headless Shopify with Shopify-hosted checkout

**Founder directive:** D-1  
**Status:** Accepted by founder directive (D-1). Storefront preview built; nothing deployed or connected to a store.

## 1. Context

The founder directed (D-1) that HeyJambo keep its existing website, brand and assets and run commerce on Shopify behind a custom front end. Shopify owns catalog, cart, checkout, payments, orders, inventory, discounts, refunds, returns, marketplace integrations and bundles. JAMBO owns identity, NFC, QR, activation, personalization and the creator platform. A Shopify-hosted theme is allowed only as a temporary fallback.

**Update 2026-11-27: the founder confirmed the website is not built yet.** There is nothing to preserve except the approved brand and the assets already in Drive (Brand Kit, Website_Assets), so the front end is a new build and sits on the critical path to the first sale. At the founder's direction a custom storefront was built as a preview in `apps/storefront`, designed from best practice for NFC-card stores and **not copied from any reference site**. It is not deployed and not connected to a store.

## 2. Decision

1. `https://heyjambo.com` is a new custom storefront (`apps/storefront`, a static site to be hosted on AWS). The catalog is committed in the repository and tested against the Shopify import file; the cart lives in the browser; at checkout the site calls the **Shopify Storefront API** (`cartCreate` with variant ids) and sends the buyer to the **Shopify-hosted checkout** through the cart's `checkoutUrl`.
2. Shopify is the system of record for every commerce object listed above. JAMBO never keeps a second copy of an order, price or payment.
3. JAMBO systems (`hello.`, `app.`, `api.`, `admin.`) are separate hostnames that do not sit in the purchase path. A storefront outage must not stop a tap from resolving, and a JAMBO outage must not stop a purchase.
4. A hosted Shopify theme remains the documented fallback if the storefront is not ready when the Shopify store is, or a required sales-channel app proves incompatible. It is temporary and keeps the same SKUs and URLs. Because no website existed and 34 days remained to 2026-12-31 when this was written, **the founder confirms the launch path (FA-036): the custom storefront (built as a preview) or a theme first.**

## 3. Alternatives considered

**A. Shopify-hosted theme only.** Fastest and lowest risk, and every sales-channel app assumes it. Rejected as the end state by the directive; kept as the fallback.
**B. Hydrogen on Oxygen (Shopify's own headless stack).** A sound option for a new build, not evaluated hands-on. Not chosen because a dependency-free static storefront is cheaper to host on AWS and is already built and tested.
**C. Custom checkout.** Not supported on a Basic plan and would put card data in scope. Rejected.
**D. Another commerce platform.** Excluded by the directive.
**E. Build nothing now and launch on a hosted theme.** The fastest route to a first sale and compatible with every channel app. Kept as the fallback.

## 4. Rationale

A custom storefront keeps the brand experience in JAMBO's hands and lets JAMBO build identity, activation and personalization experiences that a theme cannot host cleanly. Shopify-hosted checkout keeps payment card data off JAMBO systems and reuses Shopify's tax, shipping, discount and fraud tooling. Splitting ownership by domain gives each fact exactly one writer.

## 5. Technical consequences

- The storefront (`apps/storefront`) is implemented as a preview: static pages, a browser cart and the checkout hand-off through `packages/storefront-client` (mock-tested only). It has 26 static tests and 9 real-browser tests, ships about 4 KB of gzipped JavaScript, makes no third-party requests, and its LIVE build fails closed until the Shopify domain, token, variant ids and published policies exist.
- Orders reach JAMBO only by Shopify webhooks (HMAC-SHA256 over the raw body), received by `apps/webhook-receiver`, queued in SQS and processed idempotently.
- A headless front end loses theme features: app embeds, theme-based tracking, and any sales-channel app that requires the Online Store channel. Meta, Google and TikTok channel apps must be tested on a development store before they are relied on.
- SEO, sitemaps and analytics are the front end's responsibility. Pages are pre-rendered HTML, so crawlers see full content. Product structured data is added only once prices and availability are approved. No analytics is included until a privacy decision is made.
- Storefront API calls need retry with backoff and a cached catalog fallback so a brief Shopify error does not blank the site.

## 6. Commercial implications

With no existing site there is no relaunch risk to protect, and the storefront is fully under JAMBO's control. The fallback path means a launch date does not depend on headless working perfectly. Marketplace and channel features stay on Shopify's supported rails. Risk: if a key sales-channel app does not support headless, a marketplace may need a hosted-theme storefront alongside.

## 7. Security implications

The Storefront API public token is designed to be used in a browser; the private token and every Admin API token stay server side in Secrets Manager. No card data touches JAMBO systems. Webhooks are rejected unless the HMAC verifies. The front end sets a strict Content-Security-Policy and never embeds an Admin token. Customer accounts stay in Shopify (classic or new accounts) until ADR-002's identity work needs more.

## 8. Estimated costs

No incremental cost over the Shopify plan (ADR-003). Front-end hosting on AWS is small: static or server-rendered hosting is typically a few dollars a month at launch traffic, depending on the final choice (Amplify Hosting, or CloudFront with S3 and Lambda). The preview is already built; the remaining effort is connecting a store, real product photography and policies. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred.

## 9. Dependencies

- Founder: a Shopify store and plan (ADR-003); Storefront and Admin API access through a custom app.
- Founder: the launch-path decision (FA-036) and website content, product photography and policies (FA-037).
- ADR-005 (AWS hosting), ADR-002 (hostname separation), ADR-007 (repository).

## 10. Implementation requirements

1. Founder decision on the launch path (FA-036); source real product photography and approved copy (FA-037). Preserve all brand assets (the logos are hash-locked).
2. Create a Shopify development store and a custom app with least-privilege scopes.
3. Fill `content/shopify-variants.json` from the imported products, set the public Storefront token, and verify the checkout hand-off on a development store.
4. Subscribe webhooks (`orders/create`, `orders/paid`, `orders/cancelled`, `refunds/create`, `inventory_levels/update`) to `https://api.heyjambo.com/v1/webhooks/shopify`.
5. Test each channel app against headless on the dev store before relying on it.
6. Write and rehearse the hosted-theme fallback runbook.

## 11. Acceptance criteria

1. A test order placed on the development store (bogus gateway, never a real customer) appears in the Shopify Admin and produces exactly one message in the webhook inbox, and a replayed or duplicated delivery produces no second order.
2. The storefront renders the four launch SKUs (catalog committed and tested against the import file) and its checkout hand-off works against a development store.
3. Network capture of a full purchase shows no card data sent to any JAMBO hostname.
4. The hosted-theme fallback can be switched on by following the runbook, with the same SKUs.
5. Each channel app the plan depends on is shown to work, or the exception is recorded.

## 12. Current status

**Architecture selected:** yes (founder directive). **Designed:** yes. **Implemented (local tests only):** `apps/storefront` (preview), `packages/storefront-client`, `apps/webhook-receiver`. **Configured:** no. **Sandbox tested:** no, because no Shopify store exists. **Production deployed / verified:** no. The website did not exist before this work (founder confirmed 2026-11-27).

## 13. Outstanding founder actions

- Review the storefront preview and confirm the launch path (FA-036): launch on the custom storefront, or on a Shopify theme first. Approve copy and provide imagery (FA-037).
- Create or confirm the Shopify store (see ADR-003) and share the Storefront token through the secure path in the action register. Never paste tokens into chat.
