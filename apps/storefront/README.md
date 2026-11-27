# apps/storefront

The HeyJambo.com storefront: a static, accessible, fast site in the approved JAMBO palette (black, red, green and white), with a cart that hands off to Shopify-hosted checkout.

**Status: Implemented (local tests only). PREVIEW ONLY. Not deployed, not connected to any Shopify store, not published.** The website did not exist before this (founder confirmed 2026-11-27).

## How it was designed (and what was deliberately not copied)

The brief was a store in the style of dotcards.net, in our colours. Only the top of that page could be read, so this follows established best practice for an NFC-card store (clear lineup, cart drawer, colour variants, cross-sell, FAQ) and **copies none of their content**: no text, photography, logo or code. Two of their tactics are intentionally **not** used: a countdown timer (fake urgency is deceptive unless it is a real deadline) and struck-through "was" prices (there is no real prior price). A test fails the build if urgency, invented proof or unapproved shipping promises appear.

The palette is the founder-approved set in `brand/jambo.tokens.json`. The CSS can contain no other colour (tested). No national flag or emblem imagery is used: palette only. The approved logo files are byte-identical copies, hash-checked against `brand/approved-logos.json`, and are never redrawn.

## Commands

```bash
npm --prefix apps/storefront ci
npm --prefix apps/storefront test            # build + 26 static tests (no browser needed; runs in CI)
npm --prefix apps/storefront run test:browser # 9 real-browser tests (needs Chromium; not in CI)
npm --prefix apps/storefront run preview      # http://127.0.0.1:4173
```

## Modes

| Mode | Behaviour |
|---|---|
| `preview` (default) | `noindex` on every page, `robots.txt` disallows all, banner shown, cart works locally, checkout is disabled and says why, no shop details are shipped to the browser |
| `live` (`SITE_MODE=live`) | Builds **only** if the Shopify domain, the public Storefront token, a Shopify variant id for every SKU (`content/shopify-variants.json`) and published policies (`policiesPublished`) all exist. Otherwise the build fails and leaves the previous output untouched |

## Before this can go live (each is a founder or provider action)

1. A Shopify store and a development-store test of the client (FA-011). The variant mapping file is empty until products are imported.
2. Prices, copy and policies approved (FA-013, FA-018). Policy pages are not written by engineering. The footer shows none until `policiesPublished` is true.
3. Real product photography from approved samples (none exists; pages say "Product photography coming" instead of showing invented images).
4. Dispatch times approved (FA-018). `publishShippingCommitments` is false, so no shipping promise is shown. A free-shipping progress bar exists but stays hidden until a threshold is approved.
5. Hosting and DNS for `heyjambo.com` (FA-008): S3 with CloudFront, a response-headers policy (HSTS and the CSP already in each page's meta), and caching of the hashed assets. **Not yet defined in the CDK stacks.**
6. A support contact (`supportEmail`) once an official address is confirmed.

## Claims to confirm before publishing

Each statement on the site must be true when it goes live. They describe the designed system, which is not deployed yet.

| Claim | Depends on |
|---|---|
| The other person needs no app | Sample cards read on 2+ iPhones and 2+ Androids (encoding gate) |
| Only a link is stored on the device | Provisioning writes the URI only (tested in the domain package) |
| Change what the page shows; transfer; disable and replace | Resolver and activation deployed (ADR-002) |
| Activation code in the box | Packaging includes the printed claim card |
| Personalization preview, proof and approval before printing | Phase 7 workflow |

## Known gaps

No waitlist or email capture (there is no backend for it, and a form that goes nowhere would mislead). No analytics (none is added without a privacy decision). The Shopify client is tested against mocks only. Fonts (Montserrat, Inter) are self-hosted under the SIL Open Font License through the `@fontsource-variable` packages.
