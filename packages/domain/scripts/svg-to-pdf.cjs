// Print-proof PDF from an SVG using headless Chromium (vector output). Usage: node svg-to-pdf.cjs in.svg out.pdf
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [inp, out] = process.argv.slice(2);
  const svg = fs.readFileSync(inp, 'utf8');
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await p.pdf({ path: out, width: '3.5in', height: '2in', printBackground: true, pageRanges: '1' });
  await b.close();
})();
