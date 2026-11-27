// Tiny static server for local preview and browser tests. Not for production: production hosting is S3 + CloudFront (see README).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const dist = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'application/xml', '.json': 'application/json' };
export function serve(port = 4173) {
  const server = createServer(async (req, res) => {
    try {
      let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)); if (p.endsWith('/')) p += 'index.html';
      const file = join(dist, p); if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
      let target = file; try { if ((await stat(file)).isDirectory()) target = join(file, 'index.html'); } catch { target = join(dist, '404.html'); res.statusCode = 404; }
      const body = await readFile(target); res.setHeader('content-type', types[extname(target)] || 'application/octet-stream'); res.end(body);
    } catch { res.writeHead(500).end(); }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const s = await serve(Number(process.env.PORT) || 4173); console.log(`preview on http://127.0.0.1:${s.address().port}`); }
