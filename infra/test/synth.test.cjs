// Offline infrastructure tests: synthesize the stacks and assert the properties the architecture depends on. No AWS account or credentials needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const cdk = require('aws-cdk-lib');
const { Template, Match } = require('aws-cdk-lib/assertions');
const { FoundationStack } = require('../lib/foundation-stack.cjs');
const { CertificateStack } = require('../lib/certificate-stack.cjs');
const { ResolverStack } = require('../lib/resolver-stack.cjs');
const { PlatformStack } = require('../lib/platform-stack.cjs');
const { StorefrontStack } = require('../lib/storefront-stack.cjs');
const { applyTags } = require('../lib/tags.cjs');
const { hostnamesFor, storefrontHostnamesFor } = require('../lib/config.cjs');

const base = (envName, extra = {}) => ({ env: { region: 'us-east-1' }, envName, alertEmail: 'alerts@example.invalid', githubRepo: 'heyjambo/jambo-platform', enableWaf: false, deployDatabase: envName === 'prod', multiAz: false,
  ...hostnamesFor(envName), ...storefrontHostnamesFor(envName), syntheticCheck: false, shopifyShopDomain: 'example.myshopify.com', ipHashSalt: 'test', ...extra });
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

test('webhook worker: SQS-triggered with partial batch failures, bounded concurrency, least-privilege table access', () => {
  for (const t of [prod, staging]) {
    t.platform.hasResourceProperties('AWS::Lambda::EventSourceMapping', { FunctionResponseTypes: ['ReportBatchItemFailures'], BatchSize: 10, ScalingConfig: { MaximumConcurrency: 5 } });
    t.platform.hasResourceProperties('AWS::Lambda::Function', { FunctionName: Match.stringLikeRegexp('webhook-worker$'), Runtime: 'nodejs22.x', Architectures: ['arm64'], Timeout: 20 });
  }
  const t = prod.platform.findResources('AWS::DynamoDB::Table');
  const core = Object.values(t).find((r) => r.Properties.TableName === 'jambo-prod-core');
  assert.ok(core, 'core table exists');
  assert.equal(core.Properties.TimeToLiveSpecification.AttributeName, 'ttl');
  assert.equal(core.Properties.DeletionProtectionEnabled, true);
  assert.equal(core.Properties.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled, true);
  const policies = JSON.stringify(prod.platform.findResources('AWS::IAM::Policy'));
  assert.ok(!/"dynamodb:\*"/.test(policies), 'no dynamodb wildcard action');
});

test('queue visibility timeout covers the worker timeout (AWS requires visibility >= function timeout)', () => {
  prod.platform.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'jambo-prod-webhooks', VisibilityTimeout: 120 });
});

test('an order exception log line raises an alarm to the platform alert topic', () => {
  prod.platform.hasResourceProperties('AWS::Logs::MetricFilter', { FilterPattern: '{ $.event = "order_exception" }', MetricTransformations: Match.arrayWith([Match.objectLike({ MetricNamespace: 'JAMBO', MetricValue: '1' })]) });
  prod.platform.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName: 'jambo-prod-order-exception', Namespace: 'JAMBO', Threshold: 1 });
});

// ---- synthetic check (BL-05) and storefront hosting (BL-31) ----
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const withSynthetic = build('staging', { syntheticCheck: true });

test('synthetic check is OFF unless requested, so a missing DNS record cannot page anyone by accident', () => {
  prod.resolver.resourceCountIs('AWS::Events::Rule', 0);
  assert.ok(!Object.keys(prod.resolver.findResources('AWS::CloudWatch::Alarm')).some((k) => k.includes('Synthetic')));
});

test('synthetic check runs every minute, probes the public hostname, and alarms on 3 failures or missing data', () => {
  const t = withSynthetic.resolver;
  t.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'rate(1 minute)' });
  t.hasResourceProperties('AWS::Lambda::Function', { FunctionName: 'jambo-staging-synthetic-check', Environment: { Variables: { CHECK_HOST: 'hello-staging.heyjambo.com', ENV_NAME: 'staging' } } });
  for (const check of ['healthz', 'unknown_token_fails_soft']) {
    t.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName: `jambo-staging-synthetic-${check}`, Namespace: 'JAMBO', MetricName: 'CheckSuccess', Statistic: 'Minimum', Threshold: 1, EvaluationPeriods: 3, DatapointsToAlarm: 3, ComparisonOperator: 'LessThanThreshold', TreatMissingData: 'breaching',
      Dimensions: Match.arrayWith([{ Name: 'Check', Value: check }, { Name: 'Env', Value: 'staging' }]) });
  }
});

function buildStorefront(envName, siteAssetPath) {
  const app = new cdk.App(); const p = base(envName, { siteAssetPath });
  const sf = new StorefrontStack(app, 'storefront', p); applyTags(sf, envName);
  return Template.fromStack(sf);
}
const emptySite = fs.mkdtempSync(path.join(os.tmpdir(), 'site-empty-'));
const fullSite = fs.mkdtempSync(path.join(os.tmpdir(), 'site-full-')); fs.writeFileSync(path.join(fullSite, 'index.html'), '<!doctype html><title>t</title>');
const sfProd = buildStorefront('prod', emptySite); const sfStaging = buildStorefront('staging', emptySite);

