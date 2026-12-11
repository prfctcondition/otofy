// Otofy Built-in OBS Overlay Service
// Serves 1-bit OBS Now Playing widget on port 19847

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { app } from 'electron';
import { getCachedCover } from './coverCacheService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WILDCARD = String.fromCharCode(42);
const PORT = 19847;

export interface ObsTrackState {
  title: string;
  artist: string;
  isPlaying: boolean;
  currentSec: number;
  durationSec: number;
  artworkUrl?: string;
  updatedAt: number;
}

class ObsOverlayService {
  private server: http.Server | null = null;
  private sseClients: Set<http.ServerResponse> = new Set();
  private clientCountListener: ((count: number) => void) | null = null;
  private staticDir: string;
  private currentState: ObsTrackState = {
    title: '',
    artist: '',
    isPlaying: false,
    currentSec: 0,
    durationSec: 0,
    artworkUrl: '',
    updatedAt: Date.now()
  };

  constructor() {
    let appRoot = '';
    try {
      if (app && typeof app.getAppPath === 'function') {
        appRoot = app.getAppPath();
      }
    } catch {}

    const possiblePaths = [
      appRoot ? path.join(appRoot, 'otofy-obs-addon') : '',
      path.join(__dirname, '../../otofy-obs-addon'),
      path.join(__dirname, '../otofy-obs-addon'),
      path.join(process.cwd(), 'otofy-obs-addon'),
      process.resourcesPath ? path.join(process.resourcesPath, 'otofy-obs-addon') : ''
    ].filter(Boolean);

    let foundDir = possiblePaths[0] || path.join(process.cwd(), 'otofy-obs-addon');
    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        foundDir = p;
        break;
      }
    }
    this.staticDir = foundDir;
  }

  public start(port: number = PORT): void {
    if (this.server) return;

    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.svg': 'image/svg+xml'
    };

    this.server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin || WILDCARD);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const host = req.headers.host || `localhost:${port}`;
      const parsedUrl = new URL(req.url || '/', `http://${host}`);
      const pathname = parsedUrl.pathname;

      if (pathname === '/api/nowplaying') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(this.currentState));
        return;
      }

      if (pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive'
        });

        res.write('data: ' + JSON.stringify(this.currentState) + '\n\n');
        this.sseClients.add(res);
        this.notifyClientsChanged();

        req.on('close', () => {
          if (this.sseClients.delete(res)) {
            this.notifyClientsChanged();
          }
        });
        return;
      }

      if (pathname === '/api/art') {
        const targetUrl = parsedUrl.searchParams.get('url');
        if (!targetUrl || (!targetUrl.startsWith('http') && !targetUrl.startsWith('otofy-art://'))) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end('Missing or invalid url parameter');
          return;
        }

        let tier: 'thumb' | 'full' = 'full';
        let lookupUrl: string | undefined = targetUrl;
        let lookupHash: string | undefined = undefined;

        if (targetUrl.startsWith('otofy-art://')) {
          try {
            const artUrl = new URL(targetUrl);
            const parts = artUrl.pathname.replace(/^\/+/, '').split('/');
            tier = parts[0] === 'thumb' ? 'thumb' : 'full';
            lookupHash = parts[1] || undefined;
            lookupUrl = artUrl.searchParams.get('url') || undefined;
          } catch {
            lookupUrl = undefined;
          }
        }

        getCachedCover({ tier, url: lookupUrl, hash: lookupHash })
          .then((cached) => {
            if (res.writableEnded) return;
            if (!cached) {
              res.writeHead(404, { 'Content-Type': 'text/plain' });
              res.end('Artwork not found');
              return;
            }
            res.writeHead(200, {
              'Content-Type': cached.contentType,
              'Content-Length': String(cached.buffer.byteLength),
              'Cache-Control': 'public, max-age=86400',
              'Access-Control-Allow-Origin': req.headers.origin || WILDCARD,
            });
            res.end(cached.buffer);
          })
          .catch((err) => {
            if (res.writableEnded) return;
            res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end('Failed to proxy artwork: ' + (err?.message || String(err)));
          });
        return;
      }

      let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const filePath = path.join(this.staticDir, relPath);

      fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('File not found');
          return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = mimeTypes[ext] || 'application/octet-stream';

        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        });
        fs.createReadStream(filePath).pipe(res);
      });
    });

    this.server.on('error', (err: any) => {
      console.warn('[ObsOverlayService] Server error:', err?.message || err);
    });

    this.server.listen(port, '0.0.0.0', () => {
      console.log(`[ObsOverlayService] OBS Now Playing overlay listening at http://localhost:${port}`);
    });
  }

  public updateState(payload: Partial<ObsTrackState> & { isPlaying?: boolean }): void {
    if (!payload) return;

    this.currentState = {
      title: typeof payload.title === 'string' ? payload.title : this.currentState.title,
      artist: typeof payload.artist === 'string' ? payload.artist : this.currentState.artist,
      isPlaying: typeof payload.isPlaying === 'boolean' ? payload.isPlaying : this.currentState.isPlaying,
      currentSec: typeof payload.currentSec === 'number' ? payload.currentSec : this.currentState.currentSec,
      durationSec: typeof payload.durationSec === 'number' ? payload.durationSec : this.currentState.durationSec,
      artworkUrl: typeof payload.artworkUrl === 'string' ? payload.artworkUrl : this.currentState.artworkUrl,
      updatedAt: Date.now()
    };

    const sseMessage = 'data: ' + JSON.stringify(this.currentState) + '\n\n';
    for (const client of this.sseClients) {
      try {
        client.write(sseMessage);
      } catch {
        if (this.sseClients.delete(client)) {
          this.notifyClientsChanged();
        }
      }
    }
  }

  public broadcastSpectrum(bars: number[]): void {
    if (this.sseClients.size === 0) return;
    const sseMessage = 'event: eq\ndata: ' + JSON.stringify(bars) + '\n\n';
    for (const client of this.sseClients) {
      try {
        client.write(sseMessage);
      } catch {
        if (this.sseClients.delete(client)) {
          this.notifyClientsChanged();
        }
      }
    }
  }

  public setClientCountListener(listener: ((count: number) => void) | null): void {
    this.clientCountListener = listener;
  }

  private notifyClientsChanged(): void {
    if (this.clientCountListener) {
      try {
        this.clientCountListener(this.sseClients.size);
      } catch {}
    }
  }

  public getClientsCount(): number {
    return this.sseClients.size;
  }

  public isRunning(): boolean {
    return this.server !== null;
  }

  public getState(): ObsTrackState {
    return this.currentState;
  }

  public stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    const hadClients = this.sseClients.size > 0;
    this.sseClients.clear();
    if (hadClients) {
      this.notifyClientsChanged();
    }
  }
}

const obsOverlayService = new ObsOverlayService();
export default obsOverlayService;
