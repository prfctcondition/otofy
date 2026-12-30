import db from '../db/database';
import repo, { formatDurationSec, setApplyingRemoteCloudSync } from '../db/repository';
import type { Track, Playlist } from '../types';

export const OTOFY_CLOUD_URL = 'https://otofy-cloud.otofy.workers.dev';
export const OTOFY_JOIN_BASE_URL = 'https://prfctcondition.github.io/otofy/join.html';

const DEVICE_ID_KEY = 'otofy_cloud_device_id';
const SYNC_REV_KEY = 'otofy_cloud_sync_rev';
const LAST_USER_ID_KEY = 'otofy_cloud_last_user_id';

export interface CloudUserProfile {
  id: string;
  email?: string;
  username: string;
  avatarUrl?: string | null;
  badge?: 'creator' | 'crimson' | null;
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

export function getLastSyncedUserId(): string | null {
  try {
    return localStorage.getItem(LAST_USER_ID_KEY) || null;
  } catch {
    return null;
  }
}

export function setLastSyncedUserId(userId: string | null): void {
  try {
    if (!userId) {
      localStorage.removeItem(LAST_USER_ID_KEY);
    } else {
      localStorage.setItem(LAST_USER_ID_KEY, userId);
    }
  } catch {}
}

export function getStoredSyncRev(userId?: string | null): number {
  try {
    const key = userId ? `${SYNC_REV_KEY}_${userId}` : SYNC_REV_KEY;
    const raw = localStorage.getItem(key);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function setStoredSyncRev(rev: number, userId?: string | null): void {
  try {
    const key = userId ? `${SYNC_REV_KEY}_${userId}` : SYNC_REV_KEY;
    localStorage.setItem(key, String(Math.max(0, Math.floor(rev))));
  } catch {}
}

export async function clearSyncOutbox(): Promise<void> {
  try {
    await db.syncOutbox.clear();
  } catch {}
}

/**
 * Clears cloud-synced playlists & liked songs when switching from one account
 * to a DIFFERENT account on the same machine, preventing any cross-account bleed.
 * Preserves local downloaded files (pl-downloads).
 */
export async function resetLocalLibraryForAccountSwitch(): Promise<void> {
  setApplyingRemoteCloudSync(true);
  try {
    await db.syncOutbox.clear();
    const allPlaylists = await db.playlists.toArray();
    const keepIds = new Set(['pl-liked', 'pl-downloads', 'pl-cached', 'pl-history']);

    for (const pl of allPlaylists) {
      if (pl.isDailyMix || keepIds.has(pl.id)) continue;
      await db.playlistTracks.where('playlistId').equals(pl.id).delete();
      await db.playlists.delete(pl.id);
    }

    // Clear Liked Songs membership so the new account loads its own cleanly
    await db.playlistTracks.where('playlistId').equals('pl-liked').delete();
    const likedPl = await db.playlists.get('pl-liked');
    if (likedPl) {
      await db.playlists.update('pl-liked', {
        songCount: 0,
        duration: '0 min',
        removedTrackIds: [],
        updatedAt: Date.now(),
      });
    }

    // Unmark liked flag on cached tracks
    await db.tracks.toCollection().modify({ isLiked: false });
  } finally {
    setApplyingRemoteCloudSync(false);
  }
}

export function toCanonicalCloudTrack(track: Track): CanonicalCloudTrack | null {
  if (!track) return null;
  const src: 'YT' | 'SC' | null =
    track.source === 'SC' ? 'SC' : track.source === 'YT' ? 'YT' : null;
  if (!src) return null; // Local files are not synced to cloud catalog

  // Unmatched lazy Spotify tracks (`sp-...` without resolved YT/SC sourceId) wait for background match
  if (!track.sourceId && track.id?.startsWith('sp-')) return null;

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

export type CloudRegisterResult =
  | { status: 'signed_in'; session: CloudAuthSession }
  | { status: 'confirm_email'; email: string };

export async function cloudRegister(email: string, password: string, username?: string): Promise<CloudRegisterResult> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, username }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.msg || data?.error_description || data?.error || `Registration failed (${res.status})`);
  }
  // Supabase returns user with identities=[] when email already exists and confirm-email is enabled
  if (Array.isArray(data?.identities) && data.identities.length === 0) {
    throw new Error('User already registered');
  }
  if (!data.access_token) {
    return { status: 'confirm_email', email };
  }
  const user = await cloudFetchMe(data.access_token);
  return {
    status: 'signed_in',
    session: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      expiresAtMs: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      user,
    },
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
    badge: data.badge === 'creator' || data.badge === 'crimson' ? data.badge : null,
  };
}

