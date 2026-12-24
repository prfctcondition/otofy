import { audioEngine } from '../audio/AudioEngine';
import { formatDurationSec } from '../db/repository';
import type { Track } from '../types';
import {
  OTOFY_CLOUD_URL,
  OTOFY_JOIN_BASE_URL,
  toCanonicalCloudTrack,
  type CanonicalCloudTrack,
} from './otofyCloudService';
import { playJoinRequestSound } from '../utils/notificationSound';

export type ListenTogetherBadge = 'creator' | 'crimson';

export interface ListenTogetherMember {
  clientId: string;
  role: 'host' | 'guest';
  name: string;
  computerName?: string;
  avatar?: string;
  badge?: ListenTogetherBadge;
  device: 'desktop' | 'mobile';
}

export interface ListenTogetherJoinRequest {
  clientId: string;
  name: string;
  computerName: string;
  avatar?: string;
  badge?: ListenTogetherBadge;
  device: 'desktop' | 'mobile';
  receivedAtMs: number;
}

export type GuestSyncReason = 'update' | 'verify' | 'drift_check';
export type GuestStreamStatus = 'idle' | 'loading' | 'retrying' | 'error';

export interface ListenTogetherStateSnapshot {
  role: 'idle' | 'host' | 'guest';
  sessionToken: string;
  activeRoomToken: string | null;
  connected: boolean;
  pendingApproval: boolean;
  hostName: string;
  allowGuestQueue: boolean;
  members: ListenTogetherMember[];
  joinRequests: ListenTogetherJoinRequest[];
  guestStreamStatus: GuestStreamStatus;
  guestRetryAttempt: number;
}

export interface GuestPlaybackAnchor {
  track: Track | null;
  canonicalId: string;
  isPlaying: boolean;
  anchorPositionSec: number;
  anchorServerMs: number;
  queue: Track[];
  revision: number;
}

type StateListener = (state: ListenTogetherStateSnapshot) => void;
type GuestPlaybackHandler = (payload: {
  anchor: GuestPlaybackAnchor;
  livePositionSec: number;
  reason: GuestSyncReason;
}) => void;

const HOST_VERIFY_INTERVAL_MS = 30_000;
const GUEST_PING_INTERVAL_MS = 45_000;
const GUEST_LOCAL_DRIFT_CHECK_MS = 2_000;
const HOST_SEEK_THROTTLE_MS = 140;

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

