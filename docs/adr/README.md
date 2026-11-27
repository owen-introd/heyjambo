# Architecture Decision Records

These seven ADRs implement the founder directives D-1 to D-7. They **replace only the v1 ADRs that conflict with a directive**; the rest of the v1 set (moved to `archive-v1/`) still describes the design. Each new ADR uses the same 13 sections.

Status classes used everywhere: Designed, Implemented (local tests only), Configured, Sandbox tested, Production deployed, Production verified. Documentation is not implementation.

| ADR | Decision | Founder directive | Status |
|---|---|---|---|
| [ADR-001](ADR-001-headless-shopify.md) | Headless Shopify with Shopify-hosted checkout | D-1 | Accepted by founder directive (D-1). Storefront preview built; nothing deployed or connected to a store. |
| [ADR-002](ADR-002-permanent-nfc-qr-urls.md) | Permanent NFC and QR URLs on a dedicated resolver | D-2 | Accepted by founder directive (D-2). Not deployed. Encoding gate CLOSED. |
| [ADR-003](ADR-003-shopify-basic-and-payments.md) | Shopify Basic plan and Shopify Payments | D-3 | Accepted by founder directive (D-3). Nothing configured or verified. |
| [ADR-004](ADR-004-shipstation-and-fulfillment.md) | ShipStation evaluation and Austin-first fulfillment | D-4 | Accepted by founder directive (D-4) as a trial only. Trial not started. |
| [ADR-005](ADR-005-aws-and-credits.md) | AWS as the primary cloud, within existing credits and a $100 monthly ceiling | D-5 | Accepted by founder directive (D-5). No AWS access verified. Nothing deployed. $0 spent by this work. |
| [ADR-006](ADR-006-preorders-and-inventory.md) | Controlled preorders and multi-channel inventory | D-6 | Accepted by founder directive (D-6). Code implemented locally. No supplier commitment exists, so no preorder may open. |
| [ADR-007](ADR-007-github-organization.md) | Dedicated GitHub organization, a single monorepo, and the Free-plan limits | D-7 | Accepted by founder directive (D-7). Organization not created. One conflict needs a founder decision. |

## What happened to the v1 ADRs

Mapped by title. The v1 bodies were **not** re-reviewed line by line, so treat "still valid" as "no conflict found with D-1 to D-7 from the title and the earlier review".

| v1 ADR | Status against the directives |
|---|---|
| 001 Shopify is the commerce backbone | Still valid; extended by ADR-001 |
| 002 Hosted Shopify storefront for launch, headless deferred | **Superseded** by ADR-001 (headless; hosted theme only as fallback) |
| 003 Systems-of-record allocation | Still valid; ownership split restated in ADR-001 |
| 004 Core as a modular monolith plus workers | Still valid; compute on AWS per ADR-005 (Fargate deferred) |
| 005 PostgreSQL as the transactional store | Still valid; RDS PostgreSQL 16 in ADR-005 |
| 006 Tap and QR URL, token-only edge resolver | **Superseded** by ADR-002 (hello.heyjambo.com on AWS, replacing the earlier host and Cloudflare resolver) |
| 007 NFC chip choice | Still valid |
| 008 Claim model, no secrets in the public record | Still valid; extended by ADR-002 |
| 009 Inventory authority path | Still valid; extended by ADR-006 |
| 010 Primary shipping platform ShipStation | **Revised** by ADR-004 (trial only, evaluated) |
| 011 Fulfillment sequence | Still valid; extended by ADR-004 |
| 012 Personalization intake, proof and approval | Still valid |
| 013 At-least-once events, inbox/outbox | Still valid |
| 014 Repository: new HeyJambo GitHub organization, one monorepo | **Superseded** by ADR-007 (adds the Free-plan finding) |
| 015 Cloud: Cloudflare edge plus managed PostgreSQL | **Superseded** by ADR-005 (AWS). DNS alone stays at Cloudflare |
| 016 Analytics | Still valid |
| 017 Email | Still valid |
| 018 Identity: passwordless accounts for profiles | Still valid; Cognito is an open question in ADR-005 |
| 019 Preorder policy and FTC order rule | **Superseded** by ADR-006 |
| 020 Channel sequencing | Still valid |
