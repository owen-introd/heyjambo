# January 2027 launch: what is built, what is pending, and the gates

Prepared 2026-12-09. Status classes: Designed, Implemented (local tests only), Configured, Sandbox tested, Production deployed, Production verified.
**Nothing is deployed or configured yet. No Shopify store, AWS resource, DNS record, supplier order or encoded chip has been verified to exist.**

## Bottom line

- The code that can be written without accounts is now largely written and tested locally. What stands between today and a January launch is mostly
  **founder-side actions and physical goods**, not code.
- The date is set by **supplier-confirmed stock**, not by engineering. Without a written ship date and quantity there is nothing to sell and nothing
  to encode. The honest launch modes are (A) sell in-stock units, (B) controlled preorder against a supplier-confirmed date, (C) waitlist only.
- One product gap remains in the code: **a customer who taps a card has nowhere to activate it** (the customer portal, BL-14, is not built).
  Until it is, taps can show the generic welcome page, and profiles can be set up by hand for the first customers with the route loader.
- The $10,000-by-2026-12-31 objective cannot be confirmed: there is no stock, no supplier date and no verified payments, and 22 days remain.

## Engineering status

| Area | Backlog | Status class | Notes |
|---|---|---|---|
| Resolver (tap, QR, profile, health) | done earlier | Implemented (local tests) | CDK synthesised and linted, never deployed |
| Webhook intake | done earlier | Implemented | Verifies Shopify HMAC, enqueues, acknowledges |
| **Queue worker** | BL-04 | Implemented (local tests) | New. Dedupe, out-of-order safe, refunds, inventory mirror, exception alarm. No stock reservation (see below) |
| **Route loader** | BL-03 | Implemented (local tests) | New. `scripts/provision.mjs load`, dry-run by default, refuses to revive revoked devices |
| **Provisioning CLI** | BL-13 | Implemented (local tests) | New. Batch, supplier manifest (no secrets), claim codes (secret, mode 0600), strict read-back reconcile |
| **Waitlist** | BL-33 | Implemented (local tests) | New. Consent, dedupe, honeypot, CORS allowlist, IP cap, write-only IAM. **No form on the site yet** (needs approved privacy policy and consent text) |
| **Storefront hosting** | BL-31 | Implemented (synth, lint) | New. S3 + CloudFront, opt-in only (`-c storefront=true`) because heyjambo.com points at Shopify today |
| **Synthetic check** | BL-05 | Implemented (local tests; synth, lint) | New. Opt-in (`-c syntheticCheck=true`) once the hello DNS record exists |
| Storefront preview | done earlier | Implemented | Preview mode; fails closed until Shopify, variants and policies exist |
| Pin Actions by SHA | BL-07 | Tooling only | `scripts/pin-actions.mjs --apply` needs access to the action repositories |

Test counts at commit `193934f`: package tests 170, infrastructure tests 29, script tests 13, plus 9 browser tests that are not run in CI.

### Not built, and whether January needs it

| Item | Backlog | Needed for January? | Why |
|---|---|---|---|
| Customer portal: claim, profile editor | BL-14 | **Yes for the "change your page" promise**; no for selling | Without it, hand-create the first profiles with the route loader (small numbers only) or do not make the promise yet. Needs an auth decision and a sender domain (FA-029) |
| Stock reservation in the Core database | part of BL-25 | No | Shopify inventory is the sellable-stock authority at launch (decision D-6); the worker mirrors it |
| Ops console | BL-18 | No | Shopify admin and ShipStation cover the first orders |
| Reconcile job (Shopify vs mirror) | BL-20 | Recommended | Drift detection; build after the store exists |
| Personalization intake and proof | BL-23 | **Hold Custom Card** | Without a proof flow, do not launch the $49.99 Custom Card in January |
| Marketplace connectors | BL-21, BL-22 | No | After Shopify is stable and accounts exist |
| Privacy-first analytics | BL-34 | Optional | Needs a privacy decision |
| Core API | BL-25 | No | Post-launch |

## Launch gates (all must be true; owners in brackets)

