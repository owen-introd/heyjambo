# Architecture Decision Records

Status "Proposed" means recommended by engineering and not yet approved by the founder. Only the founder can mark a decision Accepted (cost, legal or permanence consequences). Change a status in a pull request that the founder approves.

| ID | Title | Status | Founder approval needed |
|---|---|---|---|
| [ADR-001](ADR-001-shopify-is-the-commerce-backbone.md) | Shopify is the commerce backbone | Proposed (recommended) | Yes - plan purchase |
| [ADR-002](ADR-002-hosted-shopify-storefront-for-launch;-headless-deferred.md) | Hosted Shopify storefront for launch; headless deferred | Proposed - depends on D-1 | Yes - D-1 |
| [ADR-003](ADR-003-systems-of-record-allocation.md) | Systems-of-record allocation | Proposed (accepted with 3 modifications) | No (technical), informed |
| [ADR-004](ADR-004-jambo-core-as-modular-monolith-plus-workers.md) | JAMBO Core as modular monolith plus workers | Proposed | No |
| [ADR-005](ADR-005-postgresql-as-the-transactional-store.md) | PostgreSQL as the transactional store | Proposed (local PostgreSQL 16 schema tested) | Yes - host spend |
| [ADR-006](ADR-006-tap-and-qr-url-permanent-token-only-edge-resolver.md) | Tap and QR URL: permanent, token-only, edge resolver | Proposed - IRREVERSIBLE once chips are encoded | YES - before any chip is encoded |
| [ADR-007](ADR-007-nfc-chip-choice.md) | NFC chip choice | Proposed | Yes - spec to suppliers |
| [ADR-008](ADR-008-claim-model-no-secrets-in-the-public-record.md) | Claim model: no secrets in the public record | Proposed | No |
| [ADR-009](ADR-009-inventory-authority-path.md) | Inventory authority path | Proposed with gate | Yes at gate |
| [ADR-010](ADR-010-primary-shipping-platform-shipstation.md) | Primary shipping platform: ShipStation | Proposed - verify 4 facts first | Yes - trial authorization |
| [ADR-011](ADR-011-fulfillment-sequence.md) | Fulfillment sequence | Proposed | Yes at contract |
| [ADR-012](ADR-012-personalization-post-purchase-intake-proof-approval-determin.md) | Personalization: post-purchase intake, proof approval, deterministic artwork, outsource printing first | Proposed | Yes at print quote |
| [ADR-013](ADR-013-at-least-once-events-with-inbox-outbox-and-idempotent-handle.md) | At-least-once events with inbox, outbox and idempotent handlers | Proposed (implemented locally) | No |
| [ADR-014](ADR-014-repository-new-heyjambo-github-organization-single-monorepo-.md) | Repository: new HeyJambo GitHub organization, single monorepo, PR-based | Proposed | Yes - create org |
| [ADR-015](ADR-015-cloud-cloudflare-edge-plus-one-managed-postgresql-and-one-co.md) | Cloud: Cloudflare edge plus one managed PostgreSQL and one container service; no AWS by default | Proposed - needs approval and pricing verification | Yes - spend |
| [ADR-016](ADR-016-analytics-ga4-plus-platform-pixels-with-shared-event_id;-war.md) | Analytics: GA4 plus platform pixels with shared event_id; warehouse deferred | Proposed | No |
| [ADR-017](ADR-017-email-shopify-transactional-plus-klaviyo-marketing-strictly-.md) | Email: Shopify transactional plus Klaviyo marketing, strictly separated | Proposed | Yes - account |
| [ADR-018](ADR-018-identity-passwordless-accounts-for-profiles;-shopify-custome.md) | Identity: passwordless accounts for profiles; Shopify customer linked by verified email | Proposed | No |
| [ADR-019](ADR-019-preorder-policy-and-ftc-order-rule-compliance.md) | Preorder policy and FTC order-rule compliance | Proposed - counsel check | Yes |
| [ADR-020](ADR-020-channel-sequencing.md) | Channel sequencing | Proposed | Yes |
