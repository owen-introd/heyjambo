# ADR-001: Headless Shopify with Shopify-hosted checkout

**Founder directive:** D-1  
**Status:** Accepted by founder directive (D-1). Implementation not verified.

## 1. Context

The founder directed (D-1) that HeyJambo keep its existing website, brand and assets and run commerce on Shopify behind a custom front end. Shopify owns catalog, cart, checkout, payments, orders, inventory, discounts, refunds, returns, marketplace integrations and bundles. JAMBO owns identity, NFC, QR, activation, personalization and the creator platform. A Shopify-hosted theme is allowed only as a temporary fallback.

The Phase 0 audit could not locate the existing website or its repository from the connected sources, so its framework, hosting and content are unknown. This is the largest unknown in this ADR.

## 2. Decision

1. The public site at `https://heyjambo.com` stays the customer-facing front end. It reads the catalog and manages the cart through the **Shopify Storefront API** (GraphQL: product queries, `cartCreate`, `cartLinesAdd`) and sends the buyer to the **Shopify-hosted checkout** through the cart's `checkoutUrl`.
2. Shopify is the system of record for every commerce object listed above. JAMBO never keeps a second copy of an order, price or payment.
3. JAMBO systems (`hello.`, `app.`, `api.`, `admin.`) are separate hostnames that do not sit in the purchase path. A storefront outage must not stop a tap from resolving, and a JAMBO outage must not stop a purchase.
4. A hosted Shopify theme is the documented fallback if the headless build is not ready or a required sales-channel app proves incompatible. It is temporary and keeps the same SKUs and URLs.

## 3. Alternatives considered

**A. Shopify-hosted theme only.** Fastest and lowest risk, and every sales-channel app assumes it. Rejected as the end state by the directive; kept as the fallback.
**B. Hydrogen on Oxygen (Shopify's own headless stack).** A sound option if the site is rebuilt. Not the default because the directive preserves the existing site and puts hosting on AWS.
**C. Custom checkout.** Not supported on a Basic plan and would put card data in scope. Rejected.
**D. Another commerce platform.** Excluded by the directive.

## 4. Rationale

Headless keeps the brand site and lets JAMBO build identity, activation and personalization experiences that a theme cannot host cleanly. Shopify-hosted checkout keeps payment card data off JAMBO systems and reuses Shopify's tax, shipping, discount and fraud tooling. Splitting ownership by domain gives each fact exactly one writer.

## 5. Technical consequences

- Add a front-end data layer (`packages/storefront-client`, written and mock-tested: catalog, cart, checkout hand-off).
- Orders reach JAMBO only by Shopify webhooks (HMAC-SHA256 over the raw body), received by `apps/webhook-receiver`, queued in SQS and processed idempotently.
- A headless front end loses theme features: app embeds, theme-based tracking, and any sales-channel app that requires the Online Store channel. Meta, Google and TikTok channel apps must be tested on a development store before they are relied on.
- SEO, structured data, sitemaps and analytics become the front end's responsibility. Server-side rendering is required for product pages.
- Storefront API calls need retry with backoff and a cached catalog fallback so a brief Shopify error does not blank the site.

## 6. Commercial implications

Preserves the existing brand and customer-facing site, so there is no relaunch risk to traffic already held. The fallback path means a launch date does not depend on headless working perfectly. Marketplace and channel features stay on Shopify's supported rails. Risk: if a key sales-channel app does not support headless, a marketplace may need a hosted-theme storefront alongside.

## 7. Security implications

The Storefront API public token is designed to be used in a browser; the private token and every Admin API token stay server side in Secrets Manager. No card data touches JAMBO systems. Webhooks are rejected unless the HMAC verifies. The front end sets a strict Content-Security-Policy and never embeds an Admin token. Customer accounts stay in Shopify (classic or new accounts) until ADR-002's identity work needs more.

## 8. Estimated costs

No incremental cost over the Shopify plan (ADR-003). Front-end hosting on AWS is small: static or server-rendered hosting is typically a few dollars a month at launch traffic, depending on the final choice (Amplify Hosting, or CloudFront with S3 and Lambda). Build effort is the real cost. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred.

## 9. Dependencies

- Founder: a Shopify store and plan (ADR-003); Storefront and Admin API access through a custom app.
- Founder: repository or hosting access for the existing website.
- ADR-005 (AWS hosting), ADR-002 (hostname separation), ADR-007 (repository).

## 10. Implementation requirements

1. Audit the existing website: framework, hosting, build, DNS, analytics, content. Preserve all brand assets.
2. Create a Shopify development store and a custom app with least-privilege scopes.
3. Wire the front end to `storefront-client`; render four products; cart; hand-off to checkout.
4. Subscribe webhooks (`orders/create`, `orders/paid`, `orders/cancelled`, `refunds/create`, `inventory_levels/update`) to `https://api.heyjambo.com/v1/webhooks/shopify`.
5. Test each channel app against headless on the dev store before relying on it.
6. Write and rehearse the hosted-theme fallback runbook.

## 11. Acceptance criteria

1. A test order placed on the development store (bogus gateway, never a real customer) appears in the Shopify Admin and produces exactly one message in the webhook inbox, and a replayed or duplicated delivery produces no second order.
2. The front end lists the four launch SKUs from the Storefront API and survives a simulated Storefront API failure with the cached catalog.
3. Network capture of a full purchase shows no card data sent to any JAMBO hostname.
4. The hosted-theme fallback can be switched on by following the runbook, with the same SKUs.
5. Each channel app the plan depends on is shown to work, or the exception is recorded.

## 12. Current status

**Architecture selected:** yes (founder directive). **Designed:** yes. **Implemented (local tests only):** `packages/storefront-client`, `apps/webhook-receiver`. **Configured:** no. **Sandbox tested:** no, because no Shopify store was accessible. **Production deployed / verified:** no. The existing website was not located, so none of it was audited or touched.

## 13. Outstanding founder actions

- Provide the existing website's repository or hosting access, or confirm in writing that none exists.
- Create or confirm the Shopify store (see ADR-003) and share the Storefront token through the secure path in the action register. Never paste tokens into chat.
