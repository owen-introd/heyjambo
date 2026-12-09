# apps/core-worker

Webhook queue worker (BL-04). Consumes the SQS queue filled by `apps/webhook-receiver`.

**Status: implemented, locally tested with synthetic payloads. Not deployed. Not connected to a live Shopify store.**

What it does (Shopify topics `orders/create`, `orders/paid`, `orders/cancelled`, `refunds/create`, `inventory_levels/update`):
- dedupes on `(provider, deliveryId)` and keeps handlers idempotent, so at-least-once delivery is safe;
- mirrors orders into the canonical order model and its state machine (out-of-order webhooks are handled);
- records refunds and moves an order to `refund_pending` when it is refunded in full;
- mirrors Shopify inventory levels (a stale update never overwrites a newer one);
- reports failed messages individually (`ReportBatchItemFailures`); permanent problems (unmapped SKU, bad payload, cancel after ship) become
  exception records plus an `order_exception` log line that an alarm watches, instead of retrying forever.

What it does not do: stock reservation (the SQL `reserve_order_line()` function in the Core database is the authority and is not deployed),
fetching oversize payloads from the Admin API, or any non-Shopify provider.
