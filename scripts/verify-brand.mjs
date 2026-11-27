// Verifies logo integrity. Usage: node scripts/verify-brand.mjs [file ...]
//  - with no arguments: scans the repository for any file named JAMBO_*.(svg|png|pdf) and requires an exact hash match.
//  - with arguments: verifies exactly those files (use for a design export before it is shared).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const approved = JSON.parse(readFileSync(join(root, 'brand/approved-logos.json'), 'utf8')).files;
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

export function verifyFile(path, table = approved) {
  const name = basename(path); const want = table[name];
  if (!want) return { path, ok: false, reason: `"${name}" is not an approved logo file name` };
  const got = sha(path);
  return got === want ? { path, ok: true } : { path, ok: false, reason: `hash mismatch for ${name}: expected ${want}, got ${got}` };
}
export function findLogoFiles(dir = root) {
  const out = [];
  for (const e of readdirSync(dir)) {
    if (['node_modules', '.git', 'cdk.out', 'dist'].includes(e)) continue;
    const p = join(dir, e); const s = statSync(p);
    if (s.isDirectory()) out.push(...findLogoFiles(p));
    else if (/^JAMBO_.*\.(svg|png|pdf)$/i.test(e)) out.push(p);
  }
  return out;
}
export function verifyAll(files = findLogoFiles()) { return files.map((f) => verifyFile(f)); }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  const results = verifyAll(files.length ? files : undefined);
  for (const r of results) console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.path}${r.reason ? ' - ' + r.reason : ''}`);
  console.log(`${results.length} logo file(s) checked`);
  process.exit(results.some((r) => !r.ok) ? 1 : 0);
}
