// Zero-dependency local server: serves /public with the same headers as Netlify
// (parsed from public/_headers) and routes /api/* to the function handlers.
// Usage: npm run dev   (PORT=8888 by default)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleFind } from '../src/server/find-handler.mjs';
import { handleResolve } from '../src/server/resolve-handler.mjs';

const API = { '/api/find': handleFind, '/api/resolve': handleResolve };

const ROOT = resolve(fileURLToPath(new URL('../public', import.meta.url)));
const PORT = Number(process.env.PORT) || 8888;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png',
};

async function loadHeaders() {
  const rules = [];
  const text = await readFile(join(ROOT, '_headers'), 'utf8').catch(() => '');
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push((current = { path: line.trim(), headers: {} }));
    else if (current) {
      const i = line.indexOf(':');
      current.headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return (pathname) => Object.assign({}, ...rules
    .filter((r) => r.path === '/*' || r.path === pathname)
    .map((r) => r.headers));
}
const headersFor = await loadHeaders();

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (API[url.pathname]) {
      const body = ['POST', 'PUT'].includes(req.method) ? await new Promise((ok) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => ok(Buffer.concat(chunks)));
      }) : undefined;
      const response = await API[url.pathname](new Request(url, { method: req.method, headers: req.headers, body }), {
        ip: req.socket.remoteAddress,
      });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw Object.assign(new Error('bad path'), { status: 400 });
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = normalize(join(ROOT, pathname));
    if (!file.startsWith(ROOT + sep)) throw Object.assign(new Error('forbidden'), { status: 403 });
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', ...headersFor(url.pathname) });
    res.end(data);
  } catch (err) {
    const status = err.status ?? (err.code === 'ENOENT' ? 404 : 500);
    if (status === 500) console.error(err);
    res.writeHead(status, { 'content-type': 'text/plain' }).end(String(status));
  }
}).listen(PORT, () => console.log(`Dramadar dev → http://localhost:${PORT}`));
