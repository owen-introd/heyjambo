# ADR-003: Shopify Basic plan and Shopify Payments

**Founder directive:** D-3  
**Status:** Accepted by founder directive (D-3). Nothing configured or verified.

## 1. Context

The founder directed (D-3) a Shopify **Basic** plan (ordinary price $39 a month, with introductory pricing where eligible), Shopify Payments, US and USD, an Austin location, the Card, Dot and Band catalog, SKUs, inventory, shipping profiles, tax, notifications, policies and bundles. No plan upgrade without approval. Sensitive Payments verification is the founder's to complete.

No Shopify store for HeyJambo could be inspected from the connected sources, so nothing here has been observed.

## 2. Decision

1. Run on the Basic plan. Do not upgrade without written approval.
2. Use Shopify Payments for the United States in USD. Enable test mode for checkout tests.
3. Configure one location, Austin, with tracked inventory.
4. Catalog: Card `JMB-CRD-SIG`, Dot `JMB-DOT-SIG`, Band `JMB-BND-SIG`, Custom Card `JMB-CRD-CUS`; bundle `JMB-BDL-SIG` created in the Shopify admin. Signature Black first. No Ring, Key, Charm, Stand or other family at launch.
5. Indicative prices: Card $29.99, Dot $19.99, Band $29.99, Custom Card $49.99. The founder approves prices before publishing.
6. Prepare, not publish: product import file, shipping profile table, tax settings checklist, and an outline of the policy decisions (return window, who pays return shipping, preorder cancellation, personalised-item terms). **Legal policy text is not written by engineering**: it comes from Shopify's generated starter policies and counsel's review.

## 3. Alternatives considered

**A. Grow or Advanced plan.** Lower processing rates and more staff seats. Revisit when volume makes the saving exceed the plan difference or more staff seats are needed. Not now.
**B. Starter plan.** For social selling, not a full storefront. Unsuitable for the headless build.
**C. Third-party payment gateway.** Shopify may add a per-transaction fee when Shopify Payments is not used, and loses integrated payouts and disputes handling. Not chosen.

## 4. Rationale

Basic gives full checkout, the Admin and Storefront APIs and webhooks at the lowest committed cost, and matches the budget. Shopify Payments avoids the extra gateway fee and keeps payouts, disputes and reporting in one place. A single US location keeps inventory simple for the Austin launch.

## 5. Technical consequences

- Webhooks and the Admin API are available on Basic. A custom app with least-privilege scopes issues the tokens.
- Basic has a limited number of staff accounts. The multi-operator fulfillment plan (ADR-004) must fit within it, which is to be checked in the store.
- Shopify Bundles keeps component inventory in step with the bundle's sales.
- Custom Card personalization data is collected after purchase through a JAMBO intake link, so no checkout customisation is needed.

## 6. Commercial implications

Lowest fixed cost to start. Processing fees, chargebacks and payout timing are the main variable costs and are modelled in the cost model (assumptions flagged unverified). Basic limits discount and reporting features. The plan can be upgraded the day a limit costs more than the upgrade.

## 7. Security implications

Staff accounts use multi-factor authentication. Custom app scopes are limited to what each function needs. Tokens live in Secrets Manager, never in the repository or the browser. Payments verification documents go directly to Shopify, never through this project.

## 8. Estimated costs

$39 a month for the plan (introductory pricing, where eligible, is lower). Payment processing is a per-transaction percentage plus a fixed fee, with chargeback fees on disputes. Shopify Bundles is a Shopify app (cost to be confirmed at install). All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred. The pricing page is https://www.shopify.com/pricing.

## 9. Dependencies

- Founder: create the store, choose the plan, complete Payments verification.
- Legal and tax inputs: business entity details, EIN, bank account, addresses, sales tax registration status, policies.
- Supplier weights and dimensions for shipping rates.

## 10. Implementation requirements

1. Founder creates the store and selects Basic (account creation and any agreement acceptance are the founder's).
2. Complete Payments verification through the provider.
3. Import the draft product file; set weights, images and cost per item from real inputs.
4. Configure the Austin location, shipping profiles, tax and notification templates; load policies only after counsel's review.
5. Create the bundle in the admin.
6. Create a custom app, set scopes, store tokens in Secrets Manager.

## 11. Acceptance criteria

1. Payments shows as active in the Shopify admin (founder supplies a screenshot as evidence).
2. A test-mode order completes, is fulfilled in a test and then cancelled. No real customer order is used.
3. Four products exist as drafts with the agreed SKUs, prices and zero stock; the bundle decrements components.
4. Shipping rates and tax are correct for a sample Texas and a sample out-of-state address.
5. Policies are published only after the founder approves them.

## 12. Current status

**Architecture selected:** yes. **Designed:** yes. **Prepared (not imported):** `docs/shopify/products_import.csv` (four draft products, zero stock) with tests tying it to the seed catalog. **Configured:** no. **Sandbox tested:** no. **Production deployed / verified:** no. The importer's column compatibility is unverified because no store was available.

## 13. Outstanding founder actions

- Create the Shopify store and confirm the Basic plan (link: https://www.shopify.com/pricing).
- Complete Shopify Payments verification (guide: https://help.shopify.com/en/manual/payments/shopify-payments/onboarding/account-setup). Identity and banking details go only to Shopify.
- Approve prices, policies and product copy before anything is published.
