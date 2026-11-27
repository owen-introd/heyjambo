# ADR-005: AWS as the primary cloud, within existing credits and a $100 monthly ceiling

**Founder directive:** D-5  
**Status:** Accepted by founder directive (D-5). No AWS access verified. Nothing deployed. $0 spent by this work.

## 1. Context

The founder directed (D-5) AWS as the primary cloud using existing credits, preferably in a dedicated HeyJambo member account kept separate from Introd and Elloe AI. The work is to audit ownership, Organizations, credits, expiry, IAM and resources, then provision only appropriate services within a gross spend target of $100 a month with alerts at $50, $75 and $100, JAMBO cost tags, dev, staging and prod environments, infrastructure as code and GitHub Actions through OIDC. The resolver must survive a storefront outage. Root credentials and access keys must never be requested. Credits must not be assumed to cover Shopify or marketplace fees.

**Audit result.** The only AWS credentials present in the working environment returned `InvalidClientTokenId` and are non-functional. They were not used further. No account, organisation, credit balance, expiry date, IAM user or resource could be read. Every credit and ownership question below is therefore unanswered, and this ADR records the design without claiming any of it is true of the real account.

## 2. Decision

1. **Account.** A dedicated HeyJambo AWS account. Whether it sits in an existing AWS Organization or stands alone is decided only after the founder confirms where the credits live (see Dependencies). It trusts no Introd or Elloe AI account.
2. **Region.** `us-east-1` only (CloudFront certificates must be there, and one region keeps cost and complexity low).
3. **Environments.** `dev` (local and ad hoc), `staging` (ephemeral, deployed only for tests), `prod`. At launch they share one account and are isolated by stack names, per-environment hostnames, IAM roles and tags. Splitting prod into its own account is the upgrade path.
4. **Human access.** IAM Identity Center with permission sets. No long-lived access keys. **CI access.** GitHub OIDC roles, each trusting exactly one repository and one environment, able only to assume the CDK bootstrap roles.
5. **Infrastructure as code.** AWS CDK in JavaScript, four stacks: foundation (budgets, anomaly detection, OIDC), certificates, resolver, platform.
6. **Guardrails.** Budgets at $50, $75 and $100; Cost Anomaly Detection; cost-allocation tags (`Project`, `Environment`, `Owner`, `ManagedBy`, `CostCenter`); alarms to an SNS topic; no NAT gateway and no load balancer.
7. **Service allocation** is in the matrix below.

**Allocation matrix.**

| Service | Decision | Why |
|---|---|---|
| CloudFront, API Gateway HTTP API, Lambda, DynamoDB | Use now | Resolver and webhook intake; pay per request |
| SQS with dead-letter queues, EventBridge | Use now | Durable intake, retries, 15-minute reconcile schedule |
| S3 | Use now | Private versioned artwork bucket |
| RDS PostgreSQL 16, t4g.micro, single AZ | Use (prod) | Orders, devices, inventory ledger; private subnets, backups |
| Secrets Manager | Use now | Webhook and API secrets, DB credentials |
| ACM, SNS, CloudWatch alarms, Budgets, Cost Anomaly Detection, IAM Identity Center, OIDC | Use now | Certificates, alerts, cost control, access |
| CloudTrail (management events) | Use now | Audit of every API call; first trail has no management-event charge |
| WAF | Optional, off by default | Fixed monthly floor; enable on abuse |
| ECS Fargate and ECR | Defer | No Core API code yet |
| Cognito | Defer | Decide with the customer app's identity design |
| KMS customer keys, AWS Backup | Defer | Default encryption and RDS automated backups suffice at launch |
| Amplify | Decide with the launch-path decision; a static storefront favours S3 and CloudFront | |
| Route 53 | Not used | DNS stays at Cloudflare |

The network has public and isolated subnets, S3 and DynamoDB gateway endpoints, and **no NAT gateway**.

## 3. Alternatives considered

**Account layout.** (a) One account for everything: simplest, weakest isolation. (b) Account per environment under Organizations: strongest isolation, more setup and overhead. (c) Chosen for launch: one dedicated account, environments isolated by stack, with a planned split.
**Compute for the core API.** ECS Fargate versus Lambda for everything. Fargate is deferred because no Core API code exists yet; Lambda serves the two components that exist.
**DNS.** Route 53 versus staying on Cloudflare. Staying costs nothing and avoids a risky migration of an existing zone.
**Front-end hosting.** Amplify Hosting versus CloudFront with S3. A static storefront now exists, which favours S3 with CloudFront; decided with the launch-path decision (FA-036).

