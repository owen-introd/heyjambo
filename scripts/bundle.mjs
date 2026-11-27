// Bundles a Lambda entry into one ESM file. AWS SDK v3 is provided by the Node.js 22 Lambda runtime and stays external.
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile) { console.error('usage: bundle.mjs <entry> <outfile>'); process.exit(2); }
mkdirSync(dirname(outfile), { recursive: true });
await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', target: 'node22', format: 'esm', external: ['@aws-sdk/*'], minify: false, sourcemap: false, legalComments: 'none',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
console.log('bundled', entry, '->', outfile);
