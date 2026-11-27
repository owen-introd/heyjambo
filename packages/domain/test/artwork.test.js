import test from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { renderCardSvg, ArtworkStore, sha256, qrMatrix, fitFontSize, escapeXml } from '../src/artwork.js';
import { generatePublicToken, buildTagUrl } from '../src/nfc.js';

// PLACEHOLDER logo bytes for tests only. The real approved logo is supplied by the brand owner and never redrawn.
const LOGO = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="70" height="30"><rect width="70" height="30" fill="#000"/></svg>');
const LOGO_HASH = sha256(LOGO);
const url = buildTagUrl(generatePublicToken(() => Buffer.alloc(16, 3)));
const base = { fields: { name: 'Amara Okafor', title: 'Founder', company: 'Okafor Studio' }, tagUrl: url, logo: { svgBytes: LOGO }, approvedLogoSha256: LOGO_HASH };

test('rendering is deterministic: same input, byte-identical output', () => {
  const a = renderCardSvg(base); const b = renderCardSvg(base);
  assert.equal(sha256(a), sha256(b));
  assert.notEqual(sha256(renderCardSvg({ ...base, fields: { ...base.fields, name: 'Someone Else' } })), sha256(a));
});

test('refuses to render if the logo bytes differ from the approved hash (no redraw, no substitution)', () => {
  assert.throws(() => renderCardSvg({ ...base, logo: { svgBytes: Buffer.from(LOGO.toString() + ' ') } }), /approved logo hash/);
});

test('embedded logo bytes are exactly the approved bytes', () => {
  const svg = renderCardSvg(base);
  const m = /id="approved-logo"[^>]*href="data:image\/svg\+xml;base64,([^"]+)"/.exec(svg);
  assert.equal(sha256(Buffer.from(m[1], 'base64')), LOGO_HASH);
});

test('the QR in the artwork decodes back to the exact tag URL (round trip through an independent decoder)', () => {
  const matrix = qrMatrix(url);
  const quiet = 4; const scale = 6; const n = matrix.length; const size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (matrix[r][c]) {
    for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) { const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; }
  }
  const out = jsQR(data, size, size);
  assert.ok(out, 'decoder found a QR');
  assert.equal(out.data, url);
});

test('artwork versions are immutable; approval freezes; edits create new versions needing new approval', () => {
  const s = new ArtworkStore();
  const v1 = s.addVersion({ personalizationId: 'p1', svg: renderCardSvg(base), createdBy: 'system' });
  assert.equal(s.approvedFor('p1'), null);
  const a1 = s.approve(v1.id, 'customer');
  assert.equal(s.approvedFor('p1').svgSha256, v1.svgSha256);
  assert.throws(() => s.approve(v1.id, 'customer'), /immutable/);
  assert.throws(() => { v1.svgSha256 = 'x'; }, TypeError);
  const v2 = s.addVersion({ personalizationId: 'p1', svg: renderCardSvg({ ...base, fields: { ...base.fields, title: 'CEO' } }), createdBy: 'customer' });
  assert.equal(v2.version, 2); assert.equal(v2.parent, v1.svgSha256);
  assert.equal(s.approvedFor('p1').id, a1.id);   // production still prints the approved v1 until v2 is approved
});

test('XML escaping prevents markup injection through personalization text', () => {
  const svg = renderCardSvg({ ...base, fields: { name: '<script>alert(1)</script>&"', title: '', company: '' } });
  assert.ok(!svg.includes('<script>'));
  assert.ok(escapeXml('<&>').includes('&lt;&amp;&gt;'));
});

test('text fit is deterministic and bounded', () => {
  assert.equal(fitFontSize('A', 190, { max: 20, min: 10 }), 20);
  assert.equal(fitFontSize('A'.repeat(200), 190, { max: 20, min: 10 }), 10);
  assert.equal(fitFontSize('Amara Okafor', 190), fitFontSize('Amara Okafor', 190));
});