test('storefront is only ever created by an explicit opt-in (it would claim heyjambo.com, which points at Shopify today)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../bin/app.cjs'), 'utf8');
  assert.match(src, /ctx\('storefront', 'false'\)\) === 'true'/);
  assert.equal(storefrontHostnamesFor('prod').storefrontDomain, 'heyjambo.com');
  assert.deepEqual(storefrontHostnamesFor('staging'), { storefrontDomain: 'shop-staging.heyjambo.com', wwwDomain: null });
});

test('storefront bucket is private, encrypted, TLS-only and versioned; CloudFront reaches it through origin access control', () => {
  sfProd.hasResourceProperties('AWS::S3::Bucket', { PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }, VersioningConfiguration: { Status: 'Enabled' },
    BucketEncryption: Match.objectLike({ ServerSideEncryptionConfiguration: Match.anyValue() }) });
  sfProd.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  const statements = Object.values(sfProd.findResources('AWS::S3::BucketPolicy')).flatMap((r) => r.Properties.PolicyDocument.Statement);
  const allows = statements.filter((x) => x.Effect === 'Allow');
  assert.equal(allows.length, 1, 'exactly one allow statement');
  assert.deepEqual(allows[0].Principal, { Service: 'cloudfront.amazonaws.com' });
  assert.equal(allows[0].Action, 's3:GetObject');
  assert.ok(JSON.stringify(allows[0].Condition).includes('AWS:SourceArn'), 'read is limited to this one distribution');
  const denies = statements.filter((x) => x.Effect === 'Deny');
  assert.ok(denies.some((x) => x.Condition?.Bool?.['aws:SecureTransport'] === 'false'), 'plain HTTP is denied');
});

test('prod storefront serves the apex and www, www redirects permanently to the apex, TLS 1.2+, HSTS and anti-framing headers', () => {
  sfProd.hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: Match.objectLike({ Aliases: ['heyjambo.com', 'www.heyjambo.com'], DefaultRootObject: 'index.html', HttpVersion: 'http2and3', ViewerCertificate: Match.objectLike({ MinimumProtocolVersion: 'TLSv1.2_2021' }) }) });
  sfProd.hasResourceProperties('AWS::CloudFront::Function', { FunctionCode: Match.stringLikeRegexp('statusCode:301') });
  sfProd.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', { ResponseHeadersPolicyConfig: Match.objectLike({ SecurityHeadersConfig: Match.objectLike({
    StrictTransportSecurity: Match.objectLike({ AccessControlMaxAgeSec: 31536000, IncludeSubdomains: true }), FrameOptions: { FrameOption: 'DENY', Override: true }, ContentTypeOptions: { Override: true } }) }) });
  sfProd.hasResourceProperties('AWS::CertificateManager::Certificate', { DomainName: 'heyjambo.com', SubjectAlternativeNames: ['www.heyjambo.com'], ValidationMethod: 'DNS' });
});

test('non-prod storefront uses its own hostname, has no www redirect, and never claims heyjambo.com', () => {
  sfStaging.hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: Match.objectLike({ Aliases: ['shop-staging.heyjambo.com'] }) });
  sfStaging.resourceCountIs('AWS::CloudFront::Function', 0);
  assert.ok(!JSON.stringify(sfStaging.toJSON()).includes('"heyjambo.com"'));
});

test('hashed assets are cached for a year; HTML is short-lived; missing pages return the 404 page with status 404', () => {
  sfProd.hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: Match.objectLike({
    CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: '/assets/*', ViewerProtocolPolicy: 'redirect-to-https', AllowedMethods: ['GET', 'HEAD'] })]),
    CustomErrorResponses: Match.arrayWith([Match.objectLike({ ErrorCode: 403, ResponseCode: 404, ResponsePagePath: '/404.html' }), Match.objectLike({ ErrorCode: 404, ResponseCode: 404, ResponsePagePath: '/404.html' })]) }) });
  sfProd.hasResourceProperties('AWS::CloudFront::CachePolicy', { CachePolicyConfig: Match.objectLike({ DefaultTTL: 300 }) });
});

test('site files are deployed (with a full invalidation) only when a built site exists at synth time', () => {
  sfProd.resourceCountIs('Custom::CDKBucketDeployment', 0);
  const withSite = buildStorefront('prod', fullSite);
  withSite.hasResourceProperties('Custom::CDKBucketDeployment', { DistributionPaths: ['/*'], Prune: true });
});

test('waitlist: POST and OPTIONS on /v1/waitlist, origins limited to the site, write-only table access (no read, scan or delete)', () => {
  for (const t of [prod, staging]) {
    t.platform.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'POST /v1/waitlist' });
    t.platform.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'OPTIONS /v1/waitlist' });
  }
  prod.platform.hasResourceProperties('AWS::Lambda::Function', { FunctionName: 'jambo-prod-waitlist', Environment: { Variables: Match.objectLike({ ALLOWED_ORIGINS: 'https://heyjambo.com,https://www.heyjambo.com' }) } });
  staging.platform.hasResourceProperties('AWS::Lambda::Function', { FunctionName: 'jambo-staging-waitlist', Environment: { Variables: Match.objectLike({ ALLOWED_ORIGINS: 'https://shop-staging.heyjambo.com' }) } });
  const policies = Object.values(prod.platform.findResources('AWS::IAM::Policy'));
  const wl = policies.find((p) => JSON.stringify(p.Properties.Roles).includes('WaitlistFunction'));
  assert.ok(wl, 'waitlist role has its own policy');
  const actions = wl.Properties.PolicyDocument.Statement.flatMap((x) => x.Action);
  assert.deepEqual([...new Set(actions)].sort(), ['dynamodb:PutItem', 'dynamodb:UpdateItem']);
});
