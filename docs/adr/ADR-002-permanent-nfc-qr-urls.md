# ADR-002: Permanent NFC and QR URLs on a dedicated resolver

**Founder directive:** D-2  
**Status:** Accepted by founder directive (D-2). Not deployed. Encoding gate CLOSED.

## 1. Context

NFC chips and printed QR codes outlive every technology choice made around them. The founder fixed the public URL scheme (D-2): `https://heyjambo.com` (site), `https://hello.heyjambo.com/t/{token}` (NFC), `/q/{token}` (QR), `/activate`, `/u/{username}`, plus `app.`, `api.` and `admin.` hostnames. Hosting is AWS and must be independent of Shopify. No personal data or ownership credentials may be written on a chip, and nothing may be irreversibly encoded at the factory until the domain, resolver, certificates, sample hardware and activation are tested.

## 2. Decision

1. **Hostnames and paths are frozen.** `hello.heyjambo.com/t/{token}` for taps, `/q/{token}` for QR, `/activate` to start activation, `/u/{username}` for public profiles. Any future change is additive. Old tokens resolve forever.
2. **Token:** 25 random characters (125 bits) plus one check character in Crockford base32, 26 characters in total. It is public and not a secret. It identifies a device and carries nothing else.
3. **Resolver:** CloudFront, then an API Gateway HTTP API, then a Lambda (Node 22, arm64), reading only its own DynamoDB route table. It has no dependency on Shopify or on the JAMBO Core database and fails soft: if its store errors, a tap lands on a friendly page and not an error.
4. **Ownership is separate from the token.** A single-use claim code is printed in the package, stored only as a salted hash, and locked for 15 minutes after the fifth wrong attempt. The QR token is an alias bound to the same device (`device_token_alias`).
5. **Lifecycle:** registered, programmed, qa_passed, in_stock, allocated, shipped, delivered or claimed, active; also suspended, lost, returned (then reset), quarantined, revoked and scrapped. Ownership transfer, revocation and replacement are first-class operations.
6. **Encoding gate.** Factory NFC encoding is authorised only after every item passes: domain live, certificates issued, resolver deployed, sample cards read on real phones, activation tested end to end, and the supplier manifest reconciled against a read-back of a sample.

## 3. Alternatives considered

**A. Path under the storefront (`heyjambo.com/t/...`).** Couples chips to the storefront and to Shopify. Rejected.
**B. Third-party NFC platform.** Fast, but the chips would depend on a vendor's domain. Rejected for permanence.
**C. Vanity or profile URL directly on the chip.** Leaks identity and cannot be rotated. Rejected.
**D. Cloudflare Workers resolver (the earlier v1 plan).** Technically fine, superseded by D-5 (AWS).
**E. Sequential serial numbers.** Enumerable. Rejected.
**F. Rolling-code chips (for example NTAG 424 DNA).** A good future anti-clone option. The verification primitives (`aesCmac`, `ReplayGuard`) exist in the domain package but are not wired in. Static tokens are used at launch.

## 4. Rationale

Permanence requires owning the hostname, certificate and resolver, and keeping the dependency chain short. A 125-bit random token cannot be guessed or enumerated. Resolution is one key lookup, cheap at any scale. Keeping claim secrets off the chip means a lost or copied card exposes nothing, and the owner can be changed without touching the chip.

## 5. Technical consequences

- DNS for `heyjambo.com` stays at Cloudflare. `hello` is a DNS-only CNAME to the CloudFront domain; ACM certificate validation uses CNAME records that must stay in place so renewals work.
- Domain registration needs auto-renew, registrar lock and two contacts: losing the domain strands every chip.
- The DynamoDB route table is a projection of the Core database. Until Core exists it is filled by the batch-provisioning script.
- Stateless handler, so scaling is the platform's job. Throttles are set at 500 requests per second sustained and a burst of 1,000, and alarms fire on errors, throttles and p95 latency.
- Backward compatibility is guarded by a golden test of old tokens and URL shapes.

## 6. Commercial implications

Chips become a durable asset: replacement and resale transfer are supported, and tap analytics (country, device class, hashed IP, time) can be reported per product and batch. A resolver outage is customer-visible on every card, so availability here ranks above the storefront. Delay is acceptable. A wrong encoding is not.

## 7. Security implications

No personal data or ownership credential on the chip. Tokens are public by design. Claim codes are random, hashed with a salt and single-use. Redirects go only to fixed base URLs, so there is no open redirect. Responses carry HSTS and a strict security header set. IP addresses are salted, hashed and rotated daily and are never stored raw. Rate limiting is applied at the API throttle, with an optional WAF rate rule (off by default for cost).

## 8. Estimated costs

About $1 to $3 a month at launch volume for CloudFront, API Gateway, Lambda and DynamoDB on demand, within free tiers for much of it. Optional WAF adds roughly $5 to $10 a month. Domain renewal is a separate existing cost. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred.

## 9. Dependencies

- Founder: Cloudflare DNS records (validation CNAMEs, then the `hello` CNAME); confirmation of domain ownership and registrar lock.
- AWS account and deploy access (ADR-005).
- Supplier able to write an NDEF URI record and lock the tag, and to return a read-back sample (hardware plan in the NFC document).

## 10. Implementation requirements

1. Deploy the certificate stack, add the validation CNAMEs, wait for issuance.
2. Deploy the resolver stack; add the `hello` CNAME.
3. Load a test batch of routes; run a synthetic check every minute.
4. Read-test sample cards on at least two iPhone and two Android models.
5. Run the activation flow end to end on a test device.
6. Only then, and only with the founder's written approval, release the supplier encoding file.

## 11. Acceptance criteria

1. A real phone tap on a sample card opens the expected URL; an unknown or malformed token shows the not-found page, never an error.
2. With the storefront and the Core database both unreachable, taps still resolve (outage drill).
3. A load test at the stated throttle shows zero 5xx and p95 latency under one second.
4. The golden test of previously issued tokens passes on every release.
5. Revocation, transfer and replacement each change the tap result as specified.
6. The encoding gate checklist is signed off with evidence.

## 12. Current status

**Architecture selected:** yes. **Designed:** yes. **Implemented (local tests only):** resolver handler, token and lifecycle logic, route store, CDK stacks (synthesised and cfn-lint clean, 17 offline assertion tests). **Configured:** no. **Sandbox tested:** no. **Production deployed:** no. **Production verified:** no. `hello.heyjambo.com` does not point at this resolver. **No chip has been encoded. The encoding gate is closed.**

## 13. Outstanding founder actions

- Create the Cloudflare DNS records when the deployment steps in the register ask for them (the exact values come from the stack outputs).
- Confirm who owns and controls `heyjambo.com` at the registrar; enable auto-renew and lock.
- Approve factory encoding only after the gate checklist is complete.
