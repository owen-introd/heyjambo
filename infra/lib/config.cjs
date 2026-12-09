// Permanent production hostnames (decision D-2). Non-prod environments get their own hostnames because a CloudFront alias can belong to only
// one distribution: staging must never claim hello.heyjambo.com. Chips are only ever encoded with the PRODUCTION host.
function hostnamesFor(envName) {
  if (envName === 'prod') return { helloDomain: 'hello.heyjambo.com', apiDomain: 'api.heyjambo.com' };
  return { helloDomain: `hello-${envName}.heyjambo.com`, apiDomain: `api-${envName}.heyjambo.com` };
}
module.exports = { hostnamesFor };

// Storefront hostnames (only used when the custom storefront is chosen as the launch path, decision FA-036).
// heyjambo.com is currently connected to Shopify; the storefront stack is never created unless explicitly requested with -c storefront=true.
function storefrontHostnamesFor(envName) {
  if (envName === 'prod') return { storefrontDomain: 'heyjambo.com', wwwDomain: 'www.heyjambo.com' };
  return { storefrontDomain: `shop-${envName}.heyjambo.com`, wwwDomain: null };
}
module.exports.storefrontHostnamesFor = storefrontHostnamesFor;
