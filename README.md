# JAMBO

Monorepo for HeyJambo Inc. commerce, device and profile infrastructure. Private. This repository is separate from, and must never import code from or push to, any Introd or Elloe AI repository.

## Status (honest)

| Class | State |
|---|---|
| Architecture designed | Yes: see `docs/adr` and `docs/architecture`. Full package: the Drive folder "12 - Technology Architecture & Infrastructure" |
| Code implemented | `packages/domain` only, locally tested (64 unit and scenario tests, PostgreSQL 16 suite) |
| Integration configured / Sandbox verified / Production deployed / Production verified | **None** |

## Layout

```
apps/            edge-resolver, core-api, core-worker, portal   (placeholders, not built)
packages/domain  orders, inventory, webhooks, devices, artwork, routing, attribution, simulator + PostgreSQL schema and tests
docs/adr         architecture decision records (all Proposed until the founder approves)
docs/architecture/diagrams   28 Mermaid sources (see the Drive package for rendered copies)
infra/           deployment configuration (empty)
```

## Develop

```bash
npm --prefix packages/domain ci
npm test                  # 64 tests, no network, no secrets
npm run test:db           # needs local PostgreSQL 16 and root (uses runuser -u postgres)
```

## Rules (enforced in review)

1. Branch from `main`, open a pull request, get a review. Nothing is pushed to `main` directly.
2. No secrets, tokens, customer data or production exports in the repository. CI runs a secret scan.
3. Never claim a capability is done beyond its real class: Architecture designed, Code implemented, Integration configured, Sandbox verified, Production deployed, Production verified.
4. No irreversible production change and no purchase or marketplace agreement without the founder's written approval.
5. The tap and QR URL (ADR-006) is permanent once chips are encoded. Do not change its format.
6. No generative model redraws a logo or QR code. Artwork is deterministic.
