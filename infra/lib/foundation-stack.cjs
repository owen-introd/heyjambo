const cdk = require('aws-cdk-lib');
const iam = require('aws-cdk-lib/aws-iam');
const budgets = require('aws-cdk-lib/aws-budgets');
const ce = require('aws-cdk-lib/aws-ce');
const s3 = require('aws-cdk-lib/aws-s3');
const cloudtrail = require('aws-cdk-lib/aws-cloudtrail');

// Account-level guardrails: budgets at 50/75/100 USD, cost anomaly detection, GitHub OIDC deploy roles (no long-lived keys).
class FoundationStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const subscribers = [{ subscriptionType: 'EMAIL', address: props.alertEmail }];

    for (const limit of [50, 75, 100]) {
      new budgets.CfnBudget(this, `Budget${limit}`, {
        budget: { budgetName: `jambo-monthly-${limit}-usd`, budgetType: 'COST', timeUnit: 'MONTHLY', budgetLimit: { amount: limit, unit: 'USD' } },
        notificationsWithSubscribers: [
          { notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' }, subscribers },
          ...(limit === 100 ? [{ notification: { notificationType: 'FORECASTED', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' }, subscribers }] : []),
        ],
      });
    }

    const monitor = new ce.CfnAnomalyMonitor(this, 'ServiceAnomalyMonitor', { monitorName: 'jambo-service-anomalies', monitorType: 'DIMENSIONAL', monitorDimension: 'SERVICE' });
    new ce.CfnAnomalySubscription(this, 'AnomalyAlerts', {
      subscriptionName: 'jambo-anomaly-alerts', frequency: 'DAILY', monitorArnList: [monitor.attrMonitorArn],
      subscribers: [{ type: 'EMAIL', address: props.alertEmail }],
      thresholdExpression: JSON.stringify({ Dimensions: { Key: 'ANOMALY_TOTAL_IMPACT_ABSOLUTE', MatchOptions: ['GREATER_THAN_OR_EQUAL'], Values: ['10'] } }),
    });

    // Audit trail of every management API call. One trail with management events only: the first copy of management events has no
    // CloudTrail charge, and the log bucket expires objects after 90 days so storage stays negligible.
    const trailBucket = new s3.Bucket(this, 'TrailBucket', { versioned: true, encryption: s3.BucketEncryption.S3_MANAGED, enforceSSL: true, blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      lifecycleRules: [{ expiration: cdk.Duration.days(90), noncurrentVersionExpiration: cdk.Duration.days(30) }], removalPolicy: cdk.RemovalPolicy.RETAIN });
    new cloudtrail.Trail(this, 'AuditTrail', { trailName: 'jambo-audit', bucket: trailBucket, isMultiRegionTrail: false, includeGlobalServiceEvents: true, enableFileValidation: true, managementEvents: cloudtrail.ReadWriteType.ALL });

    // GitHub Actions authenticates with short-lived OIDC tokens. Trust is limited to ONE repository and to the named GitHub Environment,
    // so the production role can only be assumed by a job that passed the environment's required-reviewer approval.
    const provider = new iam.CfnOIDCProvider(this, 'GithubOidc', { url: 'https://token.actions.githubusercontent.com', clientIdList: ['sts.amazonaws.com'] });
    for (const environment of ['staging', 'prod']) {
      const role = new iam.CfnRole(this, `DeployRole-${environment}`, {
        roleName: `jambo-github-deploy-${environment}`, maxSessionDuration: 3600,
        assumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'sts:AssumeRoleWithWebIdentity', Principal: { Federated: provider.attrArn },
          Condition: { StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
                       StringLike: { 'token.actions.githubusercontent.com:sub': `repo:${props.githubRepo}:environment:${environment}` } } }] },
        policies: [{ policyName: 'AssumeCdkBootstrapRolesOnly', policyDocument: { Version: '2012-10-17', Statement: [
          { Effect: 'Allow', Action: 'sts:AssumeRole', Resource: `arn:aws:iam::${this.account}:role/cdk-*` } ] } }],
      });
      new cdk.CfnOutput(this, `DeployRoleArn-${environment}`, { value: role.attrArn, description: `Set as the GitHub environment variable AWS_DEPLOY_ROLE_ARN for ${environment}` });
    }
  }
}
module.exports = { FoundationStack };
