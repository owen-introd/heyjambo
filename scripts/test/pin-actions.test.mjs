import test from 'node:test';
import assert from 'node:assert/strict';
import { findUses, pinLine } from '../pin-actions.mjs';

const SHA = 'a'.repeat(40);
test('finds step and list-style uses lines, ignores local actions, and tells pinned from unpinned', () => {
  const yml = ['jobs:', '  a:', '    steps:', '      - uses: actions/checkout@v4', '      - uses: actions/setup-node@' + SHA + ' # v4', '        uses: org/repo/sub/path@main # note', '      - uses: ./local-action', '      - run: echo uses: x/y@z'].join('\n');
  const u = findUses(yml);
  assert.deepEqual(u.map((x) => [x.action, x.ref, x.pinned]), [['actions/checkout', 'v4', false], ['actions/setup-node', SHA, true], ['org/repo/sub/path', 'main', false]]);
});
test('a pinned line keeps the original tag as a comment so a reviewer can see what it means', () => {
  const [u] = findUses('      - uses: actions/checkout@v4');
  assert.equal(pinLine(u, SHA), `      - uses: actions/checkout@${SHA} # v4`);
});
