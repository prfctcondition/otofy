import db from '../db/database';
import repo, { formatDurationSec, setApplyingRemoteCloudSync } from '../db/repository';
import type { Track, Playlist } from '../types';

export const OTOFY_CLOUD_URL = 'https://otofy-cloud.otofy.workers.dev';
export const OTOFY_JOIN_BASE_URL = 'https://prfctcondition.github.io/otofy/join.html';

const DEVICE_ID_KEY = 'otofy_cloud_device_id';
const SYNC_REV_KEY = 'otofy_cloud_sync_rev';

export interface CloudUserProfile {
  id: string;
  email?: string;
  username: string;
  avatarUrl?: string | null;
}

export interface CloudAuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  user: CloudUserProfile;
}

export interface CanonicalCloudTrack {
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

export type CloudSyncOp =
  | {
      type: 'upsert_playlist';
      clientId: string;
      title: string;
      description?: string;
      artworkUrl?: string;
      gradientFrom?: string;
      gradientTo?: string;
      isPinned?: boolean;
      position?: number;
    }
  | { type: 'delete_playlist'; clientId: string }
  | {
      type: 'add_track';
      playlistClientId: string;
      track: CanonicalCloudTrack;
      position?: number;
      addedAt?: number;
    }
  | { type: 'remove_track'; playlistClientId: string; source: 'YT' | 'SC'; sourceId: string }
  | {
      type: 'reorder_tracks';
      playlistClientId: string;
      items: Array<{ source: 'YT' | 'SC'; sourceId: string; position: number }>;
    }
  | { type: 'upsert_entity'; entityType: 1 | 2; entityKey: string; payload: Record<string, any> }
  | { type: 'delete_entity'; entityType: 1 | 2; entityKey: string };

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const next = `desktop-${crypto.randomUUID().slice(0, 12)}`;
    localStorage.setItem(DEVICE_ID_KEY, next);
    return next;
  } catch {
    return `desktop-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getStoredSyncRev(): number {
  try {
    const raw = localStorage.getItem(SYNC_REV_KEY);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function setStoredSyncRev(rev: number): void {
  try {
    localStorage.setItem(SYNC_REV_KEY, String(Math.max(0, Math.floor(rev))));
  } catch {}
}

export function toCanonicalCloudTrack(track: Track): CanonicalCloudTrack | null {
  if (!track) return null;
  const src: 'YT' | 'SC' | null =
    track.source === 'SC' ? 'SC' : track.source === 'YT' ? 'YT' : null;
  if (!src) return null; // Local files are not synced to cloud catalog

  let sourceId = (track.sourceId || track.id || '').trim();
  if (src === 'YT') {
    const m = sourceId.match(/([a-zA-Z0-9_-]{11})$/);
    if (m) sourceId = m[1];
  } else {
    sourceId = sourceId.replace(/^(dm-|artist-|album-|subgenre-)?sc-/i, '');
  }
  if (!sourceId) return null;

  return {
    source: src,
    sourceId,
    title: track.title || 'Untitled',
    artist: track.artist || 'Unknown Artist',
    artists: Array.isArray(track.artists) ? track.artists : undefined,
    album: track.album || '',
    durationSec: typeof track.durationSec === 'number' && track.durationSec > 0 ? Math.round(track.durationSec) : 0,
    artworkUrl:
      track.artworkUrl && (track.artworkUrl.startsWith('http://') || track.artworkUrl.startsWith('https://'))
        ? track.artworkUrl
        : undefined,
    artistBrowseId: track.artistBrowseId,
    albumBrowseId: track.albumBrowseId,
    externalUrl: track.externalUrl,
  };
}

export async function cloudRegister(email: string, password: string, username?: string): Promise<CloudAuthSession> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, username }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.msg || data?.error_description || data?.error || 'Registration failed');
  }
  if (!data.access_token) {
    throw new Error('Check your email to confirm your account, then sign in.');
  }
  const user = await cloudFetchMe(data.access_token);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAtMs: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    user,
  };
}

export async function cloudLogin(email: string, password: string): Promise<CloudAuthSession> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data?.error_description || data?.msg || data?.error || 'Invalid email or password');
  }
  const user = await cloudFetchMe(data.access_token);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAtMs: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    user,
  };
}

export async function cloudRefreshToken(refreshToken: string): Promise<CloudAuthSession> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data?.error_description || data?.error || 'Session expired');
  }
  const user = await cloudFetchMe(data.access_token);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresAtMs: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    user,
  };
}

export async function cloudFetchMe(accessToken: string): Promise<CloudUserProfile> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json();
  if (!res.ok || !data?.id) {
    throw new Error(data?.error || 'Failed to fetch user profile');
  }
  return {
    id: data.id,
    email: data.email,
    username: data.username || data.email?.split('@')[0] || 'User',
    avatarUrl: data.avatarUrl || null,
  };
}

export async function enqueueSyncOp(op: CloudSyncOp): Promise<void> {
  try {
    await db.syncOutbox.add({ op, createdAt: Date.now() });
  } catch (err) {
    console.warn('[OtofyCloud] Failed to enqueue sync op:', err);
  }
}

export async function flushSyncOutbox(accessToken: string): Promise<number | null> {
  const items = await db.syncOutbox.orderBy('id').limit(200).toArray();
  if (items.length === 0) return null;

  const ops = items.map((i) => i.op);
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/sync/push`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'X-Device-Id': getOrCreateDeviceId(),
    },
    body: JSON.stringify({ ops, deviceId: getOrCreateDeviceId() }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || err?.message || `Sync push failed (${res.status})`);
  }

  const data = await res.json();
  const idsToDelete = items.map((i) => i.id).filter((id): id is number => typeof id === 'number');
  if (idsToDelete.length > 0) {
    await db.syncOutbox.bulkDelete(idsToDelete);
  }

  const newRev = typeof data?.rev === 'number' ? data.rev : 0;
  if (newRev > getStoredSyncRev()) {
    setStoredSyncRev(newRev);
  }
  return newRev;
}

