# apps/edge-resolver

Permanent resolver for `https://hello.heyjambo.com` (ADR-002).

**Status: Implemented (local tests only). Not deployed.** `hello.heyjambo.com` does not point here. No chip has been encoded.

Routes: `GET /t/{token}` (NFC), `/q/{token}` (QR), `/activate`, `/u/{username}`, `/hello`, `/lost`, `/paused`, `/revoked`, `/healthz`. Reads only its own DynamoDB route table; independent of Shopify and of the Core database; fails soft.

`npm test` runs the handler tests. `npm run build` bundles `dist/index.mjs` for the CDK stack.
