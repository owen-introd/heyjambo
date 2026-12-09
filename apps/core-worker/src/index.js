import { createWorker } from './processor.js';
import { createDynamoRepo } from './repo-dynamo.js';

let cached;
export const handler = async (event) => {
  if (!cached) {
    const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient, GetCommand, PutCommand } = await import('@aws-sdk/lib-dynamodb');
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
    cached = createWorker({ repo: createDynamoRepo({ tableName: process.env.CORE_TABLE, send: (c) => doc.send(c), cmd: { Get: GetCommand, Put: PutCommand } }) });
  }
  return cached(event);
};