export async function pushInitialLibrarySnapshot(accessToken: string): Promise<number> {
  const playlists = await repo.getPlaylists();
  const ops: CloudSyncOp[] = [];

  for (let i = 0; i < playlists.length; i++) {
    const pl = playlists[i];
    if (pl.id === 'pl-downloads' || pl.id === 'pl-cached' || pl.id === 'pl-history' || pl.isDailyMix) {
      continue;
    }
    ops.push({
      type: 'upsert_playlist',
      clientId: pl.id,
      title: pl.title,
      description: pl.description,
      artworkUrl:
        pl.artworkUrl && (pl.artworkUrl.startsWith('http://') || pl.artworkUrl.startsWith('https://'))
          ? pl.artworkUrl
          : undefined,
      gradientFrom: pl.gradientFrom,
      gradientTo: pl.gradientTo,
      isPinned: Boolean(pl.isPinned),
      position: i,
    });

    const tracks = await repo.getPlaylistTracks(pl.id);
    for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
      const canonical = toCanonicalCloudTrack(tracks[tIdx]);
      if (!canonical) continue;
      const addedAtMs = tracks[tIdx].dateAdded ? Date.parse(tracks[tIdx].dateAdded) : Date.now();
      ops.push({
        type: 'add_track',
        playlistClientId: pl.id,
        track: canonical,
        position: tIdx,
        addedAt: Number.isFinite(addedAtMs) ? Math.floor(addedAtMs / 1000) : Math.floor(Date.now() / 1000),
      });
    }
  }

  // Push in chunks of 150 ops so each RPC stays fast and well within payload limits
  let latestRev = getStoredSyncRev();
  const CHUNK_SIZE = 150;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const res = await fetch(`${OTOFY_CLOUD_URL}/v1/sync/push`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'X-Device-Id': getOrCreateDeviceId(),
      },
      body: JSON.stringify({ ops: chunk, deviceId: getOrCreateDeviceId() }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || err?.message || `Snapshot push failed (${res.status})`);
    }
    const data = await res.json();
    if (typeof data?.rev === 'number' && data.rev > latestRev) {
      latestRev = data.rev;
    }
  }

  setStoredSyncRev(latestRev);
  return latestRev;
}

