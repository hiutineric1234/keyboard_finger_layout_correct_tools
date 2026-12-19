import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const LOG_FILE = path.join(__dirname, 'session-log.jsonl');
const STATS_FILE = path.join(__dirname, 'user-stats.json');
const MAX_LOG_BODY = 64 * 1024;
const MAX_STATS_BODY = 256 * 1024;
const EMPTY_STATS = { version: 1, updatedAt: null, byKey: {} };

function setApiCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function readJsonBody(req, maxBytes = MAX_LOG_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');

    if (reqUrl.pathname.startsWith('/api/')) {
      setApiCors(res);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/stats') {
      try {
        const raw = await fs.readFile(STATS_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(JSON.stringify(parsed));
      } catch {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(JSON.stringify(EMPTY_STATS));
      }
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/stats') {
      const payload = await readJsonBody(req, MAX_STATS_BODY);
      if (!payload || typeof payload !== 'object' || typeof payload.byKey !== 'object') {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid stats payload' }));
        return;
      }
      const doc = {
        version: 1,
        updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : new Date().toISOString(),
        byKey: payload.byKey,
      };
      await fs.writeFile(STATS_FILE, JSON.stringify(doc, null, 2), 'utf8');
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'DELETE' && reqUrl.pathname === '/api/stats') {
      await fs.writeFile(STATS_FILE, JSON.stringify(EMPTY_STATS, null, 2), 'utf8');
      console.log('[cleared] user-stats.json');
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/log') {
      const payload = await readJsonBody(req, MAX_LOG_BODY);
      const entry = { serverTs: new Date().toISOString(), ...payload };
      await fs.appendFile(LOG_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
      console.log(entry.line || `[${entry.kind || 'log'}] ${JSON.stringify(entry)}`);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/log/clear') {
      await fs.writeFile(LOG_FILE, '', 'utf8');
      console.log('[cleared] session-log.jsonl');
      res.writeHead(204);
      res.end();
      return;
    }

    const relPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    const filePath = path.resolve(__dirname, relPath);

    // Prevent path traversal outside __dirname
    if (!filePath.startsWith(__dirname + path.sep) && filePath !== path.join(__dirname, 'index.html')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'EISDIR') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } else {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal server error');
    }
  }
});

function listenWithFallback(port, attemptsLeft = 5) {
  const onError = (err) => {
    server.removeListener('listening', onListening);
    if (err?.code === 'EADDRINUSE' && attemptsLeft > 0) {
      listenWithFallback(port + 1, attemptsLeft - 1);
    } else {
      console.error('Server error:', err);
      process.exit(1);
    }
  };
  const onListening = () => {
    server.removeListener('error', onError);
    console.log(`FingerSense server running at http://localhost:${port}`);
  };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
}

listenWithFallback(8765);
