// Permanent production hostnames (decision D-2). Non-prod environments get their own hostnames because a CloudFront alias can belong to only
// one distribution: staging must never claim hello.heyjambo.com. Chips are only ever encoded with the PRODUCTION host.
function hostnamesFor(envName) {
  if (envName === 'prod') return { helloDomain: 'hello.heyjambo.com', apiDomain: 'api.heyjambo.com' };
  return { helloDomain: `hello-${envName}.heyjambo.com`, apiDomain: `api-${envName}.heyjambo.com` };
}
module.exports = { hostnamesFor };