export async function pullAndApplySyncDelta(accessToken: string): Promise<{ changed: boolean; currentRev: number }> {
  const sinceRev = getStoredSyncRev();
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/sync/pull?since_rev=${sinceRev}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || err?.message || `Sync pull failed (${res.status})`);
  }

  const delta = await res.json();
  const currentRev = typeof delta?.currentRev === 'number' ? delta.currentRev : sinceRev;
  const playlists: any[] = Array.isArray(delta?.playlists) ? delta.playlists : [];
  const playlistTracks: any[] = Array.isArray(delta?.playlistTracks) ? delta.playlistTracks : [];
  const tracks: any[] = Array.isArray(delta?.tracks) ? delta.tracks : [];

  if (playlists.length === 0 && playlistTracks.length === 0 && tracks.length === 0) {
    setStoredSyncRev(currentRev);
    return { changed: false, currentRev };
  }

  // Map global track id -> Track
  const trackByGlobalId = new Map<number, Track>();
  for (const gt of tracks) {
    const src: 'YT' | 'SC' = gt.source === 'SC' ? 'SC' : 'YT';
    const localId = src === 'SC' ? `sc-${gt.sourceId}` : gt.sourceId;
    const durSec = typeof gt.durationSec === 'number' ? gt.durationSec : 0;
    const t: Track = {
      id: localId,
      number: 1,
      title: gt.title || 'Untitled',
      artist: gt.artist || 'Unknown Artist',
      artists: Array.isArray(gt.artists) ? gt.artists : undefined,
      album: gt.album || '',
      duration: formatDurationSec(durSec),
      durationSec: durSec,
      dateAdded: new Date().toISOString(),
      source: src,
      sourceLabel: src === 'SC' ? 'SoundCloud' : 'YouTube Music',
      iconName: 'music',
      gradientFrom: '#142347',
      gradientTo: '#020617',
      isLiked: false,
      artworkUrl: gt.artworkUrl || undefined,
      thumbnail: gt.artworkUrl || undefined,
      sourceId: gt.sourceId,
      artistBrowseId: gt.artistBrowseId || undefined,
      albumBrowseId: gt.albumBrowseId || undefined,
      externalUrl: gt.externalUrl || undefined,
    };
    trackByGlobalId.set(gt.id, t);
  }

  setApplyingRemoteCloudSync(true);
  try {
    if (trackByGlobalId.size > 0) {
      await repo.putTracks(Array.from(trackByGlobalId.values()));
    }

    // Apply playlist metadata updates / deletions
    for (const pl of playlists) {
      if (!pl.clientId) continue;
      if (pl.deletedAt) {
        if (pl.clientId !== 'pl-liked' && pl.clientId !== 'pl-downloads') {
          await repo.deletePlaylist(pl.clientId);
        }
        continue;
      }
      const existing = await repo.getPlaylist(pl.clientId);
      const merged: Partial<Playlist> & { id: string; title: string } = {
        id: pl.clientId,
        title: pl.title || existing?.title || 'Playlist',
        description: pl.description ?? existing?.description,
        artworkUrl: pl.artworkUrl ?? existing?.artworkUrl,
        gradientFrom: pl.gradientFrom ?? existing?.gradientFrom ?? '#6366F1',
        gradientTo: pl.gradientTo ?? existing?.gradientTo ?? '#9333EA',
        isPinned: typeof pl.isPinned === 'boolean' ? pl.isPinned : existing?.isPinned ?? false,
      };
      await repo.createPlaylist(merged);
    }

    // Apply playlist track additions / removals
    for (const pt of playlistTracks) {
      const t = trackByGlobalId.get(pt.trackId);
      if (!t || !pt.playlistClientId) continue;
      if (pt.deletedAt) {
        await repo.removeTrackFromPlaylist(pt.playlistClientId, t.id);
      } else {
        await repo.addTrackToPlaylist(pt.playlistClientId, t.id);
      }
    }
  } finally {
    setApplyingRemoteCloudSync(false);
  }

  setStoredSyncRev(currentRev);
  return { changed: true, currentRev };
}

class UserSyncSocketClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private accessToken: string | null = null;
  private onRevisionCallback: ((rev: number) => void) | null = null;

  connect(accessToken: string, onRevision: (rev: number) => void): void {
    this.accessToken = accessToken;
    this.onRevisionCallback = onRevision;
    this.openSocket();
  }

  disconnect(): void {
    this.accessToken = null;
    this.onRevisionCallback = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Logout');
      } catch {}
      this.ws = null;
    }
  }

  private openSocket(): void {
    if (!this.accessToken) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const wsBase = OTOFY_CLOUD_URL.replace(/^http/, 'ws');
    const url = `${wsBase}/v1/sync/ws?token=${encodeURIComponent(this.accessToken)}&deviceId=${encodeURIComponent(getOrCreateDeviceId())}&device=desktop`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg?.type === 'sync:updated' && typeof msg.rev === 'number') {
            this.onRevisionCallback?.(msg.rev);
          }
        } catch {}
      };

      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        if (this.accessToken) {
          this.reconnectTimer = setTimeout(() => this.openSocket(), 5000);
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
    } catch {}
  }
}

export const userSyncSocket = new UserSyncSocketClient();
