import { audioEngine } from '../audio/AudioEngine';
import { formatDurationSec } from '../db/repository';
import type { Track } from '../types';
import {
  OTOFY_CLOUD_URL,
  OTOFY_JOIN_BASE_URL,
  toCanonicalCloudTrack,
  type CanonicalCloudTrack,
} from './otofyCloudService';

export interface ListenTogetherMember {
  clientId: string;
  role: 'host' | 'guest';
  name: string;
  avatar?: string;
  device: 'desktop' | 'mobile';
}

export interface ListenTogetherStateSnapshot {
  role: 'idle' | 'host' | 'guest';
  sessionToken: string;
  activeRoomToken: string | null;
  connected: boolean;
  hostName: string;
  allowGuestQueue: boolean;
  members: ListenTogetherMember[];
}

type StateListener = (state: ListenTogetherStateSnapshot) => void;
type GuestPlaybackHandler = (payload: {
  track: Track | null;
  isPlaying: boolean;
  targetPositionSec: number;
  queue: Track[];
}) => void;

function generateEphemeralSessionToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function canonicalToLocalTrack(ct: CanonicalCloudTrack, index = 0): Track {
  const localId = ct.source === 'SC' ? `sc-${ct.sourceId}` : ct.sourceId;
  return {
    id: localId,
    number: index + 1,
    title: ct.title || 'Untitled',
    artist: ct.artist || 'Unknown Artist',
    artists: ct.artists,
    album: ct.album || '',
    duration: formatDurationSec(ct.durationSec || 0),
    durationSec: ct.durationSec || 0,
    dateAdded: 'Listen Together',
    source: ct.source,
    sourceLabel: ct.source === 'SC' ? 'SoundCloud' : 'YouTube Music',
    iconName: 'music',
    gradientFrom: '#142347',
    gradientTo: '#020617',
    isLiked: false,
    artworkUrl: ct.artworkUrl,
    thumbnail: ct.artworkUrl,
    sourceId: ct.sourceId,
    artistBrowseId: ct.artistBrowseId,
    albumBrowseId: ct.albumBrowseId,
    externalUrl: ct.externalUrl,
  };
}

class ListenTogetherService {
  // Fresh ephemeral token generated once per app process launch
  private readonly sessionToken: string = generateEphemeralSessionToken();
  private readonly clientId: string = crypto.randomUUID().slice(0, 12);

  private ws: WebSocket | null = null;
  private role: 'idle' | 'host' | 'guest' = 'idle';
  private activeRoomToken: string | null = null;
  private connected = false;
  private hostName = 'Host';
  private allowGuestQueue = false;
  private members: ListenTogetherMember[] = [];
  private clockOffsetMs = 0;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<StateListener>();
  private guestPlaybackHandler: GuestPlaybackHandler | null = null;
  private lastHostStateProvider: (() => { track: Track | null; isPlaying: boolean; positionSec: number; queue: Track[] }) | null = null;

  public getSessionToken(): string {
    return this.sessionToken;
  }

  public getInviteUrl(token?: string): string {
    const t = token || this.activeRoomToken || this.sessionToken;
    return `${OTOFY_JOIN_BASE_URL}?token=${encodeURIComponent(t)}`;
  }

