import { createWebhookHandler } from './handler.js';

let cached; let secretCache;
async function getSecret() {
  if (secretCache && secretCache.expires > Date.now()) return secretCache.value;
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const out = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: process.env.SHOPIFY_WEBHOOK_SECRET_ARN }));
  secretCache = { value: out.SecretString, expires: Date.now() + 5 * 60 * 1000 };
  return secretCache.value;
}
async function makeQueue() {
  const { SQSClient, SendMessageCommand } = await import('@aws-sdk/client-sqs');
  const sqs = new SQSClient({});
  return { send: (m) => sqs.send(new SendMessageCommand({ QueueUrl: process.env.WEBHOOK_QUEUE_URL, MessageBody: JSON.stringify(m), MessageAttributes: { provider: { DataType: 'String', StringValue: m.provider }, topic: { DataType: 'String', StringValue: m.topic } } })) };
}
export const handler = async (event) => {
  cached ??= createWebhookHandler({ getSecret, queue: await makeQueue(), expectedShop: process.env.SHOPIFY_SHOP_DOMAIN });
  return cached(event);
};
