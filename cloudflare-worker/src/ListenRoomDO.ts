import { DurableObject } from 'cloudflare:workers';

export interface CanonicalTrack {
  source: 'YT' | 'SC';
  sourceId: string;
  title: string;
  artist: string;
  artists?: string[];
  album?: string;
  durationSec: number;
  artworkUrl?: string;
  artistBrowseId?: string;
  albumBrowseId?: string;
  externalUrl?: string;
}

export interface RoomMemberAttachment {
  clientId: string;
  role: 'host' | 'guest';
  name: string;
  avatar?: string;
  device: 'desktop' | 'mobile';
  joinedAtMs: number;
}

export interface PersistedRoomState {
  active: boolean;
  hostClientId: string | null;
  hostName: string;
  hostAvatar?: string;
  allowGuestQueue: boolean;
  isPlaying: boolean;
  currentTrack: CanonicalTrack | null;
  positionSec: number;
  updatedAtServerMs: number;
  queue: CanonicalTrack[];
  hostDisconnectedAtMs: number | null;
}

const DEFAULT_STATE: PersistedRoomState = {
  active: false,
  hostClientId: null,
  hostName: 'Host',
  allowGuestQueue: false,
  isPlaying: false,
  currentTrack: null,
  positionSec: 0,
  updatedAtServerMs: 0,
  queue: [],
  hostDisconnectedAtMs: null,
};

const MAX_QUEUE_SIZE = 100;
const HOST_GRACE_MS = 20_000;

export class ListenRoomDO extends DurableObject {
  private stateCache: PersistedRoomState | null = null;

  private async getState(): Promise<PersistedRoomState> {
    if (this.stateCache) return this.stateCache;
    const stored = await this.ctx.storage.get<PersistedRoomState>('room_state');
    this.stateCache = stored ? { ...DEFAULT_STATE, ...stored } : { ...DEFAULT_STATE };
    return this.stateCache;
  }

  private async saveState(state: PersistedRoomState): Promise<void> {
    this.stateCache = state;
    await this.ctx.storage.put('room_state', state);
  }

