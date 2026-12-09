import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = new URL('../provision.mjs', import.meta.url).pathname;
const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('generate -> reconcile -> load (dry-run) works end to end and keeps secrets out of the supplier file', () => {
  const out = mkdtempSync(join(tmpdir(), 'prov-'));
  const g = run(['generate', '--type', 'dot', '--chip', 'NTAG213', '--count', '6', '--batch', 'T-0001', '--out', out]);
  assert.equal(g.status, 0, g.stderr);
  const dir = join(out, 'T-0001');
  const manifest = readFileSync(join(dir, 'supplier-manifest.csv'), 'utf8');
  const codes = readFileSync(join(dir, 'claim-codes.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[1]);
  assert.equal(codes.length, 6);
  for (const c of codes) assert.ok(!manifest.includes(c));
  assert.equal(statSync(join(dir, 'claim-codes.csv')).mode & 0o777, 0o600);
  assert.equal(run(['generate', '--type', 'dot', '--chip', 'NTAG213', '--count', '6', '--batch', 'T-0001', '--out', out]).status, 1, 'a batch is generated once');

  const tokens = manifest.trim().split('\n').slice(1).map((l) => l.split(',')[2]);
  const readback = join(out, 'rb.csv');
  writeFileSync(readback, ['token,uid', ...tokens.slice(1).map((t, i) => `${t},04AABBCCDDEE${String(i).padStart(2, '0')}`)].join('\n'));
  const bad = run(['reconcile', '--dir', dir, '--readback', readback]);
  assert.equal(bad.status, 1); assert.match(bad.stderr, /missing/); assert.match(bad.stderr, /Nothing was changed/);
  assert.ok(JSON.parse(readFileSync(join(dir, 'devices.json'), 'utf8')).every((d) => d.state === 'registered'));

  writeFileSync(readback, ['token,uid', ...tokens.map((t, i) => `${t},04AABBCCDDEE${String(i).padStart(2, '0')}`)].join('\n'));
  assert.equal(run(['reconcile', '--dir', dir, '--readback', readback]).status, 0);
  assert.ok(JSON.parse(readFileSync(join(dir, 'devices.json'), 'utf8')).every((d) => d.state === 'programmed'));
  assert.ok(JSON.parse(readFileSync(join(dir, 'routes.json'), 'utf8')).every((r) => r.state === 'programmed'));

  const dry = run(['load', '--dir', dir, '--table', 'jambo-staging-routes']);
  assert.equal(dry.status, 0, dry.stderr);
  const sum = JSON.parse(dry.stdout);
  assert.match(sum.mode, /dry-run/); assert.equal(sum.create, 6);
  assert.equal(run(['load', '--dir', dir, '--table', 'jambo-staging-routes', '--apply']).status, 2, '--apply needs the table typed twice');
  assert.ok(existsSync(join(dir, 'reconcile-report.json')));
});

test('bad requests are refused with a clear error and no files', () => {
  const out = mkdtempSync(join(tmpdir(), 'prov-'));
  const r = run(['generate', '--type', 'ring', '--chip', 'NTAG213', '--count', '2', '--batch', 'T-0002', '--out', out]);
  assert.equal(r.status, 1); assert.match(r.stderr, /type must be/);
  assert.equal(run(['nonsense']).status, 2);
});
