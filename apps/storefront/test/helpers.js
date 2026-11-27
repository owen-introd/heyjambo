import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const repo = resolve(root, '../..');
export const dist = join(root, 'dist');
export function walk(dir, out = []) { for (const e of readdirSync(dir)) { const p = join(dir, e); statSync(p).isDirectory() ? walk(p, out) : out.push(p); } return out; }
export const pages = () => walk(dist).filter((p) => p.endsWith('.html'));
export const rel = (p) => '/' + p.slice(dist.length + 1);
export const dom = (p) => parseHTML(readFileSync(p, 'utf8')).document;
export const tokens = JSON.parse(readFileSync(join(repo, 'brand/jambo.tokens.json'), 'utf8'));
export const catalog = JSON.parse(readFileSync(join(root, 'content/catalog.json'), 'utf8'));
// WCAG 2.x contrast
const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export const visibleText = (doc) => { const c = doc.body.cloneNode(true); c.querySelectorAll('script,style,noscript').forEach((n) => n.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); };
