const cdk = require('aws-cdk-lib');
const path = require('node:path');
const ec2 = require('aws-cdk-lib/aws-ec2');
const rds = require('aws-cdk-lib/aws-rds');
const s3 = require('aws-cdk-lib/aws-s3');
const sqs = require('aws-cdk-lib/aws-sqs');
const dynamodb = require('aws-cdk-lib/aws-dynamodb');
const iam = require('aws-cdk-lib/aws-iam');
const { SqsEventSource } = require('aws-cdk-lib/aws-lambda-event-sources');
const events = require('aws-cdk-lib/aws-events');
const targets = require('aws-cdk-lib/aws-events-targets');
const lambda = require('aws-cdk-lib/aws-lambda');
const logs = require('aws-cdk-lib/aws-logs');
const secrets = require('aws-cdk-lib/aws-secretsmanager');
const apigw = require('aws-cdk-lib/aws-apigatewayv2');
const { HttpLambdaIntegration } = require('aws-cdk-lib/aws-apigatewayv2-integrations');
const cw = require('aws-cdk-lib/aws-cloudwatch');
const cwActions = require('aws-cdk-lib/aws-cloudwatch-actions');
const sns = require('aws-cdk-lib/aws-sns');

// JAMBO proprietary platform foundation: durable webhook intake, queues with dead-letter queues, scheduled reconciliation, artwork storage,
// and (prod, optional) PostgreSQL. No NAT gateway and no load balancer: they alone would eat a third of the $100/month budget.
// The webhook worker (Lambda, SQS-triggered) and its DynamoDB table are defined here. The Core API (ECS Fargate or Lambda) is NOT defined yet
// because that code does not exist; add it with the first Core release.
class PlatformStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const prod = props.envName === 'prod';
    const removal = prod ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;
    const topic = new sns.Topic(this, 'PlatformAlerts', { topicName: `jambo-${props.envName}-platform-alerts` });

    const queuePair = (name, visibility) => {
      const dlq = new sqs.Queue(this, `${name}Dlq`, { queueName: `jambo-${props.envName}-${name}-dlq`, retentionPeriod: cdk.Duration.days(14), encryption: sqs.QueueEncryption.SQS_MANAGED, enforceSSL: true });
      const queue = new sqs.Queue(this, `${name}Queue`, { queueName: `jambo-${props.envName}-${name}`, visibilityTimeout: cdk.Duration.seconds(visibility), retentionPeriod: cdk.Duration.days(14), encryption: sqs.QueueEncryption.SQS_MANAGED, enforceSSL: true, deadLetterQueue: { queue: dlq, maxReceiveCount: 5 } });
      new cw.Alarm(this, `${name}DlqNotEmpty`, { alarmName: `jambo-${props.envName}-${name}-dlq-not-empty`, metric: dlq.metricApproximateNumberOfMessagesVisible({ period: cdk.Duration.minutes(5) }), threshold: 1, evaluationPeriods: 1, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING, alarmDescription: 'Dead-lettered messages need an operator (runbook: dead-letter replay)' }).addAlarmAction(new cwActions.SnsAction(topic));
      new cw.Alarm(this, `${name}QueueAge`, { alarmName: `jambo-${props.envName}-${name}-oldest-message`, metric: queue.metricApproximateAgeOfOldestMessage({ period: cdk.Duration.minutes(5) }), threshold: 300, evaluationPeriods: 2, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING, alarmDescription: 'Oldest message older than 5 minutes: workers are behind (runbook: webhook backlog)' }).addAlarmAction(new cwActions.SnsAction(topic));
      return { queue, dlq };
    };
    const webhooks = queuePair('webhooks', 120);
    const outbox = queuePair('outbox', 120);
    const reconcile = queuePair('reconcile', 300);

    new events.Rule(this, 'ReconcileSchedule', { ruleName: `jambo-${props.envName}-reconcile-15m`, schedule: events.Schedule.rate(cdk.Duration.minutes(15)),
      targets: [new targets.SqsQueue(reconcile.queue, { message: events.RuleTargetInput.fromObject({ task: 'reconcile', scope: ['inventory', 'orders', 'payouts'] }) })] });

    const artwork = new s3.Bucket(this, 'ArtworkBucket', { bucketName: undefined, versioned: true, encryption: s3.BucketEncryption.S3_MANAGED, enforceSSL: true, blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      lifecycleRules: [{ noncurrentVersionExpiration: cdk.Duration.days(90) }], removalPolicy: removal, autoDeleteObjects: !prod });

    // --- durable webhook intake at api.heyjambo.com/v1/webhooks/{provider} ---
    const webhookSecret = new secrets.Secret(this, 'ShopifyWebhookSecret', { secretName: `jambo/${props.envName}/shopify-webhook-secret`, description: 'Replace the generated value with the Shopify app client secret in the console. Never via IaC or git.' });
    const receiver = new lambda.Function(this, 'WebhookReceiver', {
      functionName: `jambo-${props.envName}-webhook-receiver`, runtime: lambda.Runtime.NODEJS_22_X, architecture: lambda.Architecture.ARM_64, handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../apps/webhook-receiver/dist')), memorySize: 256, timeout: cdk.Duration.seconds(5), logGroup: new logs.LogGroup(this, 'ReceiverLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal }),
      environment: { WEBHOOK_QUEUE_URL: webhooks.queue.queueUrl, SHOPIFY_WEBHOOK_SECRET_ARN: webhookSecret.secretArn, SHOPIFY_SHOP_DOMAIN: props.shopifyShopDomain },
    });
    webhooks.queue.grantSendMessages(receiver); webhookSecret.grantRead(receiver);
    const api = new apigw.HttpApi(this, 'WebhookApi', { apiName: `jambo-${props.envName}-api`, createDefaultStage: false });
    api.addRoutes({ path: '/v1/webhooks/{provider}', methods: [apigw.HttpMethod.POST], integration: new HttpLambdaIntegration('WebhookIntegration', receiver) });
    const webhookStage = new apigw.HttpStage(this, 'WebhookStage', { httpApi: api, stageName: '$default', autoDeploy: true, throttle: { rateLimit: 200, burstLimit: 400 } });
    const domain = new apigw.DomainName(this, 'ApiDomain', { domainName: props.apiDomain, certificate: props.certificate });
    new apigw.ApiMapping(this, 'ApiMapping', { api, domainName: domain, stage: webhookStage });
    new cw.Alarm(this, 'ReceiverErrors', { alarmName: `jambo-${props.envName}-webhook-receiver-errors`, metric: receiver.metricErrors({ period: cdk.Duration.minutes(5) }), threshold: 1, evaluationPeriods: 2, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING }).addAlarmAction(new cwActions.SnsAction(topic));

    // --- webhook worker: SQS -> Lambda -> DynamoDB mirror of orders, refunds and inventory levels (apps/core-worker) ---
    const core = new dynamodb.Table(this, 'CoreTable', {
      tableName: `jambo-${props.envName}-core`, partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING }, billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true }, timeToLiveAttribute: 'ttl', deletionProtection: prod, removalPolicy: removal,
    });
    const workerLogs = new logs.LogGroup(this, 'WorkerLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal });
    const worker = new lambda.Function(this, 'WebhookWorker', {
      functionName: `jambo-${props.envName}-webhook-worker`, runtime: lambda.Runtime.NODEJS_22_X, architecture: lambda.Architecture.ARM_64, handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../apps/core-worker/dist')), memorySize: 256, timeout: cdk.Duration.seconds(20), logGroup: workerLogs,
      environment: { CORE_TABLE: core.tableName },
    });
    core.grantReadWriteData(worker);
    worker.addEventSource(new SqsEventSource(webhooks.queue, { batchSize: 10, maxBatchingWindow: cdk.Duration.seconds(5), reportBatchItemFailures: true, maxConcurrency: 5 }));
    new cw.Alarm(this, 'WorkerErrors', { alarmName: `jambo-${props.envName}-webhook-worker-errors`, metric: worker.metricErrors({ period: cdk.Duration.minutes(5) }), threshold: 1, evaluationPeriods: 2, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING }).addAlarmAction(new cwActions.SnsAction(topic));
    // An order that cannot be mirrored (unmapped SKU, cancel after ship, bad payload) needs a person, so any such log line alarms.
    const exceptionMetric = new logs.MetricFilter(this, 'OrderExceptionFilter', { logGroup: workerLogs, metricNamespace: 'JAMBO', metricName: `OrderException-${props.envName}`, filterPattern: logs.FilterPattern.stringValue('$.event', '=', 'order_exception'), metricValue: '1' });
    new cw.Alarm(this, 'OrderExceptions', { alarmName: `jambo-${props.envName}-order-exception`, metric: exceptionMetric.metric({ statistic: 'Sum', period: cdk.Duration.minutes(5) }), threshold: 1, evaluationPeriods: 1, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING, alarmDescription: 'An order needs an operator (runbook: order exception)' }).addAlarmAction(new cwActions.SnsAction(topic));
    new cdk.CfnOutput(this, 'CoreTableName', { value: core.tableName });

    // --- waitlist: POST api.heyjambo.com/v1/waitlist (apps/waitlist). Write-only access: it can create signups and bump a counter, never read the list. ---
    const siteOrigins = [props.storefrontDomain, props.wwwDomain].filter(Boolean).map((h) => `https://${h}`);
    const waitlist = new lambda.Function(this, 'WaitlistFunction', {
      functionName: `jambo-${props.envName}-waitlist`, runtime: lambda.Runtime.NODEJS_22_X, architecture: lambda.Architecture.ARM_64, handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../apps/waitlist/dist')), memorySize: 128, timeout: cdk.Duration.seconds(5),
      logGroup: new logs.LogGroup(this, 'WaitlistLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal }),
      environment: { CORE_TABLE: core.tableName, ALLOWED_ORIGINS: siteOrigins.join(','), IP_HASH_SALT: props.ipHashSalt },
    });
    waitlist.addToRolePolicy(new iam.PolicyStatement({ actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem'], resources: [core.tableArn] }));
    api.addRoutes({ path: '/v1/waitlist', methods: [apigw.HttpMethod.POST, apigw.HttpMethod.OPTIONS], integration: new HttpLambdaIntegration('WaitlistIntegration', waitlist) });
    new cw.Alarm(this, 'WaitlistErrors', { alarmName: `jambo-${props.envName}-waitlist-errors`, metric: waitlist.metricErrors({ period: cdk.Duration.minutes(5) }), threshold: 1, evaluationPeriods: 2, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING }).addAlarmAction(new cwActions.SnsAction(topic));

    // --- PostgreSQL (prod by default; elsewhere only on request, because staging is ephemeral) ---
    if (props.deployDatabase) {
      const vpc = new ec2.Vpc(this, 'Vpc', { maxAzs: 2, natGateways: 0, subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }, { name: 'isolated', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 }],
        gatewayEndpoints: { S3: { service: ec2.GatewayVpcEndpointAwsService.S3 }, DynamoDB: { service: ec2.GatewayVpcEndpointAwsService.DYNAMODB } } });
      new logs.LogGroup(this, 'PostgresLogs', { logGroupName: `/aws/rds/instance/jambo-${props.envName}-pg/postgresql`, retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal });
      const db = new rds.DatabaseInstance(this, 'Postgres', {
        instanceIdentifier: `jambo-${props.envName}-pg`, engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16_13 }),
        instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO), allocatedStorage: 20, storageType: rds.StorageType.GP3, storageEncrypted: true,
        vpc, vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED }, publiclyAccessible: false, multiAz: props.multiAz,
        credentials: rds.Credentials.fromGeneratedSecret('jambo_admin', { secretName: `jambo/${props.envName}/db-admin` }),
        databaseName: 'jambo', backupRetention: cdk.Duration.days(prod ? 7 : 1), deleteAutomatedBackups: !prod, deletionProtection: prod, removalPolicy: prod ? cdk.RemovalPolicy.SNAPSHOT : cdk.RemovalPolicy.DESTROY,
        cloudwatchLogsExports: ['postgresql'], autoMinorVersionUpgrade: true, enablePerformanceInsights: false,
      });
      new cw.Alarm(this, 'DbCpu', { alarmName: `jambo-${props.envName}-db-cpu`, metric: db.metricCPUUtilization({ period: cdk.Duration.minutes(5) }), threshold: 80, evaluationPeriods: 3, comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD }).addAlarmAction(new cwActions.SnsAction(topic));
      new cw.Alarm(this, 'DbFreeStorage', { alarmName: `jambo-${props.envName}-db-free-storage`, metric: db.metricFreeStorageSpace({ period: cdk.Duration.minutes(15) }), threshold: 4 * 1024 ** 3, evaluationPeriods: 1, comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD }).addAlarmAction(new cwActions.SnsAction(topic));
      new cdk.CfnOutput(this, 'DbEndpoint', { value: db.dbInstanceEndpointAddress });
    }

    new cdk.CfnOutput(this, 'ApiCnameTarget', { value: domain.regionalDomainName, description: 'Create CNAME api.heyjambo.com -> this value at the DNS provider' });
    new cdk.CfnOutput(this, 'WebhookQueueUrl', { value: webhooks.queue.queueUrl });
    new cdk.CfnOutput(this, 'ArtworkBucketName', { value: artwork.bucketName });
  }
}
module.exports = { PlatformStack };
