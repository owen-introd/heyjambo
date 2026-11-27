# Shopify catalog import (DRAFT)

`products_import.csv` creates the four launch products as **drafts** with **zero inventory** and `deny` oversell policy, so nothing can be sold or published by importing it.

| SKU | Product | Price (indicative, founder approves) |
|---|---|---|
| JMB-CRD-SIG | JAMBO Card - Signature Black | 29.99 |
| JMB-DOT-SIG | JAMBO Dot - Signature Black | 19.99 |
| JMB-BND-SIG | JAMBO Band - Signature Black | 29.99 |
| JMB-CRD-CUS | JAMBO Custom Card | 49.99 |

Status: **Designed. Not imported.** No Shopify store has been verified to exist for this project, so the file has never been loaded into Shopify and the importer's column compatibility is **unverified**. Shopify has changed its CSV template over time; if the importer rejects a header, regenerate the header row from the store's "Export" template and keep the same values.

## Deliberately blank (need real inputs)
- **Variant Grams / weight**: measure the real sample units. Shipping rates and ShipStation weights depend on it. Do not guess.
- **Images**: use only approved brand assets and real product photography. Never a regenerated logo.
- **Barcode**: GTIN/UPC if Amazon or TikTok listings are later wanted (GS1 membership is a separate founder decision).
- **Cost per item**: depends on the supplier quote.

## Not in the CSV (configured in the Shopify admin)
- **Bundle `JMB-BDL-SIG`** (Card + Dot + Band): Shopify Bundles is created in the admin (component inventory is shared). Its price is a founder decision; no price is assumed here.
- **Preorder / waitlist behaviour**: Shopify only stores quantity and policy. The sell mode (in stock, preorder, waitlist) is decided by JAMBO (`packages/domain/src/inventory.js`) from supplier-confirmed inbound stock, and the headless storefront reads it. See ADR-006.
- **Personalization fields** for `JMB-CRD-CUS` (name, business name, title, logo): collected after purchase through the JAMBO intake link, then proofed and approved before production. The standard launch does not wait on this.
- **Ring, Key, Charm, Stand or other families**: out of scope at launch and intentionally absent.

## Before publishing
Founder approval of copy, prices and images; verified weights; Shopify Payments active; tax and shipping profiles configured; a test order placed on a bogus gateway and cancelled. No real customer order is used for testing.
