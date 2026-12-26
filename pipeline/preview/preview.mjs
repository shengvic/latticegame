// Usage: node preview.mjs clips|model <glb path under /home/user/lattice> <out.png> [key=value ...]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = '/home/user/lattice';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]); const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('nf'); } res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }); res.end(d); });
});
await new Promise(r => server.listen(0, r));
const port = server.address().port;
const [mode, glb, out, ...rest] = process.argv.slice(2);
const params = new URLSearchParams(rest.map(s => s.split('=')));
params.set('glb', '/' + path.relative(ROOT, path.resolve(glb)));
const w = +(params.get('w') || (mode === 'clips' ? 1500 : 1600)), h = +(params.get('h') || (mode === 'clips' ? 1300 : 520));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on('pageerror', e => console.log('PAGEERR', String(e).slice(0, 300)));
await page.goto(`http://localhost:${port}/pipeline/preview/${mode}.html?${params}`);
await page.waitForFunction(() => document.title === 'done', null, { timeout: 120000 });
console.log(JSON.stringify(await page.evaluate(() => window.__info)));
await page.screenshot({ path: out });
await browser.close(); server.close();
