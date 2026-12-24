import { DurableObject } from 'cloudflare:workers';

interface SyncSocketAttachment {
  deviceId: string;
  deviceType: 'desktop' | 'mobile';
  connectedAtMs: number;
}

export class UserSyncDO extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const url = new URL(request.url);
    const deviceId = (url.searchParams.get('deviceId') || crypto.randomUUID()).slice(0, 64);
    const deviceType = url.searchParams.get('device') === 'mobile' ? 'mobile' : 'desktop';

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    const att: SyncSocketAttachment = {
      deviceId,
      deviceType,
      connectedAtMs: Date.now(),
    };
    server.serializeAttachment(att);

    try {
      server.send(JSON.stringify({ type: 'sync:connected', deviceId, serverNowMs: Date.now() }));
    } catch {}

    return new Response(null, { status: 101, webSocket: client });
  }

  async saveAvatar(bytes: Uint8Array): Promise<void> {
    await this.ctx.storage.put('avatar_webp', bytes);
  }

  async getAvatar(): Promise<Uint8Array | null> {
    const stored = await this.ctx.storage.get<Uint8Array | ArrayBuffer>('avatar_webp');
    if (!stored) return null;
    return stored instanceof Uint8Array ? stored : new Uint8Array(stored);
  }

  async deleteAvatar(): Promise<void> {
    await this.ctx.storage.delete('avatar_webp');
  }

  async saveSharedPlaylist(payload: string): Promise<void> {
    await this.ctx.storage.put('shared_playlist_json', payload);
  }

  async getSharedPlaylist(): Promise<string | null> {
    const stored = await this.ctx.storage.get<string>('shared_playlist_json');
    return typeof stored === 'string' && stored.length > 0 ? stored : null;
  }

  async notifyRevision(rev: number, senderDeviceId?: string): Promise<void> {
    const payload = JSON.stringify({
      type: 'sync:updated',
      rev,
      serverNowMs: Date.now(),
    });
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SyncSocketAttachment | null;
      if (senderDeviceId && att?.deviceId === senderDeviceId) continue;
      try {
        ws.send(payload);
      } catch {}
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    try {
      const parsed = JSON.parse(message);
      if (parsed?.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', serverNowMs: Date.now() }));
      }
    } catch {}
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    try {
      ws.close();
    } catch {}
  }
}
