# JAMBO

HeyJambo Inc. platform: permanent NFC and QR resolution, device lifecycle, inventory and preorders, and the integration layer around a headless Shopify store.

> **This repository is currently PUBLIC** and lives under a personal-organisation account. The intended home is a private repository in a dedicated `heyjambo` GitHub organization (see `docs/adr/ADR-007-github-organization.md`). Until it is moved, **never commit financial, supplier, customer, identity or credential material here.** Code, tests, infrastructure definitions and architecture decisions only.

## Status (honest)

| Class | State |
|---|---|
| Designed | Yes. Seven ADRs in `docs/adr`, diagrams in `docs/architecture` |
| Implemented (local tests only) | Domain logic, permanent resolver, webhook receiver, storefront client, storefront preview site, SQL schema, AWS CDK stacks |
| Configured | **None.** No Shopify, ShipStation, AWS, DNS or marketplace account was accessible |
| Sandbox tested / Production deployed / Production verified | **None.** Nothing is deployed. No AWS resource exists. No chip has been encoded |

## Layout

```
apps/edge-resolver      hello.heyjambo.com resolver (CloudFront -> API Gateway -> Lambda -> DynamoDB)
apps/webhook-receiver   api.heyjambo.com webhook intake (verify HMAC, enqueue to SQS, acknowledge fast)
apps/storefront         HeyJambo.com storefront (static, brand-token driven; PREVIEW only, not deployed)
apps/core-api, core-worker, portal   not built (placeholders)
packages/domain         tokens, device lifecycle, orders, inventory and preorders, webhooks, artwork, simulator, PostgreSQL schema and tests
packages/storefront-client   headless Shopify Storefront API client (mock-tested only)
infra                   AWS CDK (JavaScript): foundation, certificates, resolver, platform stacks
brand                   SHA-256 hash lock for the approved logos (hashes only, no logo files)
docs                    ADRs, diagrams, Shopify import draft
scripts                 Lambda bundler, brand verifier and tests
```

## Develop

```bash
npm ci && npm --prefix packages/domain ci
npm test                         # unit and scenario tests, no network, no secrets
node --test scripts/test/*.test.mjs   # brand hash lock and Shopify catalog consistency
npm run test:db                  # needs local PostgreSQL 16 (uses runuser -u postgres)
npm --prefix infra ci && npm run build:lambdas && npm --prefix infra test   # offline infrastructure assertions
npm run synth                    # synthesize every CloudFormation template locally (no AWS account needed)
```

## Rules

1. Branch from `main`, open a pull request, get a review. Do not push to `main` directly. (Enforcement depends on the GitHub plan: see ADR-007.)
2. No secrets, tokens, customer data or exports in the repository. CI scans the full history.
3. Report status with the six classes only. Never claim more than the evidence shows.
4. No irreversible production change, purchase, agreement or marketplace listing without the founder's written approval.
5. The tap and QR URL format is permanent (ADR-002). Old tokens must always resolve.
6. A logo is never redrawn or regenerated. `node scripts/verify-brand.mjs` enforces the approved hashes.
7. No JAMBO code in Introd or Elloe AI repositories.