function getCanonicalId(track: Track | CanonicalCloudTrack | null | undefined): string {
  if (!track) return '';
  const source = track.source === 'SC' ? 'SC' : 'YT';
  const sourceId = track.sourceId || ('id' in track ? track.id : '');
  return sourceId ? `${source}:${sourceId}` : '';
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
  private pendingApproval = false;
  private hostName = 'Host';
  private allowGuestQueue = false;
  private members: ListenTogetherMember[] = [];
  private joinRequests: ListenTogetherJoinRequest[] = [];
  private localComputerName: string = 'Desktop';
  private localDisplayName: string = '';
  private localAvatar: string | undefined = undefined;
  private localBadge: ListenTogetherBadge | undefined = undefined;
  private computerNamePromise: Promise<string> | null = null;
  private onEventCallback: ((event: 'pending_approval' | 'rejected' | 'kicked' | 'session_ended' | 'host_offline' | 'promoted_host' | 'demoted_guest') => void) | null = null;

  // NTP-style clock offset (serverNowMs - localNowMs) & VPN latency tracking
  private clockOffsetMs = 0;
  private bestPingRttMs: number | null = null;
  private smoothedRttMs = 80;
  private reconnectAttempt = 0;
  private lastMemberResyncAt = 0;

  // Authoritative guest playback anchor for zero-request local interpolation
  private guestAnchor: GuestPlaybackAnchor | null = null;
  private anchorRevision = 0;

  // Host state deduplication, buffering stall detection & seek throttling
  private lastSentCanonicalId = '';
  private lastSentIsPlaying = false;
  private lastSentPosSec = 0;
  private lastSentAtMs = 0;
  private lastSentQueueSig = '';
  private lastSeekBroadcastMs = 0;
  private seekThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private hostStallTimer: ReturnType<typeof setTimeout> | null = null;
  private hostReportedStalled = false;
  private pendingSeekPayload: {
    track: Track | null;
    isPlaying: boolean;
    positionSec: number;
    queue: Track[];
  } | null = null;

  // Timers
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private calibrationTimers: Array<ReturnType<typeof setTimeout>> = [];
  private guestDriftTimer: ReturnType<typeof setInterval> | null = null;
  private onlineListenerBound = false;
  private unloadListenerBound = false;

  private listeners = new Set<StateListener>();
  private guestPlaybackHandler: GuestPlaybackHandler | null = null;
  private guestRetryHandler: (() => void) | null = null;
  private guestStreamStatus: GuestStreamStatus = 'idle';
  private guestRetryAttempt = 0;
  private lastHostStateProvider:
    | (() => { track: Track | null; isPlaying: boolean; positionSec: number; queue: Track[] })
    | null = null;

  public getSessionToken(): string {
    return this.sessionToken;
  }

  public isGuestMode(): boolean {
    return this.role === 'guest';
  }

  public isHostMode(): boolean {
    return this.role === 'host';
  }

  public getGuestAnchor(): GuestPlaybackAnchor | null {
    return this.guestAnchor;
  }

  public getNetworkRttMs(): number {
    return this.smoothedRttMs;
  }

  public getGuestLiveTargetPositionSec(): number {
    if (!this.guestAnchor) return 0;
    if (!this.guestAnchor.isPlaying) {
      return Math.max(0, this.guestAnchor.anchorPositionSec);
    }
    const serverNow = Date.now() + this.clockOffsetMs;
    const elapsedSec = Math.max(0, (serverNow - this.guestAnchor.anchorServerMs) / 1000);
    return Math.max(0, this.guestAnchor.anchorPositionSec + elapsedSec);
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
      pendingApproval: this.pendingApproval,
      hostName: this.hostName,
      allowGuestQueue: this.allowGuestQueue,
      members: this.members,
      joinRequests: this.joinRequests,
      guestStreamStatus: this.guestStreamStatus,
      guestRetryAttempt: this.guestRetryAttempt,
    };
  }

  public setGuestStreamStatus(status: GuestStreamStatus, attempt = 0): void {
    if (this.guestStreamStatus === status && this.guestRetryAttempt === attempt) return;
    this.guestStreamStatus = status;
    this.guestRetryAttempt = attempt;
    this.emit();
  }

  public setGuestRetryHandler(handler: () => void): void {
    this.guestRetryHandler = handler;
  }

  public triggerManualGuestRetry(): void {
    if (this.role !== 'guest') return;
    this.guestRetryHandler?.();
  }

  public setEventCallback(
    cb: (event: 'pending_approval' | 'rejected' | 'kicked' | 'session_ended' | 'host_offline' | 'promoted_host' | 'demoted_guest') => void
  ): void {
    this.onEventCallback = cb;
  }

  private async resolveComputerName(): Promise<string> {
    if (this.computerNamePromise) return this.computerNamePromise;
    this.computerNamePromise = (async () => {
      try {
        if (typeof window !== 'undefined' && window.electronAPI?.getComputerName) {
          const h = await window.electronAPI.getComputerName();
          if (h && typeof h === 'string' && h.trim()) {
            this.localComputerName = h.trim().slice(0, 64);
            return this.localComputerName;
          }
        }
      } catch {}
      return this.localComputerName;
    })();
    return this.computerNamePromise;
  }

  public approveJoinRequest(clientId: string): void {
    this.joinRequests = this.joinRequests.filter((r) => r.clientId !== clientId);
    this.emit();
    if (this.role === 'host' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:approve_join', clientId }));
      } catch {}
    }
  }

  public rejectJoinRequest(clientId: string): void {
    this.joinRequests = this.joinRequests.filter((r) => r.clientId !== clientId);
    this.emit();
    if (this.role === 'host' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:reject_join', clientId }));
      } catch {}
    }
  }

  public kickMember(clientId: string): void {
    if (this.role !== 'host' || !clientId) return;
    this.members = this.members.filter((m) => m.clientId !== clientId);
    this.emit();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:kick_member', clientId }));
      } catch {}
    }
  }

  public transferHost(clientId: string): void {
    if (this.role !== 'host' || !clientId) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:transfer_host', clientId }));
      } catch {}
    }
  }

  public endHostSession(): void {
    if (this.role !== 'host') return;
    this.joinRequests = [];
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:end_session' }));
      } catch {}
    }
    this.members = this.members.filter((m) => m.role === 'host');
    this.emit();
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

  public ensureHosting(displayName: string, avatar?: string, badge?: ListenTogetherBadge): void {
    if (this.role === 'guest') return;
    this.localDisplayName = displayName?.trim() || '';
    this.localAvatar = avatar;
    this.localBadge = badge;
    if (
      this.role === 'host' &&
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.role = 'host';
    this.activeRoomToken = this.sessionToken;
    this.hostName = this.localDisplayName || this.localComputerName || 'Host';
    this.connectSocket(this.sessionToken, 'host', this.localDisplayName, avatar, badge);
  }

  public joinRoom(roomToken: string, displayName: string, avatar?: string, badge?: ListenTogetherBadge): void {
    const cleaned = roomToken.trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(cleaned)) return;
    if (cleaned === this.sessionToken && this.role === 'host') return;
    this.disconnectInternal();
    this.role = 'guest';
    this.activeRoomToken = cleaned;
    this.pendingApproval = true;
    this.guestAnchor = null;
    this.bestPingRttMs = null;
    this.guestStreamStatus = 'idle';
    this.guestRetryAttempt = 0;
    this.localDisplayName = displayName?.trim() || '';
    this.localAvatar = avatar;
    this.localBadge = badge;
    this.connectSocket(cleaned, 'guest', this.localDisplayName, avatar, badge);
    this.emit();
  }

  public updateLocalProfile(
    displayName?: string | null,
    avatar?: string | null,
    badge?: ListenTogetherBadge | null
  ): void {
    if (displayName !== undefined) {
      this.localDisplayName = displayName?.trim() || '';
    }
    if (avatar !== undefined) {
      this.localAvatar = avatar || undefined;
    }
    if (badge !== undefined) {
      this.localBadge = badge || undefined;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.role !== 'idle') {
      const effectiveName = this.localDisplayName || this.localComputerName || (this.role === 'host' ? 'Host' : 'Listener');
      try {
        this.ws.send(
          JSON.stringify({
            type: 'room:profile_update',
            name: effectiveName,
            avatar: this.localAvatar ?? null,
            badge: this.localBadge ?? null,
          })
        );
      } catch {}
    }
  }

  public leaveRoom(): void {
    this.disconnectInternal();
    this.role = 'idle';
    this.activeRoomToken = null;
    this.connected = false;
    this.pendingApproval = false;
    if (typeof window !== 'undefined') {
      window.electronAPI?.setActiveListenTogetherSession?.(null);
      window.electronAPI?.flashFrame?.(false);
    }
    this.members = [];
    this.joinRequests = [];
    this.guestAnchor = null;
    this.bestPingRttMs = null;
    this.reconnectAttempt = 0;
    this.guestStreamStatus = 'idle';
    this.guestRetryAttempt = 0;
    audioEngine.setPlaybackRate(1);
    this.emit();
  }

  /**
   * Host buffering/stall resilience for slow internet or VPN:
   * Only pauses guests if host stalls > 1.5s; resumes immediately on recovery.
   */
  public notifyHostBuffering(isBuffering: boolean, positionSec: number): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const hasGuests = this.members.some((m) => m.role === 'guest');

    if (isBuffering) {
      if (!hasGuests || this.hostStallTimer || this.hostReportedStalled) return;
      this.hostStallTimer = setTimeout(() => {
        this.hostStallTimer = null;
        if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const cur = this.lastHostStateProvider?.();
        if (!cur?.track) return;
        const pos = Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : positionSec;
        this.hostReportedStalled = true;
        try {
          this.ws.send(
            JSON.stringify({
              type: 'room:verify',
              canonicalId: getCanonicalId(cur.track),
              isPlaying: false,
              positionSec: Math.max(0, pos || 0),
            })
          );
        } catch {}
      }, 1500);
    } else {
      if (this.hostStallTimer) {
        clearTimeout(this.hostStallTimer);
        this.hostStallTimer = null;
      }
      if (this.hostReportedStalled) {
        this.hostReportedStalled = false;
        const cur = this.lastHostStateProvider?.();
        if (cur?.track && cur.isPlaying && hasGuests) {
          const pos = Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : positionSec;
          try {
            this.ws.send(
              JSON.stringify({
                type: 'room:verify',
                canonicalId: getCanonicalId(cur.track),
                isPlaying: true,
                positionSec: Math.max(0, pos || 0),
              })
            );
            this.lastSentPosSec = Math.max(0, pos || 0);
            this.lastSentAtMs = Date.now();
          } catch {}
        }
      }
    }
  }

  /**
   * Event-driven host playback sync (track change, play/pause, seek, queue change).
   * Automatically deduplicates redundant ticks and coalesces rapid seekbar drags.
   */
  public notifyHostEvent(
    track: Track | null,
    isPlaying: boolean,
    positionSec: number,
    queue: Track[] = [],
    force = false
  ): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const safePos = Number.isFinite(positionSec) ? Math.max(0, positionSec) : 0;
    const canonicalId = getCanonicalId(track);
    const queueSlice = queue.slice(0, 30);
    const queueSig = queueSlice.map((t) => getCanonicalId(t)).join(',');

    const structuralChange =
      force ||
      canonicalId !== this.lastSentCanonicalId ||
      isPlaying !== this.lastSentIsPlaying ||
      queueSig !== this.lastSentQueueSig;

    if (!structuralChange) {
      // Compare against what guests mathematically expect our position to be
      const now = Date.now();
      const predictedPos = this.lastSentIsPlaying
        ? this.lastSentPosSec + Math.max(0, (now - this.lastSentAtMs) / 1000)
        : this.lastSentPosSec;

      if (Math.abs(safePos - predictedPos) < 0.45) {
        return; // Already in sync — don't waste server/network bandwidth
      }

      // It's a seek! Leading + trailing throttle so clicks are instant and drags don't spam.
      const elapsedSinceLastSeek = now - this.lastSeekBroadcastMs;
      if (elapsedSinceLastSeek >= HOST_SEEK_THROTTLE_MS) {
        this.clearSeekThrottle();
        this.lastSeekBroadcastMs = now;
        this.sendPlaybackUpdate(track, isPlaying, safePos, queueSlice, canonicalId, queueSig);
      } else {
        this.pendingSeekPayload = { track, isPlaying, positionSec: safePos, queue: queueSlice };
        if (!this.seekThrottleTimer) {
          this.seekThrottleTimer = setTimeout(() => {
            this.seekThrottleTimer = null;
            const pending = this.pendingSeekPayload;
            this.pendingSeekPayload = null;
            if (pending) {
              this.lastSeekBroadcastMs = Date.now();
              this.sendPlaybackUpdate(
                pending.track,
                pending.isPlaying,
                pending.positionSec,
                pending.queue,
                getCanonicalId(pending.track),
                pending.queue.map((t) => getCanonicalId(t)).join(',')
              );
            }
          }, HOST_SEEK_THROTTLE_MS - elapsedSinceLastSeek);
        }
      }
      return;
    }

    this.clearSeekThrottle();
    this.sendPlaybackUpdate(track, isPlaying, safePos, queueSlice, canonicalId, queueSig);
  }

  public broadcastHostPlayback(
    track: Track | null,
    isPlaying: boolean,
    positionSec: number,
    queue: Track[] = []
  ): void {
    this.notifyHostEvent(track, isPlaying, positionSec, queue, true);
  }

  private clearSeekThrottle(): void {
    if (this.seekThrottleTimer) {
      clearTimeout(this.seekThrottleTimer);
      this.seekThrottleTimer = null;
    }
    this.pendingSeekPayload = null;
  }

  private sendPlaybackUpdate(
    track: Track | null,
    isPlaying: boolean,
    positionSec: number,
    queueSlice: Track[],
    canonicalId: string,
    queueSig: string
  ): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const canonicalTrack = track ? toCanonicalCloudTrack(track) : null;
    const canonicalQueue = queueSlice
      .map((t) => toCanonicalCloudTrack(t))
      .filter((t): t is CanonicalCloudTrack => t !== null);

    try {
      this.ws.send(
        JSON.stringify({
          type: 'room:playback_update',
          currentTrack: canonicalTrack,
          isPlaying,
          positionSec,
          queue: canonicalQueue,
        })
      );
      this.lastSentCanonicalId = canonicalId;
      this.lastSentIsPlaying = isPlaying;
      this.lastSentPosSec = positionSec;
      this.lastSentAtMs = Date.now();
      this.lastSentQueueSig = queueSig;
    } catch {}
  }

  private sendLightweightVerify(): void {
    if (this.role !== 'host' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (!this.lastHostStateProvider) return;

    // Don't send periodic verification if nobody else is listening in the room
    const hasGuests = this.members.some((m) => m.role === 'guest');
    if (!hasGuests) return;

    const cur = this.lastHostStateProvider();
    if (!cur.isPlaying || !cur.track) return;

    const livePos = Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : cur.positionSec;
    const safePos = Math.max(0, livePos || 0);
    const canonicalId = getCanonicalId(cur.track);

    try {
      this.ws.send(
        JSON.stringify({
          type: 'room:verify',
          canonicalId,
          isPlaying: true,
          positionSec: safePos,
        })
      );
      this.lastSentPosSec = safePos;
      this.lastSentAtMs = Date.now();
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
    this.clearSeekThrottle();
    if (this.hostStallTimer) {
      clearTimeout(this.hostStallTimer);
      this.hostStallTimer = null;
    }
    this.hostReportedStalled = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const t of this.calibrationTimers) clearTimeout(t);
    this.calibrationTimers = [];
    if (this.guestDriftTimer) {
      clearInterval(this.guestDriftTimer);
      this.guestDriftTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close(1000, 'Leave');
      } catch {}
      this.ws = null;
    }
  }

  private sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type: 'ping', clientSentMs: Date.now() }));
    } catch {}
  }

  private connectSocket(
    roomToken: string,
    role: 'host' | 'guest',
    name: string,
    avatar?: string,
    badge?: ListenTogetherBadge
  ): void {
    this.disconnectInternal();
    void this.resolveComputerName().then((computerName) => {
      if (this.role !== role || this.activeRoomToken !== roomToken) return;
      const effectiveName = name.trim() || computerName || (role === 'host' ? 'Host' : 'Listener');
      const effectiveComputerName = name.trim() ? name.trim() : computerName;
      if (role === 'host') {
        this.hostName = effectiveName;
      }
      this.openSocketWithComputerName(roomToken, role, effectiveName, effectiveComputerName, avatar, badge);
    });
  }

  private openSocketWithComputerName(
    roomToken: string,
    role: 'host' | 'guest',
    name: string,
    computerName: string,
    avatar?: string,
    badge?: ListenTogetherBadge
  ): void {
    const wsBase = OTOFY_CLOUD_URL.replace(/^http/, 'ws');
    const params = new URLSearchParams({
      role,
      name: name.slice(0, 48),
      computerName: computerName.slice(0, 64),
      device: 'desktop',
      clientId: this.clientId,
    });
    if (avatar && (avatar.startsWith('http://') || avatar.startsWith('https://'))) {
      params.set('avatar', avatar);
    }
    if (badge === 'creator' || badge === 'crimson') {
      params.set('badge', badge);
    }
    const url = `${wsBase}/v1/room/${encodeURIComponent(roomToken)}/ws?${params.toString()}`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.reconnectAttempt = 0;
        if (typeof window !== 'undefined') {
          window.electronAPI?.setActiveListenTogetherSession?.({
            role,
            token: roomToken,
            clientId: this.clientId,
          });
        }
        this.emit();

        // Bind browser online listener once so VPN reconnects trigger instant WS & guest stream recovery
        if (!this.onlineListenerBound && typeof window !== 'undefined') {
          this.onlineListenerBound = true;
          window.addEventListener('online', () => {
            if (this.role !== 'idle' && !this.connected && this.activeRoomToken) {
              if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
              }
              this.reconnectAttempt = 0;
              this.connectSocket(
                this.activeRoomToken,
                this.role,
                this.localDisplayName,
                this.localAvatar,
                this.localBadge
              );
            }
            if (this.role === 'guest' && (this.guestStreamStatus === 'retrying' || this.guestStreamStatus === 'error')) {
              this.guestRetryHandler?.();
            }
          });
        }

        // Bind unload listener once so closing/restarting Otofy cleanly kicks guests or removes guest from lobby
        if (!this.unloadListenerBound && typeof window !== 'undefined') {
          this.unloadListenerBound = true;
          const handleAppUnload = () => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              try {
                if (this.role === 'host') {
                  this.ws.send(JSON.stringify({ type: 'room:end_session', closeRoom: true }));
                }
                this.ws.close(1000, 'App closed');
              } catch {}
            }
          };
          window.addEventListener('beforeunload', handleAppUnload);
          window.addEventListener('pagehide', handleAppUnload);
        }

        // 3-sample NTP clock calibration to filter out VPN jitter spikes
        this.sendPing();
        this.calibrationTimers.push(
          setTimeout(() => this.sendPing(), 800),
          setTimeout(() => this.sendPing(), 2000)
        );

        // If hosting, push current playback state right away
        if (role === 'host' && this.lastHostStateProvider) {
          const cur = this.lastHostStateProvider();
          this.notifyHostEvent(
            cur.track,
            cur.isPlaying,
            Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : cur.positionSec,
            cur.queue,
            true
          );
        }

        // Low-frequency verification heartbeat:
        // - Host: 30s lightweight `room:verify` ONLY when guests are present & playing
        // - Guest: 45s keepalive + clock-drift ping
        this.heartbeatTimer = setInterval(() => {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
          if (this.role === 'host') {
            this.sendLightweightVerify();
          } else if (this.role === 'guest') {
            this.sendPing();
          }
        }, role === 'host' ? HOST_VERIFY_INTERVAL_MS : GUEST_PING_INTERVAL_MS);

        // Purely local guest drift watchdog (zero network traffic)
        if (role === 'guest') {
          this.guestDriftTimer = setInterval(() => {
            if (this.role !== 'guest' || !this.guestAnchor || !this.guestAnchor.isPlaying) return;
            if (!this.guestPlaybackHandler) return;
            this.guestPlaybackHandler({
              anchor: this.guestAnchor,
              livePositionSec: this.getGuestLiveTargetPositionSec(),
              reason: 'drift_check',
            });
          }, GUEST_LOCAL_DRIFT_CHECK_MS);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          this.handleMessage(msg);
        } catch {}
      };

      ws.onclose = (ev) => {
        this.connected = false;
        if (this.ws === ws) this.ws = null;
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        for (const t of this.calibrationTimers) clearTimeout(t);
        this.calibrationTimers = [];
        if (this.guestDriftTimer) {
          clearInterval(this.guestDriftTimer);
          this.guestDriftTimer = null;
        }

        // Terminal close codes from server (rejected, kicked, session ended, host offline) -> do not reconnect
        if (ev.code === 4003 || ev.code === 4005 || ev.code === 4000 || ev.code === 4004) {
          this.leaveRoom();
          return;
        }

        this.emit();

        if (this.role !== 'idle' && this.activeRoomToken === roomToken) {
          const delays = [1500, 3000, 5000, 8000];
          const delayMs = delays[Math.min(this.reconnectAttempt, delays.length - 1)];
          this.reconnectAttempt++;
          this.reconnectTimer = setTimeout(() => {
            if (this.role !== 'idle' && this.activeRoomToken === roomToken) {
              this.connectSocket(
                roomToken,
                role,
                this.localDisplayName || name,
                this.localAvatar ?? avatar,
                this.localBadge ?? badge
              );
            }
          }, delayMs);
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
      const sampleOffset = estimatedServerNow - now;

      this.smoothedRttMs = this.smoothedRttMs * 0.7 + rtt * 0.3;

      if (this.bestPingRttMs === null || rtt <= this.bestPingRttMs) {
        this.bestPingRttMs = rtt;
        this.clockOffsetMs = sampleOffset;
      } else if (rtt <= Math.max(this.bestPingRttMs * 1.8, this.bestPingRttMs + 120)) {
        // Gentle smoothing for normal-RTT follow-up pings; reject VPN spike outliers
        this.clockOffsetMs = this.clockOffsetMs * 0.75 + sampleOffset * 0.25;
      }
      return;
    }

    if (msg.type === 'room:members') {
      const prevGuestCount = this.members.filter((m) => m.role === 'guest').length;
      this.members = Array.isArray(msg.members) ? msg.members : [];
      if (typeof msg.hostName === 'string') this.hostName = msg.hostName;
      this.emit();

      // When a new guest joins, push one fresh exact anchor so they lock on immediately
      const nextGuestCount = this.members.filter((m) => m.role === 'guest').length;
      if (this.role === 'host' && nextGuestCount > prevGuestCount && this.lastHostStateProvider) {
        const cur = this.lastHostStateProvider();
        this.notifyHostEvent(
          cur.track,
          cur.isPlaying,
          Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : cur.positionSec,
          cur.queue,
          true
        );
      }
      return;
    }

    if (msg.type === 'room:settings') {
      if (typeof msg.allowGuestQueue === 'boolean') {
        this.allowGuestQueue = msg.allowGuestQueue;
        this.emit();
      }
      return;
    }

    if (msg.type === 'room:pending_approval') {
      if (this.role === 'guest') {
        this.pendingApproval = true;
        if (typeof msg.hostName === 'string') this.hostName = msg.hostName;
        this.emit();
        this.onEventCallback?.('pending_approval');
      }
      return;
    }

    if (msg.type === 'room:join_request') {
      if (this.role === 'host' && typeof msg.clientId === 'string') {
        const exists = this.joinRequests.some((r) => r.clientId === msg.clientId);
        if (!exists) {
          this.joinRequests = [
            ...this.joinRequests,
            {
              clientId: msg.clientId,
              name: typeof msg.name === 'string' ? msg.name : 'Listener',
              computerName: typeof msg.computerName === 'string' ? msg.computerName : (typeof msg.name === 'string' ? msg.name : 'Desktop'),
              avatar: typeof msg.avatar === 'string' ? msg.avatar : undefined,
              badge:
                msg.badge === 'creator' || msg.badge === 'crimson' ? msg.badge : undefined,
              device: msg.device === 'mobile' ? 'mobile' : 'desktop',
              receivedAtMs: Date.now(),
            },
          ];
          playJoinRequestSound();
          if (typeof window !== 'undefined') {
            window.electronAPI?.flashFrame?.(true);
          }
          this.emit();
        }
      }
      return;
    }

    if (msg.type === 'room:join_request_cancelled') {
      if (this.role === 'host' && typeof msg.clientId === 'string') {
        this.joinRequests = this.joinRequests.filter((r) => r.clientId !== msg.clientId);
        this.emit();
      }
      return;
    }

    if (msg.type === 'room:join_rejected') {
      if (this.role === 'guest') {
        this.onEventCallback?.('rejected');
        this.leaveRoom();
      }
      return;
    }

    if (msg.type === 'room:kicked') {
      if (this.role === 'guest') {
        this.onEventCallback?.('kicked');
        this.leaveRoom();
      }
      return;
    }

    if (msg.type === 'room:role_changed') {
      const nextRole: 'host' | 'guest' = msg.role === 'host' ? 'host' : 'guest';
      this.role = nextRole;
      this.pendingApproval = false;
      if (typeof msg.hostName === 'string' && msg.hostName.trim()) {
        this.hostName = msg.hostName;
      }
      if (nextRole === 'host') {
        this.guestAnchor = null;
        this.emit();
        this.onEventCallback?.('promoted_host');
        // Push current playback state immediately as the new host
        if (this.lastHostStateProvider) {
          const st = this.lastHostStateProvider();
          this.notifyHostEvent(st.track, st.isPlaying, st.positionSec, st.queue);
        }
      } else {
        this.joinRequests = [];
        this.emit();
        this.onEventCallback?.('demoted_guest');
        try {
          this.ws?.send(JSON.stringify({ type: 'room:resync' }));
        } catch {}
      }
      return;
    }

    if (msg.type === 'room:host_transferred') {
      if (typeof msg.newHostName === 'string' && msg.newHostName.trim()) {
        this.hostName = msg.newHostName;
      }
      this.emit();
      return;
    }

    if (msg.type === 'room:closed') {
      if (this.role === 'guest') {
        this.onEventCallback?.(msg.reason === 'host_offline' ? 'host_offline' : 'session_ended');
        this.leaveRoom();
      }
      return;
    }

    if (msg.type === 'room:verify') {
      if (this.role !== 'guest') return;
      const incomingCanonical = typeof msg.canonicalId === 'string' ? msg.canonicalId : '';

      // Self-heal member list if we are actively receiving host sync while no host is visible in members
      const hasVisibleHost = this.members.some((m) => m.role === 'host');
      if (!hasVisibleHost && Date.now() - this.lastMemberResyncAt > 4000) {
        this.lastMemberResyncAt = Date.now();
        try {
          this.ws?.send(JSON.stringify({ type: 'room:resync' }));
        } catch {}
      }

      // If we missed a track switch or don't have an anchor yet, ask server for full snapshot
      if (!this.guestAnchor || (incomingCanonical && incomingCanonical !== this.guestAnchor.canonicalId)) {
        try {
          this.ws?.send(JSON.stringify({ type: 'room:resync' }));
        } catch {}
        return;
      }

      const isPlaying = Boolean(msg.isPlaying);
      const basePos = typeof msg.positionSec === 'number' ? Math.max(0, msg.positionSec) : 0;
      const updatedAt = typeof msg.updatedAtServerMs === 'number' ? msg.updatedAtServerMs : Date.now() + this.clockOffsetMs;

      this.guestAnchor = {
        ...this.guestAnchor,
        isPlaying,
        anchorPositionSec: basePos,
        anchorServerMs: updatedAt,
        revision: ++this.anchorRevision,
      };

      if (this.guestPlaybackHandler) {
        this.guestPlaybackHandler({
          anchor: this.guestAnchor,
          livePositionSec: this.getGuestLiveTargetPositionSec(),
          reason: 'verify',
        });
      }
      return;
    }

    if (msg.type === 'room:snapshot' || msg.type === 'room:playback_update') {
      if (this.role === 'guest') {
        this.pendingApproval = false;
      }
      if (Array.isArray(msg.members)) this.members = msg.members;
      if (typeof msg.hostName === 'string') this.hostName = msg.hostName;
      if (typeof msg.allowGuestQueue === 'boolean') this.allowGuestQueue = msg.allowGuestQueue;
      this.emit();

      if (this.role === 'guest') {
        const isPlaying = Boolean(msg.isPlaying);
        const basePos = typeof msg.positionSec === 'number' ? Math.max(0, msg.positionSec) : 0;
        const updatedAt = typeof msg.updatedAtServerMs === 'number' ? msg.updatedAtServerMs : Date.now() + this.clockOffsetMs;

        const track = msg.currentTrack ? canonicalToLocalTrack(msg.currentTrack, 0) : null;
        const queue = Array.isArray(msg.queue)
          ? msg.queue.map((q: CanonicalCloudTrack, idx: number) => canonicalToLocalTrack(q, idx))
          : this.guestAnchor?.queue || [];

        this.guestAnchor = {
          track,
          canonicalId: getCanonicalId(track),
          isPlaying,
          anchorPositionSec: basePos,
          anchorServerMs: updatedAt,
          queue,
          revision: ++this.anchorRevision,
        };

        if (this.guestPlaybackHandler) {
          this.guestPlaybackHandler({
            anchor: this.guestAnchor,
            livePositionSec: this.getGuestLiveTargetPositionSec(),
            reason: 'update',
          });
        }
      }
    }
  }
}

export const listenTogetherService = new ListenTogetherService();
