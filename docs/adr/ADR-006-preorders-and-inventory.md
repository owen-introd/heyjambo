# ADR-006: Controlled preorders and multi-channel inventory

**Founder directive:** D-6  
**Status:** Accepted by founder directive (D-6). Code implemented locally. No supplier commitment exists, so no preorder may open.

## 1. Context

The founder directed (D-6) controlled preorders on HeyJambo.com based on confirmed manufacturing and inbound commitments, never arbitrary dates. Inventory has defined statuses. Waitlist registrations are not sales, and paid preorders are reported separately. Amazon and TikTok receive only physically available inventory. The system must prevent overselling through channel allocations, buffers, component bundles, reconciliation and alerts. The initial target is 200 units each of Card, Dot and Band, fulfilled from Austin.

US shipping-time promises are regulated (the FTC Mail, Internet, or Telephone Order Merchandise Rule). The preorder copy and delay-notice policy need review by counsel before launch. This ADR is not legal advice.

## 2. Decision

1. **Statuses:** in stock, reserved, confirmed inbound, preorder, waitlist, out of stock, damaged, under quality inspection.
2. **Available to promise (ATP)** = on hand minus reserved minus safety stock. Damaged and quarantined units are excluded.
3. **Preorder capacity** = supplier-confirmed inbound units minus open preorders. A preorder date is the supplier-confirmed date plus a buffer. No supplier commitment, no preorder.
4. **Commitments (proposed, for the founder's approval):** in-stock items ship in 1 to 2 business days; a personalised card ships 3 to 5 business days after artwork approval; a preorder ships on its supplier-backed date.
5. **Channels.** Preorders are Shopify only. Amazon and TikTok are offered ATP less their allocation and buffer, never inbound or preorder stock.
6. **Waitlist** records interest and promises nothing. **Reporting** shows paid preorders separately from stock sales.
7. **Bundles** are built from components, so a Signature Collection sale reserves one Card, one Dot and one Band.
8. **No oversell** is enforced in the database: a reservation is a transaction that holds the SKU's lock and a constraint rejects reserved quantity above on hand.

## 3. Alternatives considered

**A. Shopify's "continue selling when out of stock".** Simple, but it permits unlimited oversell and promises no date. Rejected.
**B. Preorder app or selling plans.** A valid way to present a preorder in Shopify. To be evaluated as the display layer. It cannot decide marketplace allocations, so JAMBO owns the eligibility logic.
**C. No preorders.** Safest, but loses demand between sell-out and restock.
**D. One shared pool with no buffer.** The marketplace race condition that causes oversell. Rejected.

## 4. Rationale

Tying every promise to a supplier-confirmed quantity and date keeps the business on the right side of delivery commitments and customer trust. Keeping marketplaces on physical stock protects seller metrics, which are harder to repair than a Shopify customer's disappointment. Database-level enforcement means a software bug or a race cannot create a sale that cannot be shipped.

## 5. Technical consequences

- **One writer per fact (resolves a tension between D-1 and D-6).** D-1 makes Shopify the owner of inventory, while D-6 needs JAMBO-computed allocations. The split is: **Shopify owns physical on-hand quantity at the Austin location**, adjusted when the warehouse counts, receives or ships. **JAMBO owns what Shopify cannot hold**: supplier-confirmed inbound, preorder caps and open preorders, waitlist, damaged and under-inspection classification, safety stock, and the per-channel allocation and buffer. JAMBO mirrors Shopify's on-hand through webhooks, derives ATP, and pushes channel quantities outward. Damaged and quarantine changes are written to Shopify as reason-coded adjustments by JAMBO, the only other writer. If the two disagree, Shopify's on-hand wins and JAMBO raises a drift alert for a person. **The founder should confirm this split**, because it decides which system a stock count is entered into.
- Implemented in the domain package (`inventory.js`) and PostgreSQL (`001_schema.sql`, `003_seed_catalog.sql`): ledger, reservations, preorders, waitlist, alerts.
- The reconcile job runs every 15 minutes through EventBridge, comparing Shopify, marketplace and JAMBO quantities and raising an alert on drift.
- Concurrency tests run real parallel sessions (pgbench) against the reservation path and a preorder-cap path.
- Provider rate limits (a 429) back off the whole provider, not one message, so retries do not stampede.

## 6. Commercial implications

Captures demand during a stock gap with a dated promise. The preorder revenue is reportable apart from sales, which matters for the $10,000 net-product-sales target. Payment-capture timing (at checkout, or at shipping) and the cancel-and-refund path if a date slips are proposals that need counsel and founder approval. Marketplace listings are published only when stock physically exists.

## 7. Security implications

Inventory writes are audited with actor and reason. Manual adjustments need an operator role. A reservation cannot be forged from the public API. Reconciliation alerts surface tampering or drift.

## 8. Estimated costs

No extra infrastructure beyond the platform database in ADR-005. Safety stock and a damaged-units allowance tie up working capital, modelled in the cost model. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred.

## 9. Dependencies

- Supplier quotation, minimum order quantity, confirmed quantities and dated commitments (none exist in the files reviewed).
- Founder confirmation of the inventory system-of-record split above.
- Shopify inventory location and the bundle configuration (ADR-003).
- ShipStation SKU barcodes (ADR-004).
- Counsel review of the preorder and delay-notice wording.

## 10. Implementation requirements

1. Record each supplier commitment (quantity, date, document) before any preorder can be opened. The system refuses otherwise.
2. Set per-channel allocations and buffers with the founder.
3. Build the Shopify display layer and the marketplace feeds that publish ATP only.
4. Enable the 15-minute reconcile and its alerts.
5. Write the preorder policy and the delay-notice procedure.

## 11. Acceptance criteria

1. The concurrency tests show no oversell under parallel reservations, and the preorder cap holds under parallel preorders.
2. A channel feed never contains inbound, preorder, damaged or quarantined units.
3. A preorder cannot be opened without a recorded supplier commitment.
4. The sales report separates paid preorders from stock sales, and the waitlist from both.
5. A drift between Shopify and JAMBO quantities raises an alert within 15 minutes.

## 12. Current status

**Architecture selected:** yes. **Designed:** yes. **Implemented (local tests only):** the inventory model, SQL and unit, scenario and concurrency tests. **Configured:** no. **Sandbox tested:** no. **Production deployed / verified:** no. The shipping commitments in this ADR are proposals and are not published anywhere.

## 13. Outstanding founder actions

- Provide supplier quotes, the confirmed quantities and the dated commitments. Until then no preorder can open.
- Approve, change or reject the proposed shipping commitments.
- Approve the preorder policy wording after counsel's review.
