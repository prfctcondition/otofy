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
  computerName?: string;
  avatar?: string;
  badge?: 'creator' | 'crimson';
  device: 'desktop' | 'mobile';
  joinedAtMs: number;
  lastSeenMs?: number;
  approved: boolean;
  replaced?: boolean;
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
const HOST_GRACE_MS = 12_000;
const STALE_SOCKET_MS = 65_000; // Clients ping every 25s; >65s silence = dead/ghost socket

export class ListenRoomDO extends DurableObject {
  private stateCache: PersistedRoomState | null = null;
  private approvedGuestIds: Set<string> = new Set();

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

  private pruneGhostSockets(exclude?: WebSocket): boolean {
    const now = Date.now();
    let pruned = false;
    for (const ws of this.ctx.getWebSockets()) {
      if (exclude && ws === exclude) continue;
      const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
      const isClosed = typeof (ws as any).readyState === 'number' && (ws as any).readyState !== 1;
      const lastSeen = att?.lastSeenMs ?? att?.joinedAtMs ?? now;
      const isStale = now - lastSeen > STALE_SOCKET_MS;
      if (!att || isClosed || isStale) {
        try {
          ws.close(1001, 'Stale connection pruned');
        } catch {}
        pruned = true;
      }
    }
    return pruned;
  }

