import { createHandler } from './handler.js';
import { createDynamoStore } from './store.js';

let cached;
export const handler = async (event) => {
  cached ??= createHandler({ store: await createDynamoStore({ tableName: process.env.ROUTES_TABLE }), ipSalt: process.env.IP_HASH_SALT || 'unset' });
  return cached(event);
};
