// Offline infrastructure tests: synthesize the stacks and assert the properties the architecture depends on. No AWS account or credentials needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const cdk = require('aws-cdk-lib');
const { Template, Match } = require('aws-cdk-lib/assertions');
const { FoundationStack } = require('../lib/foundation-stack.cjs');
const { CertificateStack } = require('../lib/certificate-stack.cjs');
const { ResolverStack } = require('../lib/resolver-stack.cjs');
const { PlatformStack } = require('../lib/platform-stack.cjs');
const { applyTags } = require('../lib/tags.cjs');
const { hostnamesFor } = require('../lib/config.cjs');

const base = (envName, extra = {}) => ({ env: { region: 'us-east-1' }, envName, alertEmail: 'alerts@example.invalid', githubRepo: 'heyjambo/jambo-platform', enableWaf: false, deployDatabase: envName === 'prod', multiAz: false,
  ...hostnamesFor(envName), shopifyShopDomain: 'example.myshopify.com', ipHashSalt: 'test', ...extra });
function build(envName, extra) {
  const app = new cdk.App(); const p = base(envName, extra);
  const certs = new CertificateStack(app, 'certs', p);
  const resolver = new ResolverStack(app, 'resolver', { ...p, certificate: certs.certificate });
  const platform = new PlatformStack(app, 'platform', { ...p, certificate: certs.certificate });
  const foundation = new FoundationStack(app, 'foundation', p);
  for (const s of [certs, resolver, platform]) applyTags(s, envName);
  return { certs: Template.fromStack(certs), resolver: Template.fromStack(resolver), platform: Template.fromStack(platform), foundation: Template.fromStack(foundation) };
}
const prod = build('prod'); const staging = build('staging');

test('budgets exist at 50, 75 and 100 USD with notifications', () => {
  for (const limit of [50, 75, 100]) prod.foundation.hasResourceProperties('AWS::Budgets::Budget', { Budget: Match.objectLike({ BudgetLimit: { Amount: limit, Unit: 'USD' }, TimeUnit: 'MONTHLY' }) });
  prod.foundation.resourceCountIs('AWS::Budgets::Budget', 3);
  prod.foundation.resourceCountIs('AWS::CE::AnomalyMonitor', 1);
});

test('audit trail records management events with log-file validation into a private expiring bucket', () => {
  prod.foundation.hasResourceProperties('AWS::CloudTrail::Trail', { EnableLogFileValidation: true, IsMultiRegionTrail: false, IncludeGlobalServiceEvents: true, EventSelectors: Match.arrayWith([Match.objectLike({ IncludeManagementEvents: true, ReadWriteType: 'All' })]) });
  prod.foundation.hasResourceProperties('AWS::S3::Bucket', { PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }, LifecycleConfiguration: { Rules: Match.arrayWith([Match.objectLike({ ExpirationInDays: 90 })]) } });
});

test('GitHub OIDC roles trust exactly one repo and one environment, never a wildcard subject', () => {
  const roles = prod.foundation.findResources('AWS::IAM::Role');
  const deploy = Object.values(roles).filter((r) => String(r.Properties.RoleName).startsWith('jambo-github-deploy'));
  assert.equal(deploy.length, 2);
  for (const r of deploy) {
    const stmt = r.Properties.AssumeRolePolicyDocument.Statement[0];
    assert.equal(stmt.Action, 'sts:AssumeRoleWithWebIdentity');
    assert.match(stmt.Condition.StringLike['token.actions.githubusercontent.com:sub'], /^repo:heyjambo\/jambo-platform:environment:(staging|prod)$/);
    assert.equal(stmt.Condition.StringEquals['token.actions.githubusercontent.com:aud'], 'sts.amazonaws.com');
    assert.ok(!JSON.stringify(stmt).includes('"*"'), 'no wildcard principal');
  }
});

test('deploy roles can only assume CDK bootstrap roles (no direct service permissions)', () => {
  const roles = Object.values(prod.foundation.findResources('AWS::IAM::Role'));
  for (const r of roles) for (const p of r.Properties.Policies || []) for (const s of p.PolicyDocument.Statement) { assert.equal(s.Action, 'sts:AssumeRole'); assert.match(JSON.stringify(s.Resource), /role\/cdk-\*/); }
});

test('no NAT gateway and no load balancer anywhere (cost guard)', () => {
  for (const t of [prod.platform, staging.platform, prod.resolver]) { t.resourceCountIs('AWS::EC2::NatGateway', 0); t.resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 0); }
});

test('prod database is private, encrypted, backed up and protected; staging has none', () => {
  prod.platform.hasResourceProperties('AWS::RDS::DBInstance', { PubliclyAccessible: false, StorageEncrypted: true, DeletionProtection: true, Engine: 'postgres', DBInstanceClass: 'db.t4g.micro', BackupRetentionPeriod: 7 });
  staging.platform.resourceCountIs('AWS::RDS::DBInstance', 0);
  const v = Object.values(prod.platform.findResources('AWS::RDS::DBInstance'))[0].Properties.EngineVersion;
  assert.match(v, /^16\.(9|1[0-9])$/, 'postgres 16 minor must not be one of the deprecated releases (16.1 - 16.8)');
});

test('every queue has a dead-letter queue, TLS-only policy and alarms', () => {
  for (const t of [prod.platform, staging.platform]) {
    const queues = Object.values(t.findResources('AWS::SQS::Queue'));
    const main = queues.filter((q) => q.Properties.RedrivePolicy);
    assert.equal(main.length, 3);
    for (const q of main) assert.equal(q.Properties.RedrivePolicy.maxReceiveCount, 5);
    t.resourceCountIs('AWS::SQS::QueuePolicy', 6);
    t.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName: Match.stringLikeRegexp('webhooks-dlq-not-empty') });
  }
});

