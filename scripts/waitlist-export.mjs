#!/usr/bin/env node
// Export waitlist signups to CSV. Read-only. Needs AWS credentials with dynamodb:Scan on the core table.
//   node scripts/waitlist-export.mjs --table jambo-prod-core [--region us-east-1] > waitlist.csv
// The file contains personal data: store it where the founder keeps customer data, never in the repository or in chat.
// A table scan is fine at launch scale (thousands of rows); revisit if the list grows past tens of thousands.
import { signupsToCsv } from '../apps/waitlist/src/export.js';

const args = process.argv.slice(2);
const flag = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const table = flag('table');
if (!table) { console.error('usage: waitlist-export.mjs --table <core table> [--region us-east-1]'); process.exit(2); }
const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand } = await import('@aws-sdk/lib-dynamodb');
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: flag('region') || 'us-east-1' }));
const items = []; let key;
do {
  const out = await doc.send(new ScanCommand({ TableName: table, FilterExpression: 'begins_with(pk, :p)', ExpressionAttributeValues: { ':p': 'WL#' }, ExclusiveStartKey: key }));
  items.push(...(out.Items || [])); key = out.LastEvaluatedKey;
} while (key);
process.stdout.write(signupsToCsv(items));
console.error(`exported ${items.length} signups`);
