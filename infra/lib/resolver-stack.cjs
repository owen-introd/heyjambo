const cdk = require('aws-cdk-lib');
const path = require('node:path');
const lambda = require('aws-cdk-lib/aws-lambda');
const logs = require('aws-cdk-lib/aws-logs');
const dynamodb = require('aws-cdk-lib/aws-dynamodb');
const apigw = require('aws-cdk-lib/aws-apigatewayv2');
const { HttpLambdaIntegration } = require('aws-cdk-lib/aws-apigatewayv2-integrations');
const cloudfront = require('aws-cdk-lib/aws-cloudfront');
const origins = require('aws-cdk-lib/aws-cloudfront-origins');
const cw = require('aws-cdk-lib/aws-cloudwatch');
const cwActions = require('aws-cdk-lib/aws-cloudwatch-actions');
const sns = require('aws-cdk-lib/aws-sns');
const subs = require('aws-cdk-lib/aws-sns-subscriptions');
const wafv2 = require('aws-cdk-lib/aws-wafv2');
const events = require('aws-cdk-lib/aws-events');
const eventTargets = require('aws-cdk-lib/aws-events-targets');

// PERMANENT NFC/QR resolver for https://hello.heyjambo.com. Deliberately independent of Shopify AND of the Core database:
// CloudFront -> API Gateway HTTP API -> Lambda -> DynamoDB route table. If the storefront or Core is down, taps still work.
class ResolverStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const prod = props.envName === 'prod';

    const table = new dynamodb.Table(this, 'RoutesTable', {
      tableName: `jambo-${props.envName}-routes`, partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST, pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: prod, removalPolicy: prod ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const fn = new lambda.Function(this, 'ResolverFunction', {
      functionName: `jambo-${props.envName}-resolver`, runtime: lambda.Runtime.NODEJS_22_X, architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler', code: lambda.Code.fromAsset(path.join(__dirname, '../../apps/edge-resolver/dist')),
      memorySize: 128, timeout: cdk.Duration.seconds(3), logGroup: new logs.LogGroup(this, 'ResolverLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: prod ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY }),
      environment: { ROUTES_TABLE: table.tableName, IP_HASH_SALT: props.ipHashSalt, NODE_OPTIONS: '--enable-source-maps' },
    });
    table.grantReadData(fn);

    const api = new apigw.HttpApi(this, 'ResolverApi', { apiName: `jambo-${props.envName}-resolver`, createDefaultStage: false });
    const integration = new HttpLambdaIntegration('ResolverIntegration', fn);
    api.addRoutes({ path: '/{proxy+}', methods: [apigw.HttpMethod.GET, apigw.HttpMethod.HEAD], integration });
    api.addRoutes({ path: '/', methods: [apigw.HttpMethod.GET, apigw.HttpMethod.HEAD], integration });
    const stage = new apigw.HttpStage(this, 'DefaultStage', { httpApi: api, stageName: '$default', autoDeploy: true, throttle: { rateLimit: 500, burstLimit: 1000 } });

    const apiHost = cdk.Fn.select(2, cdk.Fn.split('/', api.apiEndpoint));
    const originRequest = new cloudfront.OriginRequestPolicy(this, 'ForwardGeoAndUa', {
      originRequestPolicyName: `jambo-${props.envName}-forward-geo-ua`,
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList('CloudFront-Viewer-Country', 'User-Agent'),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
    });

    let webAclArn;
    if (props.enableWaf) {   // optional and OFF by default: WAF has a monthly floor that matters under the $100 budget. CloudFront WAF must be in us-east-1.
      const acl = new wafv2.CfnWebACL(this, 'ResolverWaf', {
        scope: 'CLOUDFRONT', defaultAction: { allow: {} }, name: `jambo-${props.envName}-resolver`,
        visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: `jambo-${props.envName}-resolver`, sampledRequestsEnabled: true },
        rules: [{ name: 'RateLimitPerIp', priority: 1, action: { block: {} }, statement: { rateBasedStatement: { limit: 600, aggregateKeyType: 'IP' } },
          visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'rate-limit-per-ip', sampledRequestsEnabled: true } }],
      });
      webAclArn = acl.attrArn;
    }

    const distribution = new cloudfront.Distribution(this, 'HelloDistribution', {
      comment: `jambo-${props.envName} hello resolver`, domainNames: [props.helloDomain], certificate: props.certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021, httpVersion: cloudfront.HttpVersion.HTTP2_AND_3, priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      webAclId: webAclArn,
      defaultBehavior: {
        origin: new origins.HttpOrigin(apiHost, { protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS, allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.USE_ORIGIN_CACHE_CONTROL_HEADERS, originRequestPolicy: originRequest, compress: true,
      },
    });

    const topic = new sns.Topic(this, 'AlertTopic', { topicName: `jambo-${props.envName}-alerts` });
    topic.addSubscription(new subs.EmailSubscription(props.alertEmail));
    const alarm = (name, metric, threshold, evals, desc) => new cw.Alarm(this, name, { alarmName: `jambo-${props.envName}-${name}`, metric, threshold, evaluationPeriods: evals, datapointsToAlarm: Math.min(evals, 2), comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, treatMissingData: cw.TreatMissingData.NOT_BREACHING, alarmDescription: desc }).addAlarmAction(new cwActions.SnsAction(topic));
    alarm('resolver-errors', fn.metricErrors({ period: cdk.Duration.minutes(5) }), 1, 3, 'Resolver Lambda errors: taps may be degraded (runbook: resolver outage)');
    alarm('resolver-throttles', fn.metricThrottles({ period: cdk.Duration.minutes(5) }), 1, 3, 'Resolver Lambda throttled');
    alarm('resolver-latency-p95', fn.metricDuration({ period: cdk.Duration.minutes(5), statistic: 'p95' }), 1000, 3, 'Resolver p95 duration over 1s');
    alarm('resolver-api-5xx', new cw.Metric({ namespace: 'AWS/ApiGateway', metricName: '5xx', dimensionsMap: { ApiId: api.apiId }, statistic: 'Sum', period: cdk.Duration.minutes(5) }), 5, 2, 'Resolver API 5xx responses');

    // Synthetic check (BL-05): every minute, from outside, /healthz and an unknown-token tap through the PUBLIC hostname. OFF by default because it
    // fails until the DNS CNAME exists (FA-008); enable with -c syntheticCheck=true once hello.heyjambo.com resolves.
    if (props.syntheticCheck) {
      const checkFn = new lambda.Function(this, 'SyntheticCheck', {
        functionName: `jambo-${props.envName}-synthetic-check`, runtime: lambda.Runtime.NODEJS_22_X, architecture: lambda.Architecture.ARM_64, handler: 'index.handler',
        code: lambda.Code.fromAsset(path.join(__dirname, '../../apps/synthetic-check/dist')), memorySize: 128, timeout: cdk.Duration.seconds(15),
        logGroup: new logs.LogGroup(this, 'SyntheticLogs', { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: cdk.RemovalPolicy.DESTROY }),
        environment: { CHECK_HOST: props.helloDomain, ENV_NAME: props.envName },
      });
      new events.Rule(this, 'SyntheticSchedule', { ruleName: `jambo-${props.envName}-synthetic-1m`, schedule: events.Schedule.rate(cdk.Duration.minutes(1)), targets: [new eventTargets.LambdaFunction(checkFn)] });
      for (const check of ['healthz', 'unknown_token_fails_soft']) {
        new cw.Alarm(this, `Synthetic-${check}`, {
          alarmName: `jambo-${props.envName}-synthetic-${check}`,
          metric: new cw.Metric({ namespace: 'JAMBO', metricName: 'CheckSuccess', dimensionsMap: { Env: props.envName, Check: check }, statistic: 'Minimum', period: cdk.Duration.minutes(1) }),
          threshold: 1, evaluationPeriods: 3, datapointsToAlarm: 3, comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD, treatMissingData: cw.TreatMissingData.BREACHING,
          alarmDescription: `Public resolver check "${check}" failed 3 minutes running (runbook: resolver outage). Missing data counts as failure.`,
        }).addAlarmAction(new cwActions.SnsAction(topic));
      }
    }

    new cdk.CfnOutput(this, 'HelloCnameTarget', { value: distribution.distributionDomainName, description: 'Create CNAME hello.heyjambo.com -> this value at the DNS provider (DNS only, no proxy)' });
    new cdk.CfnOutput(this, 'RoutesTableName', { value: table.tableName });
    new cdk.CfnOutput(this, 'ResolverApiEndpoint', { value: api.apiEndpoint });
  }
}
module.exports = { ResolverStack };