test('reconciliation runs every 15 minutes', () => {
  prod.platform.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'rate(15 minutes)' });
});

test('artwork bucket is private, encrypted and versioned', () => {
  prod.platform.hasResourceProperties('AWS::S3::Bucket', { VersioningConfiguration: { Status: 'Enabled' }, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true } });
});

test('resolver is independent: its stack has no database, queue or Shopify dependency and reads only DynamoDB', () => {
  const r = prod.resolver;
  r.resourceCountIs('AWS::RDS::DBInstance', 0); r.resourceCountIs('AWS::SQS::Queue', 0);
  const fn = Object.values(r.findResources('AWS::Lambda::Function')).find((f) => f.Properties.FunctionName === 'jambo-prod-resolver');
  assert.equal(fn.Properties.Runtime, 'nodejs22.x'); assert.deepEqual(fn.Properties.Architectures, ['arm64']);
  const env = Object.keys(fn.Properties.Environment.Variables);
  assert.ok(!env.some((k) => /SHOPIFY|DATABASE|DB_/.test(k)), `resolver must not hold Shopify or DB config: ${env}`);
  const policies = JSON.stringify(r.findResources('AWS::IAM::Policy'));
  assert.ok(!/dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem|\*)/.test(policies), 'resolver has read-only table access');
});

test('routes table is on-demand with point-in-time recovery and is retained in prod', () => {
  prod.resolver.hasResourceProperties('AWS::DynamoDB::Table', { BillingMode: 'PAY_PER_REQUEST', PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true }, DeletionProtectionEnabled: true });
  assert.equal(Object.values(prod.resolver.findResources('AWS::DynamoDB::Table'))[0].DeletionPolicy, 'Retain');
  assert.equal(Object.values(staging.resolver.findResources('AWS::DynamoDB::Table'))[0].DeletionPolicy, 'Delete');
});

test('CloudFront for hello: HTTPS only, TLS 1.2+, the permanent hostname, cheapest price class, geo and UA forwarded', () => {
  prod.resolver.hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: Match.objectLike({ Aliases: ['hello.heyjambo.com'], PriceClass: 'PriceClass_100', HttpVersion: 'http2and3',
    ViewerCertificate: Match.objectLike({ MinimumProtocolVersion: 'TLSv1.2_2021' }), DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https', AllowedMethods: ['GET', 'HEAD'] }) }) });
  prod.resolver.hasResourceProperties('AWS::CloudFront::OriginRequestPolicy', { OriginRequestPolicyConfig: Match.objectLike({ HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['CloudFront-Viewer-Country', 'User-Agent'] } }) });
});

test('WAF is off by default and on when requested', () => {
  prod.resolver.resourceCountIs('AWS::WAFv2::WebACL', 0);
  const waf = build('prod', { enableWaf: true }).resolver; waf.resourceCountIs('AWS::WAFv2::WebACL', 1);
});

test('certificate covers hello and api, validated by DNS (records are added at Cloudflare)', () => {
  prod.certs.hasResourceProperties('AWS::CertificateManager::Certificate', { DomainName: 'hello.heyjambo.com', SubjectAlternativeNames: ['api.heyjambo.com'], ValidationMethod: 'DNS' });
});

test('webhook receiver reads its secret by ARN and may only send to the inbox queue', () => {
  const fn = Object.values(prod.platform.findResources('AWS::Lambda::Function')).find((f) => f.Properties.FunctionName === 'jambo-prod-webhook-receiver');
  assert.ok(fn.Properties.Environment.Variables.SHOPIFY_WEBHOOK_SECRET_ARN);
  assert.ok(!JSON.stringify(fn.Properties.Environment.Variables).match(/shpss_|shpat_/), 'no secret values in env');
  const policies = JSON.stringify(prod.platform.findResources('AWS::IAM::Policy'));
  assert.ok(policies.includes('sqs:SendMessage')); assert.ok(!/sqs:(Receive|Delete)Message/.test(policies.split('WebhookReceiver')[1] || ''));
});

test('taggable resources carry the cost-allocation tags in the template', () => {
  for (const [name, tpl] of [['platform', prod.platform], ['resolver', prod.resolver]]) {
    const tagged = [...Object.values(tpl.findResources('AWS::SQS::Queue')), ...Object.values(tpl.findResources('AWS::DynamoDB::Table')), ...Object.values(tpl.findResources('AWS::Lambda::Function'))];
    assert.ok(tagged.length > 0, `${name}: found taggable resources`);
    for (const r of tagged) {
      const tags = Object.fromEntries((r.Properties.Tags || []).map((t) => [t.Key, t.Value]));
      assert.equal(tags.Project, 'JAMBO', `${name}: Project tag`); assert.equal(tags.Environment, 'prod', `${name}: Environment tag`); assert.equal(tags.CostCenter, 'heyjambo-platform');
    }
  }
});

test('production uses the permanent hostnames; staging and dev never claim them', () => {
  assert.deepEqual(hostnamesFor('prod'), { helloDomain: 'hello.heyjambo.com', apiDomain: 'api.heyjambo.com' });
  for (const e of ['staging', 'dev']) { const h = hostnamesFor(e); assert.notEqual(h.helloDomain, 'hello.heyjambo.com'); assert.notEqual(h.apiDomain, 'api.heyjambo.com'); assert.match(h.helloDomain, new RegExp(`^hello-${e}\\.heyjambo\\.com$`)); }
  staging.resolver.hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: Match.objectLike({ Aliases: ['hello-staging.heyjambo.com'] }) });
});