| # | Gate | Evidence | Depends on |
|---|---|---|---|
| G1 | Shopify store on the approved plan, payments active, bank verified | Admin screenshot; test payment in Shopify's test mode, then test mode OFF | FA-011, FA-012, FA-019 |
| G2 | Products live with approved prices, photos, weights; no "coming soon" placeholders | Published product pages | FA-013, FA-015 (samples for photos), FA-037 |
| G3 | Policies published; shipping rates entered; tax settings confirmed | Policy URLs; tax registration status | FA-018, FA-026, FA-013 |
| G4 | heyjambo.com live over HTTPS on the chosen launch path | Browser check of apex and www | FA-036, DNS |
| G5 | Supplier-confirmed quantity and dated ship commitment per SKU (or physical stock on hand) | Supplier's written confirmation | FA-015, FA-016, FA-017 |
| G6 | AWS staging deployed and tested: resolver, webhooks, worker, synthetic check | Smoke test output; alarms visible | FA-004, FA-005, FA-008, BL-01, BL-02 |
| G7 | **Encoding gate signed off**: samples read on 2+ iPhones and 2+ Androids; resolver live; URL contract frozen | Signed checklist; read-test results | FA-009, FA-010, BL-15 |
| G8 | First order end to end on a test product: Shopify to webhook to worker to mirror; refund and cancel paths | Worker logs; mirror records | BL-08, BL-09, BL-10 |
| G9 | Fulfilment dry run: 20 test orders through ShipStation (trial), Austin local first | Evaluation record | FA-020, FA-021, BL-16 |
| G10 | Production deploy approved; budget alerts at $50, $75, $100 confirmed; restore drill done | Foundation stack output; drill record | FA-035, BL-27 |

A gate that is not met means that part of the launch is cut, not faked: no stock means waitlist only; no policies means no checkout; no encoding gate means no chip is encoded.

## Backward plan (targets, not promises; supplier dates will move it)

| By | What must be done | Owner |
|---|---|---|
| Wed Dec 16 | Store, payments verification started, domain connected; samples ordered with a written lead time; AWS access granted; Cloudflare DNS records added; policies drafted for counsel | Founder |
| Wed Dec 23 | Staging deployed and smoke-tested; products imported to a development store; storefront or theme connected; worker proven against real Shopify webhooks | Engineering, Founder |
| Mon Jan 4 | Samples in hand; read tests done; encoding gate decision; copy, prices and photos approved | Founder |
| Mon Jan 11 | **Go / no-go review** against gates G1 to G10; production deploy approved; first purchase order placed if not already | Founder |
| Tue Jan 19 (earliest) | Soft launch in the mode the gates allow (A, B or C) | Founder |

The plan assumes the supplier's production and freight time fits. Typical card manufacturing plus express freight can take several weeks; this is
**unverified** and must be replaced by the supplier's written dates (FA-017). If the first units cannot arrive by mid-January, launch as
controlled preorder with the supplier-confirmed date, or as a waitlist.

## What engineering can do next without accounts, in order

1. **Customer portal and activation service (BL-14, about 8 days).** Needs a decision on sign-in (Shopify customer accounts or passwordless email) and a sender domain (FA-029) before it is finished; the domain logic already exists.
2. Reconcile job (BL-20, 3 days) once the Shopify store exists.
3. Run `scripts/pin-actions.mjs --apply` where the action repositories are reachable (0.5 day).
4. Runbooks: dead-letter replay, order exception, resolver outage (referenced by the alarms) written and rehearsed in staging.

## What engineering cannot do until the founder acts

Deploy anything (AWS access); import products or connect the storefront (Shopify store and token); verify any webhook against real Shopify; read-test
chips (samples); publish policies or copy; point heyjambo.com anywhere other than Shopify (FA-036 and DNS).

## Risks to watch

- **Stock and lead time** (largest). No written supplier date means no honest sale.
- **Payments verification delays** (identity, bank, tax details must be HeyJambo Inc.'s). Allow several days.
- **Chips encoded before the gate** cannot be undone. Nothing is encoded until FA-010.
- **heyjambo.com ownership**: it is connected to Shopify now. Only one of Shopify or the custom storefront can claim the apex (FA-036).
- **Public repository**: the repo is public until moved to a private organisation (FA-001, FA-002).
- **Ordering of webhooks, duplicates and bursts** are handled in code and tested, but only against synthetic payloads.
