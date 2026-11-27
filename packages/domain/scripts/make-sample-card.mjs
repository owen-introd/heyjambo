// Renders a sample card with a PLACEHOLDER logo (NOT the JAMBO logo) to demonstrate deterministic artwork + QR. Output: samples/
import { writeFileSync, mkdirSync } from 'node:fs';
import { renderCardSvg, sha256 } from '../src/artwork.js';
import { buildTagUrl, generatePublicToken } from '../src/nfc.js';

const LOGO = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="70" height="30" viewBox="0 0 70 30"><rect width="70" height="30" rx="4" fill="#222"/><text x="35" y="19" font-size="8" text-anchor="middle" fill="#fff" font-family="Arial">LOGO SLOT</text></svg>');
const token = generatePublicToken(() => Buffer.alloc(16, 9));
const url = buildTagUrl(token);
const svg = renderCardSvg({ fields: { name: 'Sample Person', title: 'Founder', company: 'Example Studio' }, tagUrl: url, logo: { svgBytes: LOGO }, approvedLogoSha256: sha256(LOGO) });
mkdirSync(new URL('../samples/', import.meta.url), { recursive: true });
writeFileSync(new URL('../samples/sample_card_PLACEHOLDER_LOGO.svg', import.meta.url), svg);
console.log(JSON.stringify({ url, svgSha256: sha256(svg), bytes: svg.length }));
