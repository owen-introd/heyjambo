// Deterministic personalized-card artwork. NO generative model ever touches the logo or the QR code.
// The approved logo bytes are embedded UNMODIFIED (hash-checked). The QR is produced by a deterministic encoder.
// STATUS: Code implemented; locally unit-tested (determinism, immutability, QR round-trip decode). Not print-proofed with a printer.
import { createHash } from 'node:crypto';
import qrcode from 'qrcode-generator';

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// Card trim 3.5in x 2in at 1 unit = 1/100 inch => 350 x 200. Bleed 0.125in => 362.5 x 212.5 (kept simple: 375 x 225 with 12.5 bleed each side).
export const CARD = Object.freeze({ w: 350, h: 200, bleed: 12.5, safe: 15 });

export function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

/** Deterministic text-fit: fixed average glyph width model so the same input always yields the same size. */
export function fitFontSize(text, maxWidth, { max = 22, min = 9, avgEm = 0.56 } = {}) {
  const chars = [...String(text)].length || 1;
  const size = Math.min(max, maxWidth / (chars * avgEm));
  return Math.max(min, Math.round(size * 10) / 10);
}

export function qrMatrix(url) {
  const qr = qrcode(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const rows = [];
  for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(qr.isDark(r, c)); rows.push(row); }
  return rows;
}

function qrPath(matrix, x, y, size) {
  const n = matrix.length; const cell = size / n; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (matrix[r][c]) d += `M${(x + c * cell).toFixed(3)} ${(y + r * cell).toFixed(3)}h${cell.toFixed(3)}v${cell.toFixed(3)}h-${cell.toFixed(3)}z`;
  return d;
}

/**
 * Build the card SVG.
 * logo: { svgBytes: Buffer, sha256: string }  -- must match the registered approved hash or generation is refused.
 */
export function renderCardSvg({ templateId = 'jambo-card-v1', fields, tagUrl, logo, approvedLogoSha256, palette }) {
  if (!logo || sha256(logo.svgBytes) !== approvedLogoSha256) throw new Error('logo bytes do not match the approved logo hash; refusing to render');
  const p = { bg: '#FFFFFF', ink: '#111111', sub: '#555555', ...(palette || {}) };
  const { w, h } = CARD;
  const name = escapeXml(fields.name || '');
  const title = escapeXml(fields.title || '');
  const company = escapeXml(fields.company || '');
  const m = qrMatrix(tagUrl);
  const qrSize = 80;
  const logoB64 = Buffer.from(logo.svgBytes).toString('base64');
  const nameSize = fitFontSize(fields.name || '', 190, { max: 20, min: 10 });
  const titleSize = fitFontSize(fields.title || '', 190, { max: 11, min: 7 });
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w / 100}in" height="${h / 100}in" viewBox="0 0 ${w} ${h}" data-template="${templateId}">`,
    `<rect width="${w}" height="${h}" fill="${p.bg}"/>`,
    `<image id="approved-logo" x="15" y="15" width="70" height="30" href="data:image/svg+xml;base64,${logoB64}"/>`,
    `<text x="15" y="110" font-family="Inter, Helvetica, Arial, sans-serif" font-weight="700" font-size="${nameSize}" fill="${p.ink}">${name}</text>`,
    `<text x="15" y="128" font-family="Inter, Helvetica, Arial, sans-serif" font-size="${titleSize}" fill="${p.sub}">${title}</text>`,
    `<text x="15" y="144" font-family="Inter, Helvetica, Arial, sans-serif" font-size="${titleSize}" fill="${p.sub}">${company}</text>`,
    `<path id="qr" d="${qrPath(m, w - qrSize - 20, h - qrSize - 20, qrSize)}" fill="${p.ink}"/>`,
    `</svg>`,
  ];
  return parts.join('\n') + '\n';
}

/** Immutable artwork version store. Approval freezes a version; any change creates a new version that needs new approval. */
export class ArtworkStore {
  constructor() { this.versions = []; }

  addVersion({ personalizationId, svg, createdBy }) {
    const prior = this.versions.filter((v) => v.personalizationId === personalizationId);
    const rec = Object.freeze({
      id: `${personalizationId}#v${prior.length + 1}`, personalizationId, version: prior.length + 1,
      svgSha256: sha256(svg), svg, createdBy, approvedBy: null, approvedAt: null, parent: prior.length ? prior[prior.length - 1].svgSha256 : null,
    });
    this.versions.push(rec);
    return rec;
  }

  approve(versionId, approver, at = new Date().toISOString()) {
    const i = this.versions.findIndex((v) => v.id === versionId);
    if (i < 0) throw new Error('unknown version');
    if (this.versions[i].approvedBy) throw new Error('already approved; versions are immutable');
    this.versions[i] = Object.freeze({ ...this.versions[i], approvedBy: approver, approvedAt: at });
    return this.versions[i];
  }

  /** The only artwork production may print. */
  approvedFor(personalizationId) {
    const approved = this.versions.filter((v) => v.personalizationId === personalizationId && v.approvedBy);
    return approved.length ? approved[approved.length - 1] : null;
  }
}
