# Agent rules (JAMBO)

- This repository belongs to HeyJambo Inc. Never read, modify or copy from Introd, Elloe AI or personal-website repositories.
- **The repository may be public.** Never commit business-sensitive files: financial models, supplier names or quotes, identity or banking details, customer data, AWS account IDs, or credentials. Names of environment variables live in `.env.example`; values never do.
- Report status using the six classes only (README). Never claim Sandbox tested, Production deployed or Production verified without recorded evidence. Documentation is not implementation.
- Never request, print or commit secrets. Never ask for AWS root credentials or access keys: access is by IAM Identity Center and GitHub OIDC.
- Do not purchase, subscribe, register, accept agreements, contact suppliers, publish listings, submit real customer orders, or authorise factory NFC encoding without the founder's written authorisation.
- The tap URL format (ADR-002) is permanent; the claim code never appears in an NFC record, QR code or supplier file.
- Run `npm test`, `node --test scripts/test/*.test.mjs` and `npm --prefix infra test` before proposing a change; run `npm run test:db` when touching SQL.
