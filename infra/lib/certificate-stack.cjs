const cdk = require('aws-cdk-lib');
const acm = require('aws-cdk-lib/aws-certificatemanager');

// One certificate for the public hostnames. DNS stays at Cloudflare (existing DNS), so validation CNAMEs are created manually from the
// CloudFormation outputs/console: the stack waits until they exist. Deploying this stack FIRST keeps resolver deployments unblocked.
class CertificateStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    this.certificate = new acm.Certificate(this, 'PublicCertificate', {
      domainName: props.helloDomain,
      subjectAlternativeNames: [props.apiDomain],
      validation: acm.CertificateValidation.fromDns(),   // no hosted zone: validation records are added in Cloudflare
    });
    new cdk.CfnOutput(this, 'CertificateArn', { value: this.certificate.certificateArn, description: 'Add the DNS validation CNAMEs shown in ACM at the DNS provider' });
  }
}
module.exports = { CertificateStack };
