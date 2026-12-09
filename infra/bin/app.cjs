// JAMBO AWS infrastructure. Context:  -c env=dev|staging|prod  -c githubRepo=ORG/REPO  -c alertEmail=...  -c enableWaf=true  -c deployDatabase=true
// NOTHING here has been deployed. No AWS account, credentials or credits have been verified (see docs: AWS credit utilization report).
const cdk = require('aws-cdk-lib');
const { FoundationStack } = require('../lib/foundation-stack.cjs');
const { CertificateStack } = require('../lib/certificate-stack.cjs');
const { ResolverStack } = require('../lib/resolver-stack.cjs');
const { PlatformStack } = require('../lib/platform-stack.cjs');
const { StorefrontStack } = require('../lib/storefront-stack.cjs');
const { applyTags } = require('../lib/tags.cjs');
const { hostnamesFor, storefrontHostnamesFor } = require('../lib/config.cjs');

const app = new cdk.App();
const env = app.node.tryGetContext('env') || 'staging';
if (!['dev', 'staging', 'prod'].includes(env)) throw new Error('env must be dev, staging or prod');
const region = 'us-east-1';   // CloudFront certificates must live in us-east-1; one region keeps the footprint and the bill small
const account = process.env.CDK_DEFAULT_ACCOUNT;   // undefined during offline synth: environment-agnostic templates
const stackEnv = account ? { account, region } : { region };
const ctx = (k, d) => (app.node.tryGetContext(k) ?? d);
const common = { env: stackEnv };

const props = {
  envName: env,
  alertEmail: ctx('alertEmail', 'alerts@example.invalid'),
  githubRepo: ctx('githubRepo', 'OWNER/REPO'),
  enableWaf: String(ctx('enableWaf', 'false')) === 'true',
  deployDatabase: String(ctx('deployDatabase', env === 'prod' ? 'true' : 'false')) === 'true',
  multiAz: String(ctx('multiAz', 'false')) === 'true',
  ...hostnamesFor(env),
  ...storefrontHostnamesFor(env),
  syntheticCheck: String(ctx('syntheticCheck', 'false')) === 'true',
  shopifyShopDomain: ctx('shopifyShopDomain', ''),
  ipHashSalt: ctx('ipHashSalt', 'set-at-deploy'),
};

// Account-level stack: deploy once per account (budgets, anomaly detection, GitHub OIDC roles).
if (String(ctx('foundation', 'false')) === 'true') { const f = new FoundationStack(app, 'jambo-foundation', { ...common, ...props }); applyTags(f, 'shared'); }
const certs = new CertificateStack(app, `jambo-${env}-certificates`, { ...common, ...props });
const resolver = new ResolverStack(app, `jambo-${env}-resolver`, { ...common, ...props, certificate: certs.certificate });
const platform = new PlatformStack(app, `jambo-${env}-platform`, { ...common, ...props, certificate: certs.certificate });
// The custom storefront claims heyjambo.com: only when explicitly chosen as the launch path (FA-036). Never by default.
if (String(ctx('storefront', 'false')) === 'true') { const sf = new StorefrontStack(app, `jambo-${env}-storefront`, { ...common, ...props }); applyTags(sf, env); }
for (const s of [certs, resolver, platform]) applyTags(s, env);