  public getSnapshot(): ListenTogetherStateSnapshot {
    return {
      role: this.role,
      sessionToken: this.sessionToken,
      activeRoomToken: this.activeRoomToken,
      connected: this.connected,
      hostName: this.hostName,
      allowGuestQueue: this.allowGuestQueue,
      members: this.members,
    };
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  public setGuestPlaybackHandler(handler: GuestPlaybackHandler): void {
    this.guestPlaybackHandler = handler;
  }

  public setHostStateProvider(
    provider: () => { track: Track | null; isPlaying: boolean; positionSec: number; queue: Track[] }
  ): void {
    this.lastHostStateProvider = provider;
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {}
    });
  }

  public ensureHosting(displayName: string, avatar?: string): void {
    if (this.role === 'guest') return;
    if (this.role === 'host' && this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.role = 'host';
    this.activeRoomToken = this.sessionToken;
    this.hostName = displayName || 'Host';
    this.connectSocket(this.sessionToken, 'host', this.hostName, avatar);
  }

  public joinRoom(roomToken: string, displayName: string, avatar?: string): void {
    const cleaned = roomToken.trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(cleaned)) return;
    if (cleaned === this.sessionToken && this.role === 'host') return;
    this.disconnectInternal();
    this.role = 'guest';
    this.activeRoomToken = cleaned;
    this.connectSocket(cleaned, 'guest', displayName || 'Listener', avatar);
    this.emit();
  }

  public leaveRoom(): void {
    this.disconnectInternal();
    this.role = 'idle';
    this.activeRoomToken = null;
    this.connected = false;
    this.members = [];
    this.emit();
  }

  public broadcastHostPlayback(
    track: Track | null,
    isPlaying: boolean,
    positionSec: number,
    queue: Track[] = []
  ): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const canonicalTrack = track ? toCanonicalCloudTrack(track) : null;
    const canonicalQueue = queue
      .slice(0, 30)
      .map((t) => toCanonicalCloudTrack(t))
      .filter((t): t is CanonicalCloudTrack => t !== null);

    try {
      this.ws.send(
        JSON.stringify({
          type: 'room:playback_update',
          currentTrack: canonicalTrack,
          isPlaying,
          positionSec: Number.isFinite(positionSec) ? Math.max(0, positionSec) : 0,
          queue: canonicalQueue,
        })
      );
    } catch {}
  }

  public setAllowGuestQueue(allow: boolean): void {
    if (this.role !== 'host') return;
    this.allowGuestQueue = allow;
    this.emit();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:settings', allowGuestQueue: allow }));
      } catch {}
    }
  }

  private disconnectInternal(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close(1000, 'Leave');
      } catch {}
      this.ws = null;
    }
  }

  private connectSocket(roomToken: string, role: 'host' | 'guest', name: string, avatar?: string): void {
    this.disconnectInternal();
    const wsBase = OTOFY_CLOUD_URL.replace(/^http/, 'ws');
    const params = new URLSearchParams({
      role,
      name: name.slice(0, 48),
      device: 'desktop',
      clientId: this.clientId,
    });
    if (avatar && (avatar.startsWith('http://') || avatar.startsWith('https://'))) {
      params.set('avatar', avatar);
    }
    const url = `${wsBase}/v1/room/${encodeURIComponent(roomToken)}/ws?${params.toString()}`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.emit();

        // Measure clock offset immediately
        try {
          ws.send(JSON.stringify({ type: 'ping', clientSentMs: Date.now() }));
        } catch {}

        // If hosting, push current playback state right away
        if (role === 'host' && this.lastHostStateProvider) {
          const cur = this.lastHostStateProvider();
          this.broadcastHostPlayback(cur.track, cur.isPlaying, cur.positionSec, cur.queue);
        }

        // Periodic heartbeat (host sends playback position every 5s when playing; guest pings every 15s)
        this.heartbeatTimer = setInterval(() => {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
          if (this.role === 'host' && this.lastHostStateProvider) {
            const cur = this.lastHostStateProvider();
            if (cur.isPlaying && cur.track) {
              this.broadcastHostPlayback(cur.track, cur.isPlaying, audioEngine.currentTime || cur.positionSec, cur.queue);
            }
          } else if (this.role === 'guest') {
            try {
              this.ws.send(JSON.stringify({ type: 'ping', clientSentMs: Date.now() }));
            } catch {}
          }
        }, role === 'host' ? 5000 : 15000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          this.handleMessage(msg);
        } catch {}
      };

      ws.onclose = () => {
        this.connected = false;
        if (this.ws === ws) this.ws = null;
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        this.emit();

        if (this.role !== 'idle' && this.activeRoomToken === roomToken) {
          this.reconnectTimer = setTimeout(() => {
            if (this.role !== 'idle' && this.activeRoomToken === roomToken) {
              this.connectSocket(roomToken, role, name, avatar);
            }
          }, 3000);
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
    } catch {}
  }

  private handleMessage(msg: any): void {
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'pong' && typeof msg.serverNowMs === 'number') {
      const now = Date.now();
      const rtt = typeof msg.clientSentMs === 'number' ? Math.max(0, now - msg.clientSentMs) : 0;
      const estimatedServerNow = msg.serverNowMs + rtt / 2;
      this.clockOffsetMs = estimatedServerNow - now;
      return;
    }

    if (msg.type === 'room:members') {
      this.members = Array.isArray(msg.members) ? msg.members : [];
      if (typeof msg.hostName === 'string') this.hostName = msg.hostName;
      this.emit();
      return;
    }

    if (msg.type === 'room:settings') {
      if (typeof msg.allowGuestQueue === 'boolean') {
        this.allowGuestQueue = msg.allowGuestQueue;
        this.emit();
      }
      return;
    }

    if (msg.type === 'room:closed') {
      if (this.role === 'guest') {
        this.leaveRoom();
      }
      return;
    }

    if (msg.type === 'room:snapshot' || msg.type === 'room:playback_update') {
      if (Array.isArray(msg.members)) this.members = msg.members;
      if (typeof msg.hostName === 'string') this.hostName = msg.hostName;
      if (typeof msg.allowGuestQueue === 'boolean') this.allowGuestQueue = msg.allowGuestQueue;
      this.emit();

      if (this.role === 'guest' && this.guestPlaybackHandler) {
        const isPlaying = Boolean(msg.isPlaying);
        const basePos = typeof msg.positionSec === 'number' ? msg.positionSec : 0;
        const updatedAt = typeof msg.updatedAtServerMs === 'number' ? msg.updatedAtServerMs : Date.now();
        const serverNow = Date.now() + this.clockOffsetMs;
        const elapsedSec = isPlaying ? Math.max(0, (serverNow - updatedAt) / 1000) : 0;
        const targetPositionSec = Math.max(0, basePos + elapsedSec);

        const track = msg.currentTrack ? canonicalToLocalTrack(msg.currentTrack, 0) : null;
        const queue = Array.isArray(msg.queue)
          ? msg.queue.map((q: CanonicalCloudTrack, idx: number) => canonicalToLocalTrack(q, idx))
          : [];

        this.guestPlaybackHandler({
          track,
          isPlaying,
          targetPositionSec,
          queue,
        });
      }
    }
  }
}

export const listenTogetherService = new ListenTogetherService();
