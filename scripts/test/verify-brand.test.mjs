import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyFile, findLogoFiles } from '../verify-brand.mjs';

test('a file with an approved name and matching hash passes', () => {
  const d = mkdtempSync(join(tmpdir(), 'brand-')); const f = join(d, 'JAMBO_Symbol.svg'); writeFileSync(f, '<svg/>');
  const table = { 'JAMBO_Symbol.svg': createHash('sha256').update('<svg/>').digest('hex') };
  assert.equal(verifyFile(f, table).ok, true);
});
test('an altered logo (redrawn, recolored or regenerated) is rejected', () => {
  const d = mkdtempSync(join(tmpdir(), 'brand-')); const f = join(d, 'JAMBO_Symbol.svg'); writeFileSync(f, '<svg fill="red"/>');
  const r = verifyFile(f, { 'JAMBO_Symbol.svg': createHash('sha256').update('<svg/>').digest('hex') });
  assert.equal(r.ok, false); assert.match(r.reason, /hash mismatch/);
});
test('an unknown JAMBO_ logo name is rejected', () => {
  const d = mkdtempSync(join(tmpdir(), 'brand-')); const f = join(d, 'JAMBO_New_Logo.svg'); writeFileSync(f, 'x');
  assert.match(verifyFile(f, {}).reason, /not an approved/);
});
test('the repository itself contains no unapproved or altered logo files', () => {
  const bad = findLogoFiles().map((f) => verifyFile(f)).filter((r) => !r.ok);
  assert.deepEqual(bad, []);
});
