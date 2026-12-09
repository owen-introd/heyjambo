// DynamoDB store (core table). Keys:
//   WL#<sku>#<sha256(email)>   { email, sku, consentVersion, consentAt, source, status: 'unconfirmed' }   conditional create: the first consent wins
//   RL#<day>#<ipHash>          { n, ttl }                                                                  atomic counter, expires after 2 days
// `send` and `cmd` are injected so tests run without the AWS SDK.
import { createHash } from 'node:crypto';

const isCondFail = (e) => e && (e.name === 'ConditionalCheckFailedException' || e.__type?.endsWith('ConditionalCheckFailedException'));
export const signupKey = (sku, email) => `WL#${sku}#${createHash('sha256').update(email).digest('hex')}`;

export function createWaitlistStore({ tableName, send, cmd, now = () => Date.now() }) {
  return {
    async putSignup(s) {
      try {
        await send(new cmd.Put({ TableName: tableName, Item: { pk: signupKey(s.sku, s.email), ...s, status: 'unconfirmed' }, ConditionExpression: 'attribute_not_exists(pk)' }));
        return 'created';
      } catch (e) { if (isCondFail(e)) return 'exists'; throw e; }
    },
    async bumpIp(key) {
      const out = await send(new cmd.Update({ TableName: tableName, Key: { pk: `RL#${key}` }, UpdateExpression: 'ADD n :one SET #t = if_not_exists(#t, :ttl)',
        ExpressionAttributeNames: { '#t': 'ttl' }, ExpressionAttributeValues: { ':one': 1, ':ttl': Math.floor(now() / 1000) + 2 * 86400 }, ReturnValues: 'UPDATED_NEW' }));
      return out.Attributes.n;
    },
  };
}