  private getMembers(): Array<{
    clientId: string;
    role: 'host' | 'guest';
    name: string;
    avatar?: string;
    device: 'desktop' | 'mobile';
  }> {
    const sockets = this.ctx.getWebSockets();
    const list: Array<{
      clientId: string;
      role: 'host' | 'guest';
      name: string;
      avatar?: string;
      device: 'desktop' | 'mobile';
    }> = [];
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
      if (att) {
        list.push({
          clientId: att.clientId,
          role: att.role,
          name: att.name,
          avatar: att.avatar,
          device: att.device,
        });
      }
    }
    return list;
  }

  private buildSnapshot(state: PersistedRoomState) {
    return {
      type: 'room:snapshot',
      active: state.active,
      hostName: state.hostName,
      hostAvatar: state.hostAvatar,
      allowGuestQueue: state.allowGuestQueue,
      isPlaying: state.isPlaying,
      currentTrack: state.currentTrack,
      positionSec: state.positionSec,
      updatedAtServerMs: state.updatedAtServerMs,
      serverNowMs: Date.now(),
      queue: state.queue,
      members: this.getMembers(),
    };
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (exclude && ws === exclude) continue;
      try {
        ws.send(text);
      } catch {
        // Ignore broken sockets; webSocketClose will clean up
      }
    }
  }

  async getPublicInfo(): Promise<{
    active: boolean;
    hostName: string;
    hostAvatar?: string;
    listenersCount: number;
    isPlaying: boolean;
    track: CanonicalTrack | null;
  }> {
    const state = await this.getState();
    const members = this.getMembers();
    const hasHostConnected = members.some((m) => m.role === 'host');
    const isActive = state.active && (hasHostConnected || (state.hostDisconnectedAtMs !== null && Date.now() - state.hostDisconnectedAtMs < HOST_GRACE_MS));
    return {
      active: isActive,
      hostName: state.hostName,
      hostAvatar: state.hostAvatar,
      listenersCount: members.length,
      isPlaying: state.isPlaying,
      track: state.currentTrack,
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith('/info')) {
      const info = await this.getPublicInfo();
      return Response.json(info);
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const roleParam = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
    const name = (url.searchParams.get('name') || (roleParam === 'host' ? 'Host' : 'Listener')).slice(0, 48);
    const avatar = url.searchParams.get('avatar') || undefined;
    const device = url.searchParams.get('device') === 'mobile' ? 'mobile' : 'desktop';
    const clientId = url.searchParams.get('clientId') || crypto.randomUUID();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const attachment: RoomMemberAttachment = {
      clientId,
      role: roleParam,
      name,
      avatar,
      device,
      joinedAtMs: Date.now(),
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    const state = await this.getState();
    if (roleParam === 'host') {
      // Close any previous stale host socket
      for (const ws of this.ctx.getWebSockets()) {
        if (ws === server) continue;
        const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
        if (att?.role === 'host') {
          try {
            ws.close(1000, 'Host reconnected');
          } catch {}
        }
      }
      state.active = true;
      state.hostClientId = clientId;
      state.hostName = name;
      state.hostAvatar = avatar;
      state.hostDisconnectedAtMs = null;
      await this.ctx.storage.deleteAlarm();
      await this.saveState(state);
    }

    // Send full snapshot to the newly connected socket
    try {
      server.send(JSON.stringify(this.buildSnapshot(state)));
    } catch {}

    // Notify everyone else of updated member list
    this.broadcast(
      {
        type: 'room:members',
        members: this.getMembers(),
        hostName: state.hostName,
        active: state.active,
      },
      server
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    let msg: any;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
    if (!att) return;

    if (msg.type === 'ping') {
      try {
        ws.send(
          JSON.stringify({
            type: 'pong',
            clientSentMs: typeof msg.clientSentMs === 'number' ? msg.clientSentMs : Date.now(),
            serverNowMs: Date.now(),
          })
        );
      } catch {}
      return;
    }

    const state = await this.getState();

    if (msg.type === 'room:resync') {
      try {
        ws.send(JSON.stringify(this.buildSnapshot(state)));
      } catch {}
      return;
    }

    if (msg.type === 'room:playback_update' && att.role === 'host') {
      const now = Date.now();
      state.active = true;
      state.isPlaying = Boolean(msg.isPlaying);
      if (msg.currentTrack !== undefined) {
        state.currentTrack = msg.currentTrack || null;
      }
      if (typeof msg.positionSec === 'number' && Number.isFinite(msg.positionSec)) {
        state.positionSec = Math.max(0, msg.positionSec);
      }
      if (Array.isArray(msg.queue)) {
        state.queue = msg.queue.slice(0, MAX_QUEUE_SIZE);
      }
      state.updatedAtServerMs = now;
      await this.saveState(state);

      this.broadcast(
        {
          type: 'room:playback_update',
          isPlaying: state.isPlaying,
          currentTrack: state.currentTrack,
          positionSec: state.positionSec,
          updatedAtServerMs: now,
          serverNowMs: now,
          queue: state.queue,
        },
        ws
      );
      return;
    }

    if (msg.type === 'room:settings' && att.role === 'host') {
      if (typeof msg.allowGuestQueue === 'boolean') {
        state.allowGuestQueue = msg.allowGuestQueue;
        await this.saveState(state);
        this.broadcast({
          type: 'room:settings',
          allowGuestQueue: state.allowGuestQueue,
        });
      }
      return;
    }

    if (msg.type === 'room:queue_add' && msg.track) {
      if (att.role !== 'host' && !state.allowGuestQueue) return;
      if (state.queue.length >= MAX_QUEUE_SIZE) return;
      const track: CanonicalTrack = msg.track;
      state.queue.push(track);
      await this.saveState(state);
      this.broadcast({
        type: 'room:queue_updated',
        queue: state.queue,
        addedBy: att.name,
      });
      return;
    }

    if (msg.type === 'room:queue_remove' && att.role === 'host') {
      const idx = typeof msg.index === 'number' ? msg.index : -1;
      if (idx >= 0 && idx < state.queue.length) {
        state.queue.splice(idx, 1);
        await this.saveState(state);
        this.broadcast({
          type: 'room:queue_updated',
          queue: state.queue,
        });
      }
      return;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleSocketLeave(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleSocketLeave(ws);
  }

  private async handleSocketLeave(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
    try {
      ws.close();
    } catch {}

    const state = await this.getState();
    const remainingMembers = this.getMembers().filter((m) => m.clientId !== att?.clientId);

    if (att?.role === 'host') {
      const anotherHost = remainingMembers.some((m) => m.role === 'host');
      if (!anotherHost) {
        state.hostDisconnectedAtMs = Date.now();
        state.isPlaying = false;
        await this.saveState(state);
        await this.ctx.storage.setAlarm(Date.now() + HOST_GRACE_MS);
      }
    }

    this.broadcast({
      type: 'room:members',
      members: remainingMembers,
      hostName: state.hostName,
      active: state.active,
    });
  }

  async alarm(): Promise<void> {
    const state = await this.getState();
    const hasHost = this.getMembers().some((m) => m.role === 'host');
    if (hasHost) return;

    state.active = false;
    state.isPlaying = false;
    state.currentTrack = null;
    state.queue = [];
    await this.saveState(state);

    this.broadcast({ type: 'room:closed', reason: 'host_disconnected' });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, 'Room closed');
      } catch {}
    }
    await this.ctx.storage.delete('room_state');
    this.stateCache = null;
  }
}
