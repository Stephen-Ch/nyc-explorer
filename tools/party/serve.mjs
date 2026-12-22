// Plan NYE-1: serve the built site locally the way Cloudflare Pages will: the /* rules from _headers on every
// response, 404.html with status 404, index.html for "/". Usage: node serve.mjs <site dir> [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(process.argv[2]);
const port = Number(process.argv[3] || 8787);
const TYPES = { '.jpg': 'image/jpeg', '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
const headers = {};
let inAll = false;
for (const line of fs.readFileSync(path.join(root, '_headers'), 'utf8').split('\n')) {
  if (/^\S/.test(line)) { inAll = line.trim() === '/*'; continue; }
  const m = /^\s+([^:]+):\s*(.*)$/.exec(line);
  if (inAll && m) headers[m[1]] = m[2];
}
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  let status = 200; let body;
  if (!file.startsWith(root + path.sep) || p === '/_headers' || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    status = 404; body = fs.readFileSync(path.join(root, '404.html')); res.setHeader('Content-Type', TYPES['.html']);
  } else {
    body = fs.readFileSync(file); res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  }
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.writeHead(status); res.end(body);
}).listen(port, () => console.log(`serving ${root} on http://localhost:${port}`));