## 4. Rationale

Serverless components that scale to zero keep the monthly bill small and let a viral spike scale without capacity planning. Isolating the permanent resolver in its own stack with its own table means a bad Core release cannot break taps. OIDC removes the single most common leak, long-lived keys in CI. Budgets and anomaly detection give early warning long before the ceiling.

## 5. Technical consequences

A stack synthesised by CDK is not a deployed stack: nothing exists in AWS yet. ACM validation needs DNS records added by hand at Cloudflare. Deploys are pipelines with a manual start, a diff step and rollback by CloudFormation. Lambda bundles are built with esbuild. Costs are controlled mostly by what is **not** provisioned. Some AWS credits exclude certain services or Marketplace charges, so the credit terms must be read before relying on them.

## 6. Commercial implications

AWS credits apply only to AWS charges. They do not pay Shopify, marketplace, carrier or payment fees, so the $100 ceiling is a gross AWS figure, measured before credits. If credits are unavailable or expire, the platform still fits the same ceiling. The credit schedule is a founder document, not an engineering assumption.

## 7. Security implications

No root credentials or access keys are requested or used. MFA on the root user and on every human identity. Least-privilege roles. Encryption at rest and TLS in transit are on for every store. The database is not publicly accessible. Separation from Introd and Elloe AI means no shared roles, no cross-account trust, no shared secrets. Audit trail through CloudTrail.

## 8. Estimated costs

Baseline production estimate at launch scale: roughly $20 to $30 a month, made up mostly of the database instance and storage (about $14 to $16), Secrets Manager (about $1 to $2), alarms and logs (a few dollars) and small per-request charges. Optional WAF adds about $7 to $10. An always-on small Fargate task, once the Core API exists, adds about $9 to $12. The headroom to $100 is large, and the budgets are there to catch the unexpected. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred. Verify with the AWS Pricing Calculator before relying on these.

## 9. Dependencies

- **Founder:** confirm which AWS account and Organization hold the credits; provide read access to Billing and the credits page (or the credit terms); enable IAM Identity Center and grant a permission set; set MFA on the root user.
- GitHub organization and OIDC trust values (ADR-007).
- DNS control for validation records (ADR-002).

## 10. Implementation requirements

1. Audit: account id, Organization, credits balance and expiry and eligible services, IAM users, access keys, existing resources, region footprint. Record findings in the credit utilization report (currently a template with every figure unknown).
2. Bootstrap CDK in the dedicated account.
3. Deploy `jambo-foundation` once: budgets, anomaly detection, OIDC roles. Activate the cost-allocation tags in Billing.
4. Deploy staging, then prod, through the manual deploy workflow.
5. Subscribe the alert email and confirm a test alert arrives.

## 11. Acceptance criteria

1. `aws sts get-caller-identity` through Identity Center shows the dedicated HeyJambo account.
2. Three budgets exist; a forced threshold test delivers an email.
3. The credit report lists balance, expiry and eligible services with a source for each.
4. A forced Lambda error and a forced dead-letter message each raise an alarm.
5. Gross monthly cost tagged `Project=JAMBO` stays under $100 in Cost Explorer for the first full month.
6. A drill shows a storefront outage does not affect taps.

## 12. Current status

**Architecture selected:** yes. **Designed:** yes. **Implemented (local only):** four CDK stacks synthesised for prod and staging, all seven templates cfn-lint clean, 17 offline assertion tests (budgets, audit trail, OIDC trust scope, no NAT, private encrypted database, queues with DLQs, resolver independence, per-environment hostnames, tags). **Configured / Sandbox tested / Production deployed / Production verified:** none, because no AWS access exists.

## 13. Outstanding founder actions

- Tell us which AWS account and Organization hold the credits, and grant access through IAM Identity Center (https://console.aws.amazon.com/singlesignon/). Billing: https://console.aws.amazon.com/billing/.
- Never send root credentials or access keys. If any were shared before, rotate them.
- Set up MFA on the root user and add a second contact.
