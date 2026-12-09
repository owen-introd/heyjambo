#!/usr/bin/env node
// Operator CLI for device provisioning and the resolver route table. Dry-run by default; nothing touches AWS unless --apply is given.
//
//   node scripts/provision.mjs generate  --type card --chip NTAG213 --count 100 --batch B-2027-01 [--out out/provisioning]
//       -> <out>/<batch>/supplier-manifest.csv   send to the supplier (token, URL, NDEF hex only)
//          <out>/<batch>/devices.json            internal device records (claim hashes, no claim codes)
//          <out>/<batch>/claim-codes.csv         SECRET: package inserts only. Mode 0600. Never commit, never email.
//          <out>/<batch>/routes.json             resolver route items
//   node scripts/provision.mjs reconcile --dir <out>/<batch> --readback readback.csv
//       Marks devices programmed only if the supplier read-back matches the manifest exactly.
//   node scripts/provision.mjs load --dir <out>/<batch> --table jambo-prod-routes [--apply --confirm-table jambo-prod-routes] [--region us-east-1]
//       Plans (default) or writes route items. --apply needs AWS credentials and the table name typed twice.
//
// STATUS: Code implemented; locally tested. Never run against AWS. The encoding gate (decision D-2) must be signed off before any chip is encoded.
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { provisionBatch, parseReadbackCsv, applyReadback } from '../packages/domain/src/provisioning.js';
import { routeItem, planRouteLoad, applyRouteLoad } from '../packages/domain/src/routes.js';
import { buildSupplierManifest } from '../packages/domain/src/nfc.js';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) { console.error(`unexpected argument ${rest[i]}`); process.exit(2); }
  const k = rest[i].slice(2);
  const next = rest[i + 1];
  if (next === undefined || next.startsWith('--')) flags[k] = true; else { flags[k] = next; i++; }
}
const need = (k) => { if (flags[k] === undefined || flags[k] === true) { console.error(`missing --${k}`); process.exit(2); } return flags[k]; };
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const write = (p, data, mode) => { writeFileSync(p, data); if (mode) chmodSync(p, mode); };

async function generate() {
  const out = resolve(flags.out || 'out/provisioning');
  const batchId = need('batch');
  const dir = join(out, batchId);
  if (existsSync(dir)) { console.error(`refusing to overwrite ${dir}: a batch is generated once`); process.exit(1); }
  const b = provisionBatch({ type: need('type'), chip: need('chip'), count: Number(need('count')), batchId });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  write(join(dir, 'supplier-manifest.csv'), b.manifest.csv);
  write(join(dir, 'devices.json'), JSON.stringify(b.devices, null, 1), 0o600);
  write(join(dir, 'claim-codes.csv'), ['token,claim_code', ...b.claimCodes.map((c) => `${c.token},${c.code}`)].join('\n') + '\n', 0o600);
  write(join(dir, 'routes.json'), JSON.stringify(b.routes, null, 1));
  console.log(JSON.stringify({ ...b.summary, dir, note: 'claim-codes.csv is secret; send only supplier-manifest.csv to the supplier' }, null, 1));
}

async function reconcile() {
  const dir = resolve(need('dir'));
  const devices = readJson(join(dir, 'devices.json'));
  const rows = buildSupplierManifest(devices).rows;
  const readback = parseReadbackCsv(readFileSync(resolve(need('readback')), 'utf8'));
  const res = applyReadback(devices, rows, readback);
  write(join(dir, 'reconcile-report.json'), JSON.stringify(res.report, null, 1));
  if (!res.ok) { console.error(JSON.stringify(res.report, null, 1)); console.error('NOT programmed: fix the issues above with the supplier and reconcile again. Nothing was changed.'); process.exit(1); }
  write(join(dir, 'devices.json'), JSON.stringify(res.devices, null, 1), 0o600);
  write(join(dir, 'routes.json'), JSON.stringify(res.devices.map((d) => routeItem(d)), null, 1));
  console.log(`reconciled ${res.devices.length} devices: all programmed`);
}

async function loadRoutes() {
  const dir = resolve(need('dir'));
  const table = need('table');
  const desired = readJson(join(dir, 'routes.json'));
  const apply = flags.apply === true;
  if (apply && flags['confirm-table'] !== table) { console.error('--apply requires --confirm-table with the same table name'); process.exit(2); }
  let existing = new Map();
  let batchWrite;
  if (apply || flags.compare === true) {
    const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient, BatchGetCommand, BatchWriteCommand } = await import('@aws-sdk/lib-dynamodb');
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: flags.region || 'us-east-1' }));
    for (let i = 0; i < desired.length; i += 100) {
      const keys = desired.slice(i, i + 100).map((d) => ({ pk: d.pk }));
      const out = await doc.send(new BatchGetCommand({ RequestItems: { [table]: { Keys: keys } } }));
      for (const it of out.Responses?.[table] || []) existing.set(it.pk, it);
    }
    batchWrite = (RequestItems) => doc.send(new BatchWriteCommand({ RequestItems }));
  }
  const plan = planRouteLoad(existing, desired);
  const summary = { table, create: plan.create.length, update: plan.update.length, unchanged: plan.unchanged.length, blocked: plan.blocked };
  if (!apply) { console.log(JSON.stringify({ mode: 'dry-run (nothing written)', ...summary }, null, 1)); return; }
  if (plan.blocked.length) { console.error(JSON.stringify(summary, null, 1)); console.error('refusing: some routes would revive a revoked or scrapped device'); process.exit(1); }
  const res = await applyRouteLoad({ batchWrite, tableName: table, items: [...plan.create, ...plan.update] });
  console.log(JSON.stringify({ mode: 'applied', ...summary, written: res.written }, null, 1));
}

const commands = { generate, reconcile, load: loadRoutes };
if (!commands[cmd]) { console.error('usage: provision.mjs generate|reconcile|load  (see the header of this file)'); process.exit(2); }
try { await commands[cmd](); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
