#!/usr/bin/env node
// Pin every GitHub Action in .github/workflows to a full commit SHA (BL-07).
//   node scripts/pin-actions.mjs            report which `uses:` lines are not pinned (exit 1 if any)
//   node scripts/pin-actions.mjs --apply    resolve each tag with `gh api` and rewrite the line as  uses: owner/repo@<sha> # <tag>
// Resolving needs network access to the action repositories and a logged-in `gh`. Review the diff before committing.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const USES = /^(\s*(?:-\s+)?uses:\s*)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+)@([^\s#]+)(\s*#.*)?$/;
const SHA = /^[0-9a-f]{40}$/;

export function findUses(text) {
  return text.split('\n').map((line, i) => { const m = USES.exec(line); return m ? { i, prefix: m[1], action: m[2], ref: m[3], comment: m[4] || '', pinned: SHA.test(m[3]) } : null; }).filter(Boolean);
}
export function pinLine(u, sha) { return `${u.prefix}${u.action}@${sha} # ${u.ref}`; }

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  const dir = '.github/workflows';
  let unpinned = 0;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const path = join(dir, f); const lines = readFileSync(path, 'utf8').split('\n'); let changed = false;
    for (const u of findUses(lines.join('\n'))) {
      if (u.pinned || u.action.startsWith('./')) continue;
      unpinned++;
      if (!apply) { console.log(`${f}:${u.i + 1} ${u.action}@${u.ref} is not pinned`); continue; }
      const [owner, repo] = u.action.split('/');
      const sha = execFileSync('gh', ['api', `repos/${owner}/${repo}/commits/${u.ref}`, '--jq', '.sha'], { encoding: 'utf8' }).trim();
      if (!SHA.test(sha)) throw new Error(`could not resolve ${u.action}@${u.ref}`);
      lines[u.i] = pinLine(u, sha); changed = true; console.log(`${f}:${u.i + 1} ${u.action}@${u.ref} -> ${sha}`);
    }
    if (changed) writeFileSync(path, lines.join('\n'));
  }
  if (!apply && unpinned) { console.error(`${unpinned} unpinned action reference(s). Run with --apply where the action repositories are reachable.`); process.exit(1); }
}
