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
