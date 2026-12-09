const cdk = require('aws-cdk-lib');
const fs = require('node:fs');
const path = require('node:path');
const s3 = require('aws-cdk-lib/aws-s3');
const s3deploy = require('aws-cdk-lib/aws-s3-deployment');
const acm = require('aws-cdk-lib/aws-certificatemanager');
const cloudfront = require('aws-cdk-lib/aws-cloudfront');
const origins = require('aws-cdk-lib/aws-cloudfront-origins');

// STOREFRONT HOSTING (BL-31): private S3 bucket behind CloudFront (origin access control, no public bucket), for apps/storefront.
// Created ONLY with -c storefront=true. heyjambo.com is connected to Shopify today; claiming it here is a launch-path decision (FA-036).
// Site files are published by the CDK deployment itself (bootstrap roles), so the GitHub deploy role needs no S3 permission.
// If apps/storefront/dist does not exist at synth time (for example CI), no site files are deployed: the bucket and distribution still synth.
class StorefrontStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const prod = props.envName === 'prod';
    const hosts = [props.storefrontDomain, props.wwwDomain].filter(Boolean);

    const certificate = new acm.Certificate(this, 'StorefrontCertificate', {
      domainName: props.storefrontDomain, subjectAlternativeNames: props.wwwDomain ? [props.wwwDomain] : undefined,
      validation: acm.CertificateValidation.fromDns(),   // DNS stays at Cloudflare: add the validation CNAMEs by hand
    });

    const bucket = new s3.Bucket(this, 'SiteBucket', {
      encryption: s3.BucketEncryption.S3_MANAGED, enforceSSL: true, blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, versioned: true,
      lifecycleRules: [{ noncurrentVersionExpiration: cdk.Duration.days(30) }], removalPolicy: prod ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY, autoDeleteObjects: !prod,
    });

    // www -> apex permanent redirect, done at the edge so it never reaches the bucket
    const redirectFn = props.wwwDomain ? new cloudfront.Function(this, 'WwwRedirect', {
      comment: 'Redirect www to the apex domain',
      code: cloudfront.FunctionCode.fromInline(`function handler(event){var r=event.request;var h=r.headers.host&&r.headers.host.value;if(h==='${props.wwwDomain}'){var qs=Object.keys(r.querystring||{}).map(function(k){var q=r.querystring[k];return q.value===''?k:k+'='+q.value;}).join('&');return{statusCode:301,statusDescription:'Moved Permanently',headers:{location:{value:'https://${props.storefrontDomain}'+r.uri+(qs?'?'+qs:'')}}};}return r;}`),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    }) : null;

    const headers = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      responseHeadersPolicyName: `jambo-${props.envName}-storefront-headers`,
      securityHeadersBehavior: {
        strictTransportSecurity: { accessControlMaxAge: cdk.Duration.days(365), includeSubdomains: true, override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
      },
      customHeadersBehavior: { customHeaders: [{ header: 'permissions-policy', value: 'camera=(), microphone=(), geolocation=(), payment=(self)', override: true }] },
    });

    // HTML: short cache (the deployment invalidates on every release). Hashed assets under /assets are immutable for a year.
    const htmlCache = new cloudfront.CachePolicy(this, 'HtmlCache', { cachePolicyName: `jambo-${props.envName}-storefront-html`, defaultTtl: cdk.Duration.minutes(5), minTtl: cdk.Duration.seconds(0), maxTtl: cdk.Duration.minutes(30), enableAcceptEncodingGzip: true, enableAcceptEncodingBrotli: true });
    const origin = origins.S3BucketOrigin.withOriginAccessControl(bucket);
    const common = { viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS, allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD, compress: true, responseHeadersPolicy: headers };
    const fnAssoc = redirectFn ? [{ function: redirectFn, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }] : undefined;

    this.distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      comment: `jambo-${props.envName} storefront`, domainNames: hosts, certificate, defaultRootObject: 'index.html',
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021, httpVersion: cloudfront.HttpVersion.HTTP2_AND_3, priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: { origin, ...common, cachePolicy: htmlCache, functionAssociations: fnAssoc },
      additionalBehaviors: { '/assets/*': { origin, ...common, cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED, functionAssociations: fnAssoc } },
      errorResponses: [{ httpStatus: 403, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: cdk.Duration.minutes(1) }, { httpStatus: 404, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: cdk.Duration.minutes(1) }],
    });

    const dist = props.siteAssetPath || path.join(__dirname, '../../apps/storefront/dist');
    if (fs.existsSync(path.join(dist, 'index.html'))) {
      new s3deploy.BucketDeployment(this, 'SiteFiles', { sources: [s3deploy.Source.asset(dist)], destinationBucket: bucket, distribution: this.distribution, distributionPaths: ['/*'], prune: true });
    } else {
      cdk.Annotations.of(this).addInfo('apps/storefront/dist not found at synth time: no site files will be deployed by this synth.');
    }

    new cdk.CfnOutput(this, 'StorefrontCnameTarget', { value: this.distribution.distributionDomainName, description: `Create CNAME ${hosts.join(' and ')} -> this value at the DNS provider (DNS only, no proxy). heyjambo.com points at Shopify until FA-036 chooses the custom storefront.` });
    new cdk.CfnOutput(this, 'StorefrontBucketName', { value: bucket.bucketName });
  }
}
module.exports = { StorefrontStack };
