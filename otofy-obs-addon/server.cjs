// Otofy OBS Overlay Standalone Server
// Zero dependencies, Node.js built-in http, fs, path, https

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 19847;
const STATIC_DIR = __dirname;
const WILDCARD = String.fromCharCode(42);

let currentState = {
  title: '',
  artist: '',
  isPlaying: false,
  currentSec: 0,
  durationSec: 0,
  artworkUrl: '',
  requestedBy: '',
  theme: '1bit',
  promoEnabled: true,
  updatedAt: Date.now()
};

const sseClients = new Set();

function broadcastState(state) {
  currentState = Object.assign({}, currentState, state, { updatedAt: Date.now() });
  const payload = 'data: ' + JSON.stringify(currentState) + '\n\n';
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (err) {
      sseClients.delete(client);
    }
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  // Enable CORS for OBS Browser Source
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || WILDCARD);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, 'http://' + req.headers.host);
  const pathname = parsedUrl.pathname;

  // 1. API: Current state
  if (pathname === '/api/nowplaying') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          broadcastState(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, state: currentState }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON body' }));
        }
      });
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(currentState));
    return;
  }

  // 1.5 API: Spectrum stream
  if (pathname === '/api/spectrum' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const bars = JSON.parse(body);
        const payload = 'event: eq\ndata: ' + JSON.stringify(bars) + '\n\n';
        for (const client of sseClients) {
          try { client.write(payload); } catch (err) { sseClients.delete(client); }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  // 2. API: Server-Sent Events stream
  if (pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    res.write('data: ' + JSON.stringify(currentState) + '\n\n');
    sseClients.add(res);

    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // 3. API: Artwork proxy (bypasses CORS restrictions on canvas)
  if (pathname === '/api/art') {
    const targetUrl = parsedUrl.searchParams.get('url');
    if (!targetUrl || !targetUrl.startsWith('http')) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Missing or invalid url parameter');
      return;
    }

    const client = targetUrl.startsWith('https') ? https : http;
    client.get(targetUrl, (proxyRes) => {
      const headers = {
        'Content-Type': proxyRes.headers['content-type'] || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': req.headers.origin || WILDCARD
      };
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }).on('error', (err) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('Failed to proxy artwork: ' + err.message);
    });
    return;
  }

  // 4. Static File Server
  let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.join(STATIC_DIR, relPath);

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('File not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Otofy OBS Overlay server running at http://localhost:' + PORT);
  console.log('OBS Browser Source URL: http://localhost:' + PORT);
  console.log('Overlay dimensions: 440 x 100');
});

module.exports = {
  server,
  broadcastState,
  getState: () => currentState
};
