import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const port = Number(process.env.PORT) || 3000;
const host = '0.0.0.0';

const ALLOWED_STATIC_DIRS = new Set(['src', 'lib', 'exports']);
const ALLOWED_ROOT_FILES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/styles.css', 'styles.css'],
  ['/firebase-applet-config.json', 'firebase-applet-config.json'],
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.zip': 'application/zip',
};

function resolveSafeFile(reqPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;

  const rootMatch = ALLOWED_ROOT_FILES.get(decoded);
  if (rootMatch) {
    return path.join(__dirname, rootMatch);
  }

  const trimmed = decoded.replace(/^\/+/, '');
  const firstSegment = trimmed.split('/')[0];
  if (!ALLOWED_STATIC_DIRS.has(firstSegment)) return null;

  const resolved = path.resolve(__dirname, trimmed);
  const allowedBase = path.resolve(__dirname, firstSegment);
  if (resolved !== allowedBase && !resolved.startsWith(`${allowedBase}${path.sep}`)) {
    return null;
  }
  return resolved;
}

const server = http.createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-cache');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const filePath = resolveSafeFile(parsedUrl.pathname);

  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  fs.stat(filePath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  });
});

server.listen(port, host, () => {
  console.log(`Waywall-blucgim listening at http://${host}:${port}`);
});