  private getMembers(excludeWs?: WebSocket): Array<{
    clientId: string;
    role: 'host' | 'guest';
    name: string;
    computerName?: string;
    avatar?: string;
    badge?: 'creator' | 'crimson';
    device: 'desktop' | 'mobile';
  }> {
    this.pruneGhostSockets(excludeWs);
    const sockets = this.ctx.getWebSockets();
    const seen = new Set<string>();
    const list: Array<{
      clientId: string;
      role: 'host' | 'guest';
      name: string;
      computerName?: string;
      avatar?: string;
      badge?: 'creator' | 'crimson';
      device: 'desktop' | 'mobile';
    }> = [];
    for (const ws of sockets) {
      if (excludeWs && ws === excludeWs) continue;
      if (typeof (ws as any).readyState === 'number' && (ws as any).readyState !== 1) continue;
      const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
      if (att && !att.replaced && att.approved !== false && !seen.has(att.clientId)) {
        seen.add(att.clientId);
        list.push({
          clientId: att.clientId,
          role: att.role,
          name: att.name,
          computerName: att.computerName || att.name,
          avatar: att.avatar,
          ...(att.badge ? { badge: att.badge } : {}),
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
      const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
      if (att && att.approved === false) continue;
      try {
        ws.send(text);
      } catch {
        // Immediately close broken zombie socket so it cannot linger as a ghost member
        try {
          ws.close(1001, 'Broken socket');
        } catch {}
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

  public async closeByHost(clientId: string): Promise<{ closed: boolean }> {
    const state = await this.getState();
    if (!state.hostClientId || (clientId && state.hostClientId !== clientId)) {
      return { closed: false };
    }
    await this.ctx.storage.deleteAlarm();
    state.active = false;
    state.isPlaying = false;
    state.currentTrack = null;
    state.queue = [];
    this.broadcast({ type: 'room:closed', reason: 'host_ended' });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4000, 'Host closed app');
      } catch {}
    }
    await this.ctx.storage.delete('room_state');
    this.stateCache = null;
    this.approvedGuestIds.clear();
    return { closed: true };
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
    const computerName = (url.searchParams.get('computerName') || name).slice(0, 64);
    const avatar = url.searchParams.get('avatar') || undefined;
    const rawBadge = url.searchParams.get('badge');
    const badge: 'creator' | 'crimson' | undefined =
      rawBadge === 'creator' || rawBadge === 'crimson' ? rawBadge : undefined;
    const device = url.searchParams.get('device') === 'mobile' ? 'mobile' : 'desktop';
    const clientId = url.searchParams.get('clientId') || crypto.randomUUID();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const isReturningApprovedGuest = roleParam === 'guest' && this.approvedGuestIds.has(clientId);
    const now = Date.now();
    const attachment: RoomMemberAttachment = {
      clientId,
      role: roleParam,
      name,
      computerName,
      avatar,
      ...(badge ? { badge } : {}),
      device,
      joinedAtMs: now,
      lastSeenMs: now,
      approved: roleParam === 'host' || isReturningApprovedGuest,
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    // Prune any dead/ghost sockets and mark+close duplicate sockets for this same clientId
    // Marking replaced=true BEFORE close() ensures async webSocketClose(oldWs) never strips the live reconnected member!
    this.pruneGhostSockets(server);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === server) continue;
      const prevAtt = ws.deserializeAttachment() as RoomMemberAttachment | null;
      if (prevAtt && prevAtt.clientId === clientId) {
        prevAtt.replaced = true;
        try {
          ws.serializeAttachment(prevAtt);
        } catch {}
        try {
          ws.close(1000, 'Replaced by newer connection');
        } catch {}
      }
    }

    const state = await this.getState();
    if (roleParam === 'host') {
      // Mark and close any previous stale host socket
      for (const ws of this.ctx.getWebSockets()) {
        if (ws === server) continue;
        const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
        if (att?.role === 'host') {
          att.replaced = true;
          try {
            ws.serializeAttachment(att);
          } catch {}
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

      try {
        server.send(JSON.stringify(this.buildSnapshot(state)));
      } catch {}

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

    // Guest connection: allow seamless reconnect if already approved in this session, otherwise require host approval
    const hostSockets: WebSocket[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as RoomMemberAttachment | null;
      if (att && !att.replaced && att.role === 'host') {
        hostSockets.push(ws);
      }
    }

    const hostInGrace =
      state.active &&
      state.hostDisconnectedAtMs !== null &&
      Date.now() - state.hostDisconnectedAtMs < HOST_GRACE_MS;

    if (hostSockets.length === 0 && !(isReturningApprovedGuest && hostInGrace)) {
      try {
        server.send(JSON.stringify({ type: 'room:closed', reason: 'host_offline' }));
        server.close(4004, 'Host offline');
      } catch {}
      return new Response(null, { status: 101, webSocket: client });
    }

    if (isReturningApprovedGuest) {
      try {
        server.send(JSON.stringify(this.buildSnapshot(state)));
      } catch {}
      this.broadcast({
        type: 'room:members',
        members: this.getMembers(),
        hostName: state.hostName,
        active: state.active,
      });
      return new Response(null, { status: 101, webSocket: client });
    }

    try {
      server.send(
        JSON.stringify({
          type: 'room:pending_approval',
          hostName: state.hostName,
        })
      );
    } catch {}

    const reqPayload = JSON.stringify({
      type: 'room:join_request',
      clientId,
      name,
      computerName,
      avatar,
      ...(badge ? { badge } : {}),
      device,
    });
    for (const hws of hostSockets) {
      try {
        hws.send(reqPayload);
      } catch {}
    }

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

    // Refresh liveness timestamp on every incoming message/ping
    att.lastSeenMs = Date.now();
    ws.serializeAttachment(att);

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

    if (msg.type === 'room:approve_join' && att.role === 'host') {
      const targetId = typeof msg.clientId === 'string' ? msg.clientId : '';
      if (!targetId) return;
      for (const guestWs of this.ctx.getWebSockets()) {
        const gAtt = guestWs.deserializeAttachment() as RoomMemberAttachment | null;
        if (gAtt && gAtt.role === 'guest' && gAtt.clientId === targetId) {
          gAtt.approved = true;
          this.approvedGuestIds.add(targetId);
          guestWs.serializeAttachment(gAtt);
          try {
            guestWs.send(JSON.stringify(this.buildSnapshot(state)));
          } catch {}
          this.broadcast({
            type: 'room:members',
            members: this.getMembers(),
            hostName: state.hostName,
            active: state.active,
          });
          break;
        }
      }
      return;
    }

    if (msg.type === 'room:reject_join' && att.role === 'host') {
      const targetId = typeof msg.clientId === 'string' ? msg.clientId : '';
      if (!targetId) return;
      for (const guestWs of this.ctx.getWebSockets()) {
        const gAtt = guestWs.deserializeAttachment() as RoomMemberAttachment | null;
        if (gAtt && gAtt.role === 'guest' && gAtt.clientId === targetId) {
          try {
            guestWs.send(JSON.stringify({ type: 'room:join_rejected', reason: 'host_rejected' }));
            guestWs.close(4003, 'Rejected by host');
          } catch {}
          break;
        }
      }
      return;
    }

    if (msg.type === 'room:kick_member' && att.role === 'host') {
      const targetId = typeof msg.clientId === 'string' ? msg.clientId : '';
      if (!targetId) return;
      this.approvedGuestIds.delete(targetId);
      for (const guestWs of this.ctx.getWebSockets()) {
        const gAtt = guestWs.deserializeAttachment() as RoomMemberAttachment | null;
        if (gAtt && gAtt.role === 'guest' && gAtt.clientId === targetId) {
          try {
            guestWs.send(JSON.stringify({ type: 'room:kicked', reason: 'host_kicked' }));
            guestWs.close(4005, 'Disconnected by host');
          } catch {}
        }
      }
      this.broadcast({
        type: 'room:members',
        members: this.getMembers().filter((m) => m.clientId !== targetId),
        hostName: state.hostName,
        active: state.active,
      });
      return;
    }

    if (msg.type === 'room:transfer_host' && att.role === 'host') {
      const targetId = typeof msg.clientId === 'string' ? msg.clientId : '';
      if (!targetId || targetId === att.clientId) return;

      let targetWs: WebSocket | null = null;
      let targetAtt: RoomMemberAttachment | null = null;
      for (const candidateWs of this.ctx.getWebSockets()) {
        const cAtt = candidateWs.deserializeAttachment() as RoomMemberAttachment | null;
        if (cAtt && cAtt.role === 'guest' && cAtt.approved !== false && cAtt.clientId === targetId) {
          targetWs = candidateWs;
          targetAtt = cAtt;
          break;
        }
      }
      if (!targetWs || !targetAtt) return;

      const previousHostName = att.name;
      // Demote current host to approved guest
      att.role = 'guest';
      att.approved = true;
      ws.serializeAttachment(att);

      // Promote target guest to host
      targetAtt.role = 'host';
      targetAtt.approved = true;
      targetWs.serializeAttachment(targetAtt);

      state.active = true;
      state.hostClientId = targetAtt.clientId;
      state.hostName = targetAtt.name;
      state.hostAvatar = targetAtt.avatar;
      state.hostDisconnectedAtMs = null;
      await this.ctx.storage.deleteAlarm();
      await this.saveState(state);

      try {
        targetWs.send(
          JSON.stringify({
            type: 'room:role_changed',
            role: 'host',
            hostClientId: state.hostClientId,
            hostName: state.hostName,
            hostAvatar: state.hostAvatar,
          })
        );
      } catch {}

      try {
        ws.send(
          JSON.stringify({
            type: 'room:role_changed',
            role: 'guest',
            hostClientId: state.hostClientId,
            hostName: state.hostName,
            hostAvatar: state.hostAvatar,
          })
        );
      } catch {}

      this.broadcast({
        type: 'room:host_transferred',
        newHostClientId: targetAtt.clientId,
        newHostName: targetAtt.name,
        previousHostName,
      });

      this.broadcast({
        type: 'room:members',
        members: this.getMembers(),
        hostName: state.hostName,
        active: state.active,
      });
      return;
    }

    if (msg.type === 'room:end_session' && att.role === 'host') {
      const closeRoom = Boolean(msg.closeRoom);
      state.active = false;
      state.isPlaying = false;
      if (closeRoom) {
        state.currentTrack = null;
        state.queue = [];
        await this.ctx.storage.deleteAlarm();
      }
      await this.saveState(state);
      for (const guestWs of this.ctx.getWebSockets()) {
        const gAtt = guestWs.deserializeAttachment() as RoomMemberAttachment | null;
        if (gAtt && gAtt.role === 'guest') {
          try {
            guestWs.send(JSON.stringify({ type: 'room:closed', reason: 'host_ended' }));
            guestWs.close(4000, 'Session ended');
          } catch {}
        }
      }
      if (closeRoom) {
        await this.ctx.storage.delete('room_state');
        this.stateCache = null;
      } else {
        this.broadcast({
          type: 'room:members',
          members: this.getMembers().filter((m) => m.role === 'host'),
          hostName: state.hostName,
          active: false,
        });
      }
      return;
    }

    if (msg.type === 'room:profile_update') {
      if (typeof msg.name === 'string' && msg.name.trim()) {
        att.name = msg.name.trim().slice(0, 48);
      }
      if (msg.avatar === null) {
        att.avatar = undefined;
      } else if (typeof msg.avatar === 'string' && (msg.avatar.startsWith('http://') || msg.avatar.startsWith('https://'))) {
        att.avatar = msg.avatar.slice(0, 512);
      }
      if (msg.badge === 'creator' || msg.badge === 'crimson') {
        att.badge = msg.badge;
      } else if (msg.badge === null) {
        att.badge = undefined;
      }
      ws.serializeAttachment(att);

      if (att.role === 'host') {
        state.hostName = att.name;
        state.hostAvatar = att.avatar;
        await this.saveState(state);
      }

      this.broadcast({
        type: 'room:members',
        members: this.getMembers(),
        hostName: state.hostName,
        active: state.active,
      });
      return;
    }

    if (msg.type === 'room:resync') {
      if (att.approved === false) return;
      try {
        ws.send(JSON.stringify(this.buildSnapshot(state)));
      } catch {}
      return;
    }

    if (msg.type === 'room:playback_update' && att.role === 'host') {
      const now = Date.now();
      const wasHostMarkedOffline = state.hostDisconnectedAtMs !== null;
      state.active = true;
      state.hostDisconnectedAtMs = null;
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
      if (wasHostMarkedOffline) {
        await this.ctx.storage.deleteAlarm();
      }
      await this.saveState(state);

      if (wasHostMarkedOffline) {
        this.broadcast({
          type: 'room:members',
          members: this.getMembers(),
          hostName: state.hostName,
          active: state.active,
        });
      }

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

    // Lightweight periodic verification heartbeat from host (in-memory only, zero SQLite writes)
    if (msg.type === 'room:verify' && att.role === 'host') {
      const now = Date.now();
      const incomingCanonical = typeof msg.canonicalId === 'string' ? msg.canonicalId : '';
      state.isPlaying = Boolean(msg.isPlaying);
      if (typeof msg.positionSec === 'number' && Number.isFinite(msg.positionSec)) {
        state.positionSec = Math.max(0, msg.positionSec);
      }
      state.updatedAtServerMs = now;
      this.stateCache = state;

      this.broadcast(
        {
          type: 'room:verify',
          canonicalId: incomingCanonical || (state.currentTrack ? `${state.currentTrack.source}:${state.currentTrack.sourceId}` : ''),
          isPlaying: state.isPlaying,
          positionSec: state.positionSec,
          updatedAtServerMs: now,
          serverNowMs: now,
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

    // If this socket was superseded by a newer connection for the same client (e.g. VPN reconnect),
    // do NOT remove the live member or broadcast a spurious disconnect.
    if (att?.replaced) {
      return;
    }

    const state = await this.getState();
    // Exclude ONLY this closing socket instance — never filter by clientId, because a newer
    // live socket for the same clientId may already be connected.
    const remainingMembers = this.getMembers(ws);

    if (att?.role === 'guest' && att.approved === false) {
      const cancelMsg = JSON.stringify({
        type: 'room:join_request_cancelled',
        clientId: att.clientId,
      });
      for (const hws of this.ctx.getWebSockets()) {
        const hAtt = hws.deserializeAttachment() as RoomMemberAttachment | null;
        if (hAtt && !hAtt.replaced && hAtt.role === 'host') {
          try {
            hws.send(cancelMsg);
          } catch {}
        }
      }
      return;
    }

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
    this.approvedGuestIds.clear();
  }
}
