# infra

AWS CDK (JavaScript) for the JAMBO platform (ADR-005).

**Status: Implemented (synthesised and linted locally). NOTHING IS DEPLOYED.** No AWS account, credit or credential was verified.

| Stack | Contents |
|---|---|
| `jambo-foundation` (once per account) | Budgets at $50, $75, $100; Cost Anomaly Detection; CloudTrail; GitHub OIDC deploy roles |
| `jambo-<env>-certificates` | ACM certificate for the hello and api hostnames (DNS validation at Cloudflare) |
| `jambo-<env>-resolver` | DynamoDB route table, resolver Lambda, HTTP API, CloudFront, alarms, optional WAF |
| `jambo-<env>-platform` | SQS queues with DLQs, 15-minute reconcile schedule, artwork bucket, webhook receiver, **webhook worker and core DynamoDB table**, **waitlist endpoint**, optional PostgreSQL |
| `jambo-<env>-storefront` (opt-in: `-c storefront=true`) | Private S3 bucket behind CloudFront for heyjambo.com and www, security headers, own certificate. Not created by default because heyjambo.com is connected to Shopify (FA-036) |

Opt-in resolver add-on: `-c syntheticCheck=true` adds a one-minute external check of `/healthz` and an unknown-token tap, with alarms. Enable it only once the `hello` DNS record exists.

Production uses `hello.heyjambo.com` and `api.heyjambo.com`. Other environments use `hello-<env>.heyjambo.com` and `api-<env>.heyjambo.com`.

```bash
npm ci && npm run build:lambdas        # from the repository root first
npm test                               # offline assertions, no AWS account needed
npx cdk synth -c env=prod -c githubRepo=ORG/REPO -c foundation=true
```

Deploy only through `.github/workflows/deploy.yml` after the founder completes the steps in the action register. No secrets in this directory, ever.
