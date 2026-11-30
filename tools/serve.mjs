// Minimal static file server for the game and the headless tools.
// No dependencies; serves only files inside the project root. Supports GET and
// HEAD, refuses traversal and directory listings, and never lets a browser cache
// a file the playtest is about to re-read.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'cache-control': 'no-store, max-age=0',
  'x-content-type-options': 'nosniff',
  'cross-origin-opener-policy': 'same-origin',
};

/**
 * Serves `root` on `port` (0 picks a free port). Resolves to
 * { url, port, close } once the socket is listening. `options.log` logs each
 * request; `options.index` is the file served for a directory.
 */
export function startServer(root = process.cwd(), port = 0, options = {}) {
  const base = resolve(root);
  const index = options.index || 'index.html';
  const log = Boolean(options.log);

  /** Resolves a request path to a file inside base, or null when it escapes. */
  function inside(pathname) {
    const file = resolve(join(base, pathname));
    return file === base || file.startsWith(base + sep) ? file : null;
  }

  async function resolveFile(pathname) {
    let path = pathname;
    if (path.endsWith('/')) path += index;
    let file = inside(path);
    if (file === null) return { status: 403, reason: 'forbidden' };
    try {
      let info = await stat(file);
      if (info.isDirectory()) {
        file = inside(`${path.replace(/\/$/, '')}/${index}`);
        if (file === null) return { status: 403, reason: 'forbidden' };
        info = await stat(file);
      }
      if (!info.isFile()) return { status: 404, reason: 'not found' };
      return { status: 200, file, size: info.size };
    } catch {
      return { status: 404, reason: 'not found' };
    }
  }

  const server = createServer(async (req, res) => {
    const started = Date.now();
    const method = req.method || 'GET';
    let status = 500;
    try {
      if (method !== 'GET' && method !== 'HEAD') {
        status = 405;
        res.writeHead(status, { ...SECURITY_HEADERS, allow: 'GET, HEAD' }).end('method not allowed');
        return;
      }
      const url = new URL(req.url || '/', 'http://localhost');
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        status = 400;
        res.writeHead(status, SECURITY_HEADERS).end('bad request');
        return;
      }
      if (pathname.includes('\0')) {
        status = 400;
        res.writeHead(status, SECURITY_HEADERS).end('bad request');
        return;
      }
      const found = await resolveFile(pathname);
      status = found.status;
      if (found.status !== 200 || !found.file) {
        res.writeHead(status, SECURITY_HEADERS).end(found.reason || 'not found');
        return;
      }
      const body = await readFile(found.file);
      const headers = {
        ...SECURITY_HEADERS,
        'content-type': MIME[extname(found.file).toLowerCase()] || 'application/octet-stream',
        'content-length': body.length,
      };
      res.writeHead(200, headers);
      res.end(method === 'HEAD' ? undefined : body);
    } catch (error) {
      status = 500;
      if (!res.headersSent) res.writeHead(500, SECURITY_HEADERS);
      res.end('server error');
      if (log) console.error(`500 ${req.url} ${String(error)}`);
    } finally {
      if (log) console.log(`${method} ${status} ${req.url} ${Date.now() - started}ms`);
    }
  });

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolvePromise({
        url: `http://127.0.0.1:${address.port}`,
        port: address.port,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

// Direct invocation: `node tools/serve.mjs [port]`
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] || 4173);
  const { url } = await startServer(process.cwd(), port, { log: process.env.SERVE_LOG === '1' });
  console.log(`serving ${process.cwd()} at ${url}/game/`);
  console.log('press ctrl-c to stop');
}
