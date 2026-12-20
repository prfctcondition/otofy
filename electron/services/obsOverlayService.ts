// Otofy Built-in OBS Overlay & Song Request Local Server
// Serves OBS Now Playing widget and Streamer.bot Song Request REST API on 127.0.0.1:19847

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { app } from 'electron';
import { getCachedCover } from './coverCacheService.js';
import songRequestService, { ObsOverlayTheme, SongRequestQueueSnapshot } from './songRequestService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WILDCARD = String.fromCharCode(42);
const PORT = 19847;
const HOST = '127.0.0.1';
const MAX_JSON_BODY_BYTES = 16 * 1024;

export interface ObsTrackState {
  title: string;
  artist: string;
  isPlaying: boolean;
  currentSec: number;
  durationSec: number;
  artworkUrl?: string;
  requestedBy?: string;
  theme: ObsOverlayTheme;
  promoEnabled: boolean;
  updatedAt: number;
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: http.IncomingMessage, maxBytes: number = MAX_JSON_BODY_BYTES): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        const err: any = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err: any = new Error('JSON body must be an object');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed as Record<string, any>);
      } catch {
        const err: any = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

class ObsOverlayService {
  private server: http.Server | null = null;
  private sseClients: Set<http.ServerResponse> = new Set();
  private clientCountListener: ((count: number) => void) | null = null;
  private staticDir: string;
  private currentState: ObsTrackState;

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
      process.resourcesPath ? path.join(process.resourcesPath, 'otofy-obs-addon') : '',
    ].filter(Boolean);

    let foundDir = possiblePaths[0] || path.join(process.cwd(), 'otofy-obs-addon');
    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        foundDir = p;
        break;
      }
    }
    this.staticDir = path.resolve(foundDir);

    const srCfg = songRequestService.getConfig();
    this.currentState = {
      title: '',
      artist: '',
      isPlaying: false,
      currentSec: 0,
      durationSec: 0,
      artworkUrl: '',
      requestedBy: '',
      theme: srCfg.obsTheme,
      promoEnabled: srCfg.obsPromoEnabled,
      updatedAt: Date.now(),
    };
  }

  private async handleSongRequestRoute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    parsedUrl: URL,
    pathname: string
  ): Promise<void> {
    const headerToken = typeof req.headers['x-otofy-token'] === 'string' ? req.headers['x-otofy-token'].trim() : '';
    const queryToken = parsedUrl.searchParams.get('token')?.trim() || '';
    const token = headerToken || queryToken;

    if (!songRequestService.verifyToken(token)) {
      sendJson(res, 401, {
        ok: false,
        reason: 'unauthorized',
        message: 'Invalid X-Otofy-Token.',
      });
      return;
    }

    if (!songRequestService.isEnabled()) {
      sendJson(res, 503, {
        ok: false,
        reason: 'disabled',
        message: 'Song Requests are disabled in Otofy Settings.',
      });
      return;
    }

    if (pathname === '/api/sr/queue') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: 'Use GET for /api/sr/queue.' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        enabled: songRequestService.isEnabled(),
        ...songRequestService.getQueueSnapshot(),
      });
      return;
    }

    if (pathname === '/api/sr/request') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: 'Use POST for /api/sr/request.' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = await songRequestService.handleRequest({
          query: body.query,
          requestedBy: body.requestedBy,
          source: body.source,
          rewardId: body.rewardId,
          redemptionId: body.redemptionId,
        });
        sendJson(res, 200, result);
      } catch (err: any) {
        const status = err?.statusCode === 413 ? 413 : 400;
        sendJson(res, status, {
          ok: false,
          reason: status === 413 ? 'payload_too_large' : 'invalid_json',
          message: err?.message || 'Invalid request body.',
        });
      }
      return;
    }

    if (pathname === '/api/sr/skip') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: 'Use POST for /api/sr/skip.' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = await songRequestService.handleSkip(Boolean(body.refund));
        sendJson(res, 200, result);
      } catch (err: any) {
        const status = err?.statusCode === 413 ? 413 : 400;
        sendJson(res, status, {
          ok: false,
          reason: status === 413 ? 'payload_too_large' : 'invalid_json',
          message: err?.message || 'Invalid request body.',
        });
      }
      return;
    }

    if (pathname === '/api/sr/pause' || pathname === '/api/sr/resume') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: `Use POST for ${pathname}.` });
        return;
      }
      const action = pathname.endsWith('/pause') ? 'pause' : 'resume';
      const result = songRequestService.handleControl(action);
      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/sr/remove') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: 'Use POST for /api/sr/remove.' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = await songRequestService.removePendingRequest(body.trackId, Boolean(body.refund));
        sendJson(res, 200, result);
      } catch (err: any) {
        const status = err?.statusCode === 413 ? 413 : 400;
        sendJson(res, status, {
          ok: false,
          reason: status === 413 ? 'payload_too_large' : 'invalid_json',
          message: err?.message || 'Invalid request body.',
        });
      }
      return;
    }

    if (pathname === '/api/sr/play-now') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: 'Use POST for /api/sr/play-now.' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = songRequestService.playPendingNow(body.trackId);
        sendJson(res, 200, result);
      } catch (err: any) {
        const status = err?.statusCode === 413 ? 413 : 400;
        sendJson(res, status, {
          ok: false,
          reason: status === 413 ? 'payload_too_large' : 'invalid_json',
          message: err?.message || 'Invalid request body.',
        });
      }
      return;
    }

    if (pathname === '/api/sr/clear') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, reason: 'method_not_allowed', message: 'Use POST for /api/sr/clear.' });
        return;
      }
      const result = songRequestService.clearPendingRequests();
      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/sr/toggle-accepting') {
      if (req.method !== 'POST') {
        sendJson(res, 405, {
          ok: false,
          reason: 'method_not_allowed',
          message: 'Use POST for /api/sr/toggle-accepting.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const result = songRequestService.toggleAcceptingRequests(
          typeof body.accepting === 'boolean' ? body.accepting : undefined
        );
        sendJson(res, 200, result);
      } catch (err: any) {
        const status = err?.statusCode === 413 ? 413 : 400;
        sendJson(res, status, {
          ok: false,
          reason: status === 413 ? 'payload_too_large' : 'invalid_json',
          message: err?.message || 'Invalid request body.',
        });
      }
      return;
    }

    sendJson(res, 404, { ok: false, reason: 'not_found', message: 'Unknown Song Request endpoint.' });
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
      '.svg': 'image/svg+xml',
    };

    this.server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin || WILDCARD);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Otofy-Token');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const host = req.headers.host || `${HOST}:${port}`;
      const parsedUrl = new URL(req.url || '/', `http://${host}`);
      const pathname = parsedUrl.pathname;

      if (pathname.startsWith('/api/sr/')) {
        void this.handleSongRequestRoute(req, res, parsedUrl, pathname).catch((err) => {
          sendJson(res, 500, {
            ok: false,
            reason: 'internal_error',
            message: err?.message || 'Internal server error',
          });
        });
        return;
      }

      if (pathname === '/api/nowplaying') {
        sendJson(res, 200, this.currentState);
        return;
      }

      if (pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        res.write('data: ' + JSON.stringify(this.currentState) + '\n\n');
        res.write(
          'event: sr_queue\ndata: ' +
            JSON.stringify({
              enabled: songRequestService.isEnabled(),
              ...songRequestService.getQueueSnapshot(),
            }) +
            '\n\n'
        );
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

      const relPath =
        pathname === '/'
          ? 'index.html'
          : pathname === '/dashboard'
          ? 'dashboard.html'
          : pathname.replace(/^\/+/, '');
      const filePath = path.resolve(this.staticDir, relPath);
      if (filePath !== this.staticDir && !filePath.startsWith(this.staticDir + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
      }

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
          'Cache-Control': 'no-cache, no-store, must-revalidate',
        });
        fs.createReadStream(filePath).pipe(res);
      });
    });

    this.server.on('error', (err: any) => {
      console.warn('[ObsOverlayService] Server error:', err?.message || err);
    });

    this.server.listen(port, HOST, () => {
      console.log(`[ObsOverlayService] OBS & Song Request server listening at http://${HOST}:${port}`);
    });
  }

  private broadcastCurrentState(): void {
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

  public setTheme(theme: ObsOverlayTheme): void {
    const normalized: ObsOverlayTheme =
      theme === 'adaptive'
        ? 'adaptive'
        : theme === 'chrome'
        ? 'chrome'
        : theme === 'editorial'
        ? 'editorial'
        : theme === 'vinyl'
        ? 'vinyl'
        : '1bit';
    if (this.currentState.theme === normalized) return;
    this.currentState = {
      ...this.currentState,
      theme: normalized,
      updatedAt: Date.now(),
    };
    this.broadcastCurrentState();
  }

  public setPromoEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.currentState.promoEnabled === next) return;
    this.currentState = {
      ...this.currentState,
      promoEnabled: next,
      updatedAt: Date.now(),
    };
    this.broadcastCurrentState();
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
      requestedBy: typeof payload.requestedBy === 'string' ? payload.requestedBy : this.currentState.requestedBy,
      theme:
        payload.theme === '1bit' ||
        payload.theme === 'adaptive' ||
        payload.theme === 'chrome' ||
        payload.theme === 'editorial' ||
        payload.theme === 'vinyl'
          ? payload.theme
          : this.currentState.theme,
      promoEnabled:
        typeof payload.promoEnabled === 'boolean'
          ? payload.promoEnabled
          : this.currentState.promoEnabled,
      updatedAt: Date.now(),
    };

    this.broadcastCurrentState();
  }

  public broadcastSrQueue(
    snapshot?: SongRequestQueueSnapshot & { enabled?: boolean }
  ): void {
    if (this.sseClients.size === 0) return;
    const payload = snapshot || {
      enabled: songRequestService.isEnabled(),
      ...songRequestService.getQueueSnapshot(),
    };
    const sseMessage = 'event: sr_queue\ndata: ' + JSON.stringify(payload) + '\n\n';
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
