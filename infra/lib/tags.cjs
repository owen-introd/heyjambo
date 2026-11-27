const cdk = require('aws-cdk-lib');
// Cost-allocation tags written INTO the templates (StackProps.tags would only exist as deploy-time stack tags, invisible to offline tests).
// The founder must also ACTIVATE these keys in Billing > Cost allocation tags before they appear in Cost Explorer (see Founder Action Register).
function applyTags(scope, envName) {
  const t = cdk.Tags.of(scope);
  t.add('Project', 'JAMBO'); t.add('Environment', envName); t.add('Owner', 'HeyJambo Inc.'); t.add('ManagedBy', 'cdk'); t.add('CostCenter', 'heyjambo-platform');
}
module.exports = { applyTags };