export async function cloudUpdateUsername(
  accessToken: string,
  username: string
): Promise<{ username: string }> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/profile/username`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.username) {
    throw new Error(data?.error || 'Failed to update display name');
  }
  return { username: String(data.username) };
}

export async function cloudUploadAvatar(
  accessToken: string,
  webpBlob: Blob
): Promise<{ avatarUrl: string; bytes: number }> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/profile/avatar`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'image/webp',
    },
    body: webpBlob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.avatarUrl) {
    throw new Error(data?.error || 'Failed to upload avatar');
  }
  return {
    avatarUrl: data.avatarUrl,
    bytes: Number(data.bytes) || webpBlob.size,
  };
}

export async function cloudDeleteAvatar(accessToken: string): Promise<void> {
  const res = await fetch(`${OTOFY_CLOUD_URL}/v1/profile/avatar`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || 'Failed to remove avatar');
  }
}

export async function enqueueSyncOp(op: CloudSyncOp): Promise<void> {
  try {
    await db.syncOutbox.add({ op, createdAt: Date.now() });
  } catch (err) {
    console.warn('[OtofyCloud] Failed to enqueue sync op:', err);
  }
}

export async function flushSyncOutbox(accessToken: string, userId?: string | null): Promise<number | null> {
  let latestRev: number | null = null;
  const MAX_BATCHES = 100; // Up to 20,000 queued ops drained cleanly per sync

  for (let batchIdx = 0; batchIdx < MAX_BATCHES; batchIdx++) {
    const items = await db.syncOutbox.orderBy('id').limit(200).toArray();
    if (items.length === 0) break;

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
    if (newRev > getStoredSyncRev(userId)) {
      setStoredSyncRev(newRev, userId);
    }
    latestRev = newRev;
    if (items.length < 200) break;
  }

  return latestRev;
}

export async function pushInitialLibrarySnapshot(accessToken: string, userId?: string | null): Promise<number> {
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
    const ptRows = await db.playlistTracks.where('playlistId').equals(pl.id).toArray();
    const addedAtByTrackId = new Map<string, number>();
    for (const pt of ptRows) {
      if (typeof pt.addedAt === 'number' && pt.addedAt > 0) {
        addedAtByTrackId.set(pt.trackId, pt.addedAt);
      }
    }
    for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
      const canonical = toCanonicalCloudTrack(tracks[tIdx]);
      if (!canonical) continue;
      const rawPtMs = addedAtByTrackId.get(tracks[tIdx].id);
      const parsedMs = tracks[tIdx].dateAdded ? Date.parse(tracks[tIdx].dateAdded) : NaN;
      const addedAtMs =
        typeof rawPtMs === 'number' && rawPtMs > 0
          ? rawPtMs
          : Number.isFinite(parsedMs) && parsedMs > 0
            ? parsedMs
            : Date.now();
      ops.push({
        type: 'add_track',
        playlistClientId: pl.id,
        track: canonical,
        position: tIdx,
        addedAt: Math.floor(addedAtMs / 1000),
      });
    }
  }

  // Push in chunks of 150 ops so each RPC stays fast and well within payload limits
  let latestRev = getStoredSyncRev(userId);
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

  setStoredSyncRev(latestRev, userId);
  return latestRev;
}

