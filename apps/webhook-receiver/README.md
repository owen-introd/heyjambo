# apps/webhook-receiver

Durable webhook intake for `https://api.heyjambo.com/v1/webhooks/{provider}`.

**Status: Implemented (local tests only). Not deployed. Not verified against a live Shopify store.**

Verifies the provider HMAC over the raw body, writes the message to the SQS webhook inbox and acknowledges quickly. Processing is idempotent and happens elsewhere (queue, then worker). The signing secret is read from Secrets Manager by ARN and is never in the repository.
