# ADR-004: ShipStation evaluation and Austin-first fulfillment

**Founder directive:** D-4  
**Status:** Accepted by founder directive (D-4) as a trial only. Trial not started.

## 1. Context

The founder directed (D-4) a ShipStation **free trial only**, evaluated against Shopify, Amazon, TikTok, USPS and UPS, with Austin local fulfillment first and a path toward staff, a 3PL, FBA and MCF. Marketplace orders must never be imported or fulfilled twice. No paid conversion without approval.

## 2. Decision

1. Start the free trial only. Do not convert to a paid plan without written approval.
2. **One ingestion path per channel.** Recommended hub-and-spoke: marketplaces feed **Shopify**, and ShipStation connects to Shopify only. Tracking flows ShipStation to Shopify and from Shopify to the marketplace. This is a hypothesis the trial must confirm, because the alternative (direct connections to each marketplace) risks double import.
3. Every order has a dedupe key of channel plus channel order id, enforced in JAMBO's order table, so a re-import cannot create a second fulfillment.
4. Austin process: batch import, batch pick by barcode (the `JMB-` SKU), packaging rules per SKU, labels, tracking sync, a daily USPS manifest, an exceptions queue, return labels and at least two concurrent operators.
5. Growth path, in order: owner fulfilment, hired staff, a 3PL, then Amazon FBA and Multi-Channel Fulfillment, each only on a trigger from the capacity simulator.

## 3. Alternatives considered

**A. Shopify Shipping only.** Cheapest and built in, but weak multi-channel batching.
**B. Pirate Ship.** Low cost for USPS and UPS labels, no multi-channel automation.
**C. Veeqo or Shippo.** Credible alternatives to benchmark during the trial.
**D. A 3PL from day one.** Removes the local workload but adds cost and loses control before volume is proven.

## 4. Rationale

At the launch target of a few hundred units, a single operator with a good batching tool is the cheapest path and gives direct control of quality for NFC cards. The trial costs nothing and answers the real question: does it ingest, dedupe and sync tracking cleanly across the three channels.

## 5. Technical consequences

- Webhook and polling imports must be idempotent. The JAMBO order table is the audit trail, and ShipStation is treated as an executor, not a record.
- Barcode picking needs scannable labels on stock bins. The capacity simulator (`packages/domain/src/simulator.js`) sizes staff and overflow.
- Carrier rates depend on real package weights, which are unknown until samples exist.

## 6. Commercial implications

Keeps fulfilment cost near postage plus labour at launch. Failing to hand tracking to marketplaces on time harms seller metrics, so tracking sync is a launch gate. A 3PL or FBA is added when the simulator shows a backlog the founder is not willing to carry.

## 7. Security implications

API keys are created per integration, scoped narrowly and stored in Secrets Manager. Operator accounts use MFA. Customer addresses are personal data: they are not copied into logs, and exports are access controlled.

## 8. Estimated costs

Trial: $0. Paid ShipStation plans are tiered by shipment volume (see https://www.shipstation.com/pricing). The cost model assumes a plan and marks it unverified. Postage and packaging are modelled per order. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred.

## 9. Dependencies

- Founder: start the trial (account creation and agreements are theirs); connect Shopify, Amazon, TikTok, USPS and UPS accounts.
- Shopify store (ADR-003) and marketplace seller accounts for end-to-end tests.
- Packaging and scale hardware decisions (no purchases made by this work).

## 10. Implementation requirements

1. Start the trial, connect Shopify first.
2. Define the order-ingestion rule per channel and write it down before connecting a second channel.
3. Configure batch import, barcode picking, packaging rules, labels, tracking sync, manifests, exception tags and return labels.
4. Run 20 test orders from a development store through the full flow, then repeat with a marketplace sandbox where one exists.
5. Time a real pack of 20 units to calibrate the simulator's minutes per order.

## 11. Acceptance criteria

1. Zero duplicate imports and zero double fulfilments across 20 test orders and a deliberate re-import.
2. Tracking reaches Shopify and the marketplace within the agreed delay.
3. Two operators process a batch at once without conflicts.
4. A return label is generated and the return is received into inventory.
5. The evaluation records cost per label and a recommendation, with no paid conversion.

## 12. Current status

**Architecture selected:** yes (trial). **Designed:** yes. **Implemented (local tests only):** the capacity simulator and its tests. **Configured:** no. **Sandbox tested:** no, trial not started. **Production deployed / verified:** no.

## 13. Outstanding founder actions

- Start the free trial at https://www.shipstation.com/start-a-free-trial/ and connect the channels.
- Do not convert to a paid plan without approving the cost first (the register records the decision).