export async function pullAndApplySyncDelta(
  accessToken: string,
  userId?: string | null
): Promise<{ changed: boolean; currentRev: number }> {
  let sinceRev = getStoredSyncRev(userId);

  // Self-healing guard: if local library is completely empty (e.g. after account switch or DB wipe)
  // but stored rev > 0, force a full pull from rev 0 so cloud library is always restored.
  if (sinceRev > 0) {
    try {
      const likedCount = await db.playlistTracks.where('playlistId').equals('pl-liked').count();
      const allPls = await db.playlists.toArray();
      const userPlCount = allPls.filter(
        (p) => !p.isDailyMix && !['pl-liked', 'pl-downloads', 'pl-cached', 'pl-history'].includes(p.id)
      ).length;
      if (likedCount === 0 && userPlCount === 0) {
        sinceRev = 0;
        setStoredSyncRev(0, userId);
      }
    } catch {}
  }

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
    setStoredSyncRev(currentRev, userId);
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

    // Anti-wipe guard: refuse accidental mass playlist deletion (>=75% of local playlists in a single delta when >=4 exist)
    const localUserPlaylists = (await repo.getPlaylists()).filter(
      (p) => !p.isDailyMix && !['pl-liked', 'pl-downloads', 'pl-cached', 'pl-history'].includes(p.id)
    );
    const localUserIds = new Set(localUserPlaylists.map((p) => p.id));
    const incomingDeletes = playlists.filter((pl) => pl.deletedAt && pl.clientId && localUserIds.has(pl.clientId));
    const blockMassDelete =
      localUserPlaylists.length >= 4 &&
      incomingDeletes.length >= Math.ceil(localUserPlaylists.length * 0.75);
    if (blockMassDelete) {
      console.warn(
        `[OtofyCloud] Anti-wipe guard blocked mass deletion of ${incomingDeletes.length}/${localUserPlaylists.length} local playlists.`
      );
    }

    // Apply playlist metadata updates / deletions
    for (const pl of playlists) {
      if (!pl.clientId) continue;
      if (pl.deletedAt) {
        if (
          !blockMassDelete &&
          pl.clientId !== 'pl-liked' &&
          pl.clientId !== 'pl-downloads' &&
          pl.clientId !== 'pl-cached' &&
          pl.clientId !== 'pl-history'
        ) {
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

    // Apply playlist track additions (batched per playlist, sorted by position, preserving original addedAt) & removals
    const additionsByPlaylist = new Map<string, Array<{ trackId: string; position: number; addedAtMs?: number }>>();
    const removals: Array<{ playlistClientId: string; trackId: string }> = [];

    for (const pt of playlistTracks) {
      const t = trackByGlobalId.get(pt.trackId);
      if (!t || !pt.playlistClientId) continue;
      if (pt.deletedAt) {
        removals.push({ playlistClientId: pt.playlistClientId, trackId: t.id });
      } else {
        const list = additionsByPlaylist.get(pt.playlistClientId) || [];
        const addedAtSec = typeof pt.addedAt === 'number' && pt.addedAt > 0 ? pt.addedAt : 0;
        list.push({
          trackId: t.id,
          position: typeof pt.position === 'number' ? pt.position : list.length,
          addedAtMs: addedAtSec > 0 ? addedAtSec * 1000 : undefined,
        });
        additionsByPlaylist.set(pt.playlistClientId, list);
      }
    }

    for (const [plId, items] of additionsByPlaylist.entries()) {
      items.sort((a, b) => a.position - b.position);
      const addedAtMap: Record<string, number> = {};
      for (const it of items) {
        if (it.addedAtMs && it.addedAtMs > 0) {
          addedAtMap[it.trackId] = it.addedAtMs;
        }
      }
      await repo.addTracksToPlaylist(
        plId,
        items.map((it) => it.trackId),
        addedAtMap
      );
    }

    for (const rem of removals) {
      await repo.removeTrackFromPlaylist(rem.playlistClientId, rem.trackId);
    }
  } finally {
    setApplyingRemoteCloudSync(false);
  }

  setStoredSyncRev(currentRev, userId);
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
