import { createHandler } from './handler.js';
import { createWaitlistStore } from './store.js';

let cached;
export const handler = async (event) => {
  if (!cached) {
    const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient, PutCommand, UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
    cached = createHandler({
      store: createWaitlistStore({ tableName: process.env.CORE_TABLE, send: (c) => doc.send(c), cmd: { Put: PutCommand, Update: UpdateCommand } }),
      allowedOrigins: String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
      ipSalt: process.env.IP_HASH_SALT || 'unset',
    });
  }
  return cached(event);
};
