# JAMBO commerce core — reference implementation

**Status: Code implemented and locally tested. Not deployed. Not connected to Shopify, Amazon, TikTok, Meta, any cloud account or any production system.**
It lives outside every Introd/Elloe AI repository. Move it into the (not yet existing) JAMBO repository once the founder creates one (see ADR-014).

## What is here

| Path | What it does | Tested how |
|---|---|---|
| `src/orders.js` | Canonical order model, 20-state machine with guards, idempotent ingest, split shipments, Shopify payload normaliser | 8 unit tests |
| `src/inventory.js` | ATP, bundle component deduction, atomic reservation, channel caps, quarantine/inspection, cycle-count reconciliation | 8 unit tests |
| `src/webhooks.js` | Shopify HMAC verify, timestamped HMAC, inbox de-duplication, outbox with exponential backoff, DLQ, replay | 7 unit tests (HMAC cross-checked against `openssl`) |
| `src/nfc.js` | Public device token, tag-URL safety gate, NDEF URI/TLV builder, device lifecycle, claim codes, returned-device reset, supplier manifest, provisioning reconciliation, AES-CMAC (RFC 4493 vectors), tap replay guard | 10 unit tests |
| `src/artwork.js` | Deterministic card SVG, hash-locked logo, deterministic QR, immutable artwork versions | 7 unit tests (QR decoded back with independent `jsQR`) |
| `src/simulator.js` | Viral-demand / capacity simulator, outsource triggers, cost compare | 8 unit tests |
| `src/resolver.js` | Tap/QR resolver (fail-soft, no PII, unknown == invalid) | covered by scenario tests 11-12 |
| `src/router.js`, `src/attribution.js` | Fulfillment routing engine; purchase-event de-dup and creator attribution | 7 unit tests |
| `sql/001_schema.sql`, `sql/002_order_transitions.sql` | PostgreSQL 16 schema, reservation functions, triggers, outbox claim (transition table is generated from `src/orders.js`) | executed on local PostgreSQL 16.15; functional + 3 `pgbench` concurrency tests |

## Run

```bash
npm install
npm test            # 64 unit and component-scenario tests, no network, no secrets
npm run test:db     # needs a local PostgreSQL 16 and root (uses runuser -u postgres)
npm run simulate    # capacity scenarios as JSON
```

## What this does NOT prove

- Nothing here has talked to a real Shopify store, marketplace, supplier, printer, carrier or NFC chip.
- Amazon and TikTok order adapters are **not written**: their current payload schemas were not verified (Amazon Orders API v0 is deprecated; v2026-01-01 is the target). The canonical validator is ready for them.
- NTAG 424 DNA secure-message (SDM/SUN) session-key derivation (NXP AN12196) is **not implemented**; only AES-CMAC (RFC 4493, vector-tested) and the replay guard exist.
- Simulator defaults (minutes per order, efficiency, labour rate) are **assumptions**, not measurements.
- The sample card uses a **placeholder logo slot**. The real approved JAMBO logo is never redrawn, only embedded byte-for-byte after a hash check.

See `TEST_REPORT.md` for results and for exactly which of the 14 mandatory scenarios were (and were not) executed.
