# ADR-006 Tap and QR URL: permanent, token-only, edge resolver

**Status:** Proposed - IRREVERSIBLE once chips are encoded

## Decision
https://<host>/t/<public-token>. Recommended host: hello.heyjambo.com if Shopify serves the apex; heyjambo.com apex only if JAMBO controls the apex edge. Token is 26 characters, no personal data, checksum

## Alternatives considered
Short third-party domain; custom URL scheme; token in query string

## Consequences and tradeoffs
Permanent URL on every chip and card; subdomain keeps resolver independent of Shopify; custom schemes fail on iPhone background tag reading

**Founder approval needed:** YES - before any chip is encoded
