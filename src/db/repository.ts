import db from './database';
import type { DbTrack, DbPlaylist, DbPlaylistTrack } from './database';
import type { Track, Playlist } from '../types';

import {
  splitArtists,
  normalizeLocalizedArtistName,
  extractCanonicalTrackId,
  getNormalizedTrackKey,
  createTrackDedupeIndex,
  type MinimalTrackInfo,
} from '../utils/trackUtils';

function dbTrackToTrack(dt: DbTrack): Track {
  let cleanedArtists = dt.artists;
  let cleanedArtistStr = dt.artist;
  if (!Array.isArray(cleanedArtists) || cleanedArtists.length === 0) {
    cleanedArtists = splitArtists(dt.artist);
    cleanedArtistStr = cleanedArtists.length > 0 ? cleanedArtists.join(', ') : (dt.artist || 'Unknown Artist');
  } else if (!cleanedArtistStr) {
    cleanedArtistStr = cleanedArtists.join(', ') || 'Unknown Artist';
  }
  return {
    id: dt.id,
    number: dt.number,
    title: dt.title || 'Untitled',
    artist: cleanedArtistStr,
    artists: cleanedArtists.length > 0 ? cleanedArtists : dt.artists,
    album: dt.album,
    duration: dt.duration,
    durationSec: dt.durationSec,
    dateAdded: dt.dateAdded,
    source: dt.source as Track['source'],
    sourceLabel: dt.sourceLabel,
    iconName: dt.iconName as Track['iconName'],
    gradientFrom: dt.gradientFrom,
    gradientTo: dt.gradientTo,
    isLiked: dt.isLiked,
    streamUrl: dt.streamUrl,
    artworkUrl: dt.artworkUrl || dt.thumbnail,
    thumbnail: dt.thumbnail || dt.artworkUrl,
    sourceId: dt.sourceId,
    artistBrowseId: dt.artistBrowseId,
    artistBrowseIds: dt.artistBrowseIds,
    albumBrowseId: dt.albumBrowseId,
    externalUrl: dt.externalUrl,
    views: dt.views,
    playbackCount: dt.playbackCount,
  };
}

function dbPlaylistToPlaylist(dp: DbPlaylist): Playlist {
  const isCloud = dp.id.startsWith('pl-yt-') || dp.id.startsWith('pl-sc-');
  return {
    id: dp.id,
    title: dp.title,
    type: dp.type as Playlist['type'],
    creator: dp.creator || 'You',
    songCount: dp.songCount,
    duration: dp.duration,
    isPinned: dp.isPinned,
    iconName: dp.iconName as Playlist['iconName'],
    gradientFrom: dp.gradientFrom,
    gradientTo: dp.gradientTo,
    isDailyMix: dp.isDailyMix,
    shareCode: dp.shareCode,
    artworkUrl: dp.artworkUrl,
    description: dp.description,
    createdAt: dp.createdAt,
    lastOpenedAt: dp.lastOpenedAt,
    lastPlayedAt: dp.lastPlayedAt,
    isSynced: dp.isSynced ?? isCloud,
    syncSource: dp.syncSource || (dp.id.startsWith('pl-yt-') ? 'youtube' : dp.id.startsWith('pl-sc-') ? 'soundcloud' : undefined),
    removedTrackIds: dp.removedTrackIds || [],
  };
}

function trackToDbTrack(track: Track): DbTrack {
  return {
    id: track.id,
    number: track.number,
    title: track.title,
    artist: track.artist,
    artists: track.artists,
    album: track.album,
    duration: track.duration,
    durationSec: track.durationSec,
    dateAdded: track.dateAdded,
    source: track.source,
    sourceLabel: track.sourceLabel,
    iconName: track.iconName,
    gradientFrom: track.gradientFrom,
    gradientTo: track.gradientTo,
    artworkUrl: track.artworkUrl || track.thumbnail,
    thumbnail: track.thumbnail || track.artworkUrl,
    streamUrl: track.streamUrl,
    isLiked: track.isLiked ?? false,
    sourceId: track.sourceId,
    playbackCount: (track as any).playbackCount ?? 0,
    artistBrowseId: track.artistBrowseId,
    artistBrowseIds: track.artistBrowseIds,
    albumBrowseId: track.albumBrowseId,
    externalUrl: track.externalUrl,
    views: track.views,
  };
}

let isApplyingRemoteCloudSync = false;
let cloudSyncFlushTimer: ReturnType<typeof setTimeout> | null = null;

export function setApplyingRemoteCloudSync(active: boolean): void {
  isApplyingRemoteCloudSync = active;
}

function isCloudSignedIn(): boolean {
  try {
    return Boolean(typeof localStorage !== 'undefined' && localStorage.getItem('otofy_cloud_auth_v1'));
  } catch {
    return false;
  }
}

function isSyncablePlaylistId(id: string): boolean {
  return Boolean(id && id !== 'pl-downloads' && id !== 'pl-cached' && id !== 'pl-history' && !id.startsWith('dm-'));
}

function emitCloudSyncOp(op: Record<string, any>): void {
  if (isApplyingRemoteCloudSync || !isCloudSignedIn()) return;
  void db.syncOutbox
    .add({ op, createdAt: Date.now() })
    .then(() => {
      if (cloudSyncFlushTimer) clearTimeout(cloudSyncFlushTimer);
      cloudSyncFlushTimer = setTimeout(() => {
        cloudSyncFlushTimer = null;
        void import('../store/cloudAccountStore')
          .then(({ useCloudAccountStore }) => useCloudAccountStore.getState().syncNow())
          .catch(() => {});
      }, 1200);
    })
    .catch(() => {});
}

function toCloudTrackPayload(t: DbTrack | Track): Record<string, any> | null {
  const src = t.source === 'SC' ? 'SC' : t.source === 'YT' ? 'YT' : null;
  if (!src) return null;
  let sourceId = (t.sourceId || t.id || '').trim();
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
    title: t.title || 'Untitled',
    artist: t.artist || 'Unknown Artist',
    artists: Array.isArray(t.artists) ? t.artists : undefined,
    album: t.album || '',
    durationSec: typeof t.durationSec === 'number' && t.durationSec > 0 ? Math.round(t.durationSec) : 0,
    artworkUrl:
      t.artworkUrl && (t.artworkUrl.startsWith('http://') || t.artworkUrl.startsWith('https://'))
        ? t.artworkUrl
        : undefined,
    artistBrowseId: t.artistBrowseId,
    albumBrowseId: t.albumBrowseId,
    externalUrl: t.externalUrl,
  };
}

export function formatDurationSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const repo = {
  // Playlists
  async getPlaylists(): Promise<Playlist[]> {
    const all = await db.playlists.orderBy('updatedAt').reverse().toArray();
    return all.map(dbPlaylistToPlaylist);
  },

  async getPlaylist(id: string): Promise<Playlist | undefined> {
    const p = await db.playlists.get(id);
    return p ? dbPlaylistToPlaylist(p) : undefined;
  },

  async createPlaylist(data: Partial<Playlist> & { id: string; title: string }): Promise<Playlist> {
    const isCloud = data.id.startsWith('pl-yt-') || data.id.startsWith('pl-sc-');
    const existing = await db.playlists.get(data.id);
    const dp: DbPlaylist = {
      id: data.id,
      title: data.title,
      type: data.type || existing?.type || 'Playlist',
      creator: data.creator || existing?.creator || 'You',
      songCount: data.songCount ?? existing?.songCount ?? 0,
      duration: data.duration || existing?.duration || '0m',
      isPinned: existing ? (existing.isPinned ?? false) : (data.isPinned ?? false),
      iconName: data.iconName || existing?.iconName || 'music',
      gradientFrom: data.gradientFrom || existing?.gradientFrom || '#6366F1',
      gradientTo: data.gradientTo || existing?.gradientTo || '#9333EA',
      isDailyMix: data.isDailyMix ?? existing?.isDailyMix ?? false,
      shareCode: data.shareCode || existing?.shareCode,
      artworkUrl: data.artworkUrl || existing?.artworkUrl,
      description: data.description || existing?.description,
      createdAt: existing?.createdAt ?? (typeof data.createdAt === 'number' ? data.createdAt : Date.now()),
      lastOpenedAt: existing?.lastOpenedAt ?? (typeof data.lastOpenedAt === 'number' ? data.lastOpenedAt : undefined),
      lastPlayedAt: existing?.lastPlayedAt ?? (typeof data.lastPlayedAt === 'number' ? data.lastPlayedAt : undefined),
      updatedAt: existing?.updatedAt ?? Date.now(),
      isSynced: data.isSynced ?? existing?.isSynced ?? isCloud,
      syncSource: data.syncSource || existing?.syncSource || (data.id.startsWith('pl-yt-') ? 'youtube' : data.id.startsWith('pl-sc-') ? 'soundcloud' : undefined),
      removedTrackIds: existing?.removedTrackIds || data.removedTrackIds || [],
    };
    await db.playlists.put(dp);
    if (isSyncablePlaylistId(dp.id) && !dp.isDailyMix) {
      emitCloudSyncOp({
        type: 'upsert_playlist',
        clientId: dp.id,
        title: dp.title,
        description: dp.description,
        artworkUrl:
          dp.artworkUrl && (dp.artworkUrl.startsWith('http://') || dp.artworkUrl.startsWith('https://'))
            ? dp.artworkUrl
            : undefined,
        gradientFrom: dp.gradientFrom,
        gradientTo: dp.gradientTo,
        isPinned: dp.isPinned,
        position: 0,
      });
    }
    return dbPlaylistToPlaylist(dp);
  },

  async deletePlaylist(id: string): Promise<void> {
    await db.playlistTracks.where('playlistId').equals(id).delete();
    await db.playlists.delete(id);
    if (isSyncablePlaylistId(id)) {
      emitCloudSyncOp({ type: 'delete_playlist', clientId: id });
    }
  },

  async updatePlaylist(id: string, updates: Partial<DbPlaylist>): Promise<void> {
    await db.playlists.update(id, { ...updates, updatedAt: Date.now() });
  },

  async clearAllPlaylistCache(): Promise<void> {
    await db.playlistTracks.clear();
    await db.dailyMixes.clear();
    await db.playlists.clear();
    await db.settings.delete('dailyMixLastRefresh');
  },

  // Tracks
  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    if (playlistId === 'pl-history') {
      return await this.getHistoryTracks();
    }
    const pts = await db.playlistTracks
      .where('playlistId')
      .equals(playlistId)
      .sortBy('position');
    if (pts.length === 0) return [];

    const trackIds = pts.map(pt => pt.trackId);
    const tracks = await db.tracks.where('id').anyOf(trackIds).toArray();
    // Maintain order
    const trackMap = new Map(tracks.map(t => [t.id, t]));

    // Cross-reference Liked Songs canonically so tracks in ANY playlist accurately reflect liked status
    let likedIndex: {
      ids: Set<string>;
      cids: Set<string>;
      normMap: Map<string, DbTrack[]>;
    } | null = null;
    if (playlistId !== 'pl-liked') {
      const likedPts = await db.playlistTracks.where('playlistId').equals('pl-liked').toArray();
      const likedIds = likedPts.map((pt) => pt.trackId);
      const likedRows = likedIds.length > 0 ? await db.tracks.where('id').anyOf(likedIds).toArray() : [];
      const ids = new Set<string>(likedIds);
      const cids = new Set<string>();
      const normMap = new Map<string, DbTrack[]>();
      for (const lr of likedRows) {
        ids.add(lr.id);
        if (lr.sourceId) ids.add(lr.sourceId);
        const cid = extractCanonicalTrackId(lr.sourceId || lr.id);
        if (cid) cids.add(cid);
        const nk = getNormalizedTrackKey(lr);
        if (nk) {
          const arr = normMap.get(nk);
          if (arr) arr.push(lr);
          else normMap.set(nk, [lr]);
        }
      }
      likedIndex = { ids, cids, normMap };
    }

    const uniqueTracks: Track[] = [];
    const duplicatePtIds: number[] = [];
    const dedupeIndex = createTrackDedupeIndex();

    for (const pt of pts) {
      const t = trackMap.get(pt.trackId);
      if (!t) continue;
      const track = dbTrackToTrack(t);
      if (playlistId === 'pl-liked') {
        track.isLiked = true;
      } else if (likedIndex) {
        const cid = extractCanonicalTrackId(track.sourceId || track.id);
        let inLiked =
          likedIndex.ids.has(track.id) ||
          Boolean(track.sourceId && likedIndex.ids.has(track.sourceId)) ||
          Boolean(cid && likedIndex.cids.has(cid));
        if (!inLiked) {
          const nk = getNormalizedTrackKey(track);
          const candidates = nk ? likedIndex.normMap.get(nk) : undefined;
          if (candidates && candidates.length > 0) {
            const dur = typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : -1;
            inLiked = candidates.some((et) => {
              if (dur < 0 || typeof et.durationSec !== 'number' || et.durationSec <= 0) return true;
              return Math.abs(et.durationSec - dur) <= 6;
            });
          }
        }
        track.isLiked = inLiked;
      }
      if (pt.addedAt && typeof pt.addedAt === 'number') {
        track.dateAdded = new Date(pt.addedAt).toISOString();
      }

      if (dedupeIndex.hasOrAdd(track)) {
        if (pt.id !== undefined) duplicatePtIds.push(pt.id);
        continue;
      }

      uniqueTracks.push(track);
    }

    if (duplicatePtIds.length > 0) {
      // Defer background duplicate repair so it never contends with hot-path playlist open
      setTimeout(() => {
        (async () => {
          try {
            await db.playlistTracks.bulkDelete(duplicatePtIds);
            const remaining = await db.playlistTracks.where('playlistId').equals(playlistId).sortBy('position');
            const changedRows = remaining
              .map((row, idx) => (row.position !== idx && row.id !== undefined ? { ...row, position: idx } : null))
              .filter((row): row is NonNullable<typeof row> => row !== null);
            if (changedRows.length > 0) {
              await db.playlistTracks.bulkPut(changedRows);
            }
            await db.playlists.update(playlistId, { songCount: uniqueTracks.length });
          } catch (e) {
            console.warn('[Repository] Self-healing deduplication error:', e);
          }
        })();
      }, 1000);
    }

    return uniqueTracks;
  },

  async isTrackInPlaylist(playlistId: string, track: MinimalTrackInfo): Promise<boolean> {
    const existingPts = await db.playlistTracks.where('playlistId').equals(playlistId).toArray();
    if (existingPts.length === 0) return false;
    if (track.id && existingPts.some((pt) => pt.trackId === track.id)) return true;

    const existingTrackIds = existingPts.map((pt) => pt.trackId);
    const existingTracks = await db.tracks.where('id').anyOf(existingTrackIds).toArray();
    const incomingCid = extractCanonicalTrackId(track.sourceId || track.id);
    if (
      existingTracks.some(
        (et) =>
          (track.id && et.id === track.id) ||
          (track.sourceId && (et.sourceId === track.sourceId || et.id === track.sourceId)) ||
          (incomingCid && extractCanonicalTrackId(et.sourceId || et.id) === incomingCid)
      )
    ) {
      return true;
    }

    const incomingKey = getNormalizedTrackKey(track);
    if (!incomingKey) return false;
    const incomingDur = typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : -1;
    return existingTracks.some((et) => {
      if (getNormalizedTrackKey(et) !== incomingKey) return false;
      if (incomingDur < 0 || typeof et.durationSec !== 'number' || et.durationSec <= 0) return true;
      return Math.abs(et.durationSec - incomingDur) <= 6;
    });
  },

  async getPlaylistIdsForTrack(trackId: string): Promise<string[]> {
    const pts = await db.playlistTracks.where('trackId').equals(trackId).toArray();
    return pts.map((pt) => pt.playlistId);
  },

  async getAllTracks(): Promise<Track[]> {
    const all = await db.tracks.toArray();
    return all.map(dbTrackToTrack);
  },

  async getTracksByIds(ids: string[]): Promise<Track[]> {
    if (!ids || ids.length === 0) return [];
    const rawList = await db.tracks.bulkGet(ids);
    return rawList
      .filter((t): t is DbTrack => t !== undefined)
      .map(dbTrackToTrack);
  },

  async getTrack(id: string): Promise<Track | undefined> {
    const dt = await db.tracks.get(id);
    return dt ? dbTrackToTrack(dt) : undefined;
  },

  async putTrack(track: Track): Promise<void> {
    const incoming = trackToDbTrack(track);
    const needsDurCheck = !incoming.durationSec || incoming.durationSec <= 0 || incoming.duration === '0:00';
    const needsSourcePreserve = !incoming.sourceId;
    if (needsDurCheck || needsSourcePreserve) {
      const existing = await db.tracks.get(incoming.id);
      if (existing) {
        if (needsDurCheck && typeof existing.durationSec === 'number' && existing.durationSec > 0) {
          incoming.durationSec = existing.durationSec;
          incoming.duration = existing.duration && existing.duration !== '0:00'
            ? existing.duration
            : formatDurationSec(existing.durationSec);
        }
        // Never wipe an already-resolved stream sourceId (e.g. re-importing Spotify playlists)
        if (needsSourcePreserve && existing.sourceId) {
          incoming.sourceId = existing.sourceId;
          incoming.source = existing.source;
          incoming.sourceLabel = existing.sourceLabel;
          if (!incoming.externalUrl && existing.externalUrl) {
            incoming.externalUrl = existing.externalUrl;
          }
        }
      }
    }
    await db.tracks.put(incoming);
  },

  async putTracks(tracks: Track[]): Promise<void> {
    if (!tracks || tracks.length === 0) return;
    const incomingList = tracks.map(trackToDbTrack);
    const zeroDurIds = incomingList
      .filter((t) => !t.durationSec || t.durationSec <= 0 || t.duration === '0:00')
      .map((t) => t.id);
    if (zeroDurIds.length > 0) {
      const existingRows = await db.tracks.bulkGet(zeroDurIds);
      const existingMap = new Map<string, DbTrack>();
      for (const row of existingRows) {
        if (row && typeof row.durationSec === 'number' && row.durationSec > 0) {
          existingMap.set(row.id, row);
        }
      }
      if (existingMap.size > 0) {
        for (const item of incomingList) {
          if (!item.durationSec || item.durationSec <= 0 || item.duration === '0:00') {
            const ex = existingMap.get(item.id);
            if (ex) {
              item.durationSec = ex.durationSec;
              item.duration = ex.duration && ex.duration !== '0:00'
                ? ex.duration
                : formatDurationSec(ex.durationSec);
            }
          }
        }
      }
    }
    await db.tracks.bulkPut(incomingList);
  },

  async updateTrackDuration(trackId: string, durationSec: number): Promise<string | null> {
    if (!trackId || !Number.isFinite(durationSec) || durationSec <= 0) return null;
    const rounded = Math.round(durationSec);
    const formatted = formatDurationSec(rounded);
    const existing = await db.tracks.get(trackId);
    if (existing) {
      await db.tracks.update(trackId, { durationSec: rounded, duration: formatted });
    }
    return formatted;
  },

  async addTrackToPlaylist(playlistId: string, trackId: string): Promise<boolean> {
    const existingPts = await db.playlistTracks
      .where('playlistId')
      .equals(playlistId)
      .toArray();

    if (existingPts.some(pt => pt.trackId === trackId)) {
      if (playlistId === 'pl-liked') {
        await db.tracks.update(trackId, { isLiked: true });
      }
      return false;
    }

    const incomingTrack = await db.tracks.get(trackId);
    if (incomingTrack && existingPts.length > 0) {
      const existingTrackIds = existingPts.map(pt => pt.trackId);
      const existingTracks = await db.tracks.where('id').anyOf(existingTrackIds).toArray();
      const incomingCid = extractCanonicalTrackId(incomingTrack.sourceId || incomingTrack.id);
      let isDup = existingTracks.some(
        (et) =>
          et.id === incomingTrack.id ||
          (incomingTrack.sourceId && et.sourceId === incomingTrack.sourceId) ||
          (incomingCid && extractCanonicalTrackId(et.sourceId || et.id) === incomingCid)
      );
      if (!isDup) {
        const incomingKey = getNormalizedTrackKey(incomingTrack);
        if (incomingKey) {
          const incomingDur = typeof incomingTrack.durationSec === 'number' && incomingTrack.durationSec > 0 ? incomingTrack.durationSec : -1;
          isDup = existingTracks.some((et) => {
            if (getNormalizedTrackKey(et) !== incomingKey) return false;
            if (incomingDur < 0 || typeof et.durationSec !== 'number' || et.durationSec <= 0) return true;
            return Math.abs(et.durationSec - incomingDur) <= 6;
          });
        }
      }
      if (isDup) {
        if (playlistId === 'pl-liked') {
          await db.tracks.update(trackId, { isLiked: true });
        }
        return false;
      }
    }

    const count = existingPts.length;
    await db.playlistTracks.add({
      playlistId,
      trackId,
      position: count,
      addedAt: Date.now(),
    });
    if (playlistId === 'pl-liked') {
      await db.tracks.update(trackId, { isLiked: true });
    }

    // If this track was previously tombstoned, untombstone it
    const pl = await db.playlists.get(playlistId);
    let removedTrackIds = pl?.removedTrackIds;
    if (removedTrackIds && removedTrackIds.length > 0) {
      const track = incomingTrack || (await db.tracks.get(trackId));
      const set = new Set(removedTrackIds);
      set.delete(trackId);
      if (track?.sourceId) set.delete(track.sourceId);
      const match = trackId.match(/([a-zA-Z0-9_-]{11})$/);
      if (match) set.delete(match[1]);
      removedTrackIds = Array.from(set);
    }

    // Update song count (and clear tombstone if needed)
    await db.playlists.update(playlistId, {
      songCount: count + 1,
      updatedAt: Date.now(),
      ...(removedTrackIds !== undefined ? { removedTrackIds } : {}),
    });

    if (isSyncablePlaylistId(playlistId)) {
      const tr = incomingTrack || (await db.tracks.get(trackId));
      const payload = tr ? toCloudTrackPayload(tr) : null;
      if (payload) {
        emitCloudSyncOp({
          type: 'add_track',
          playlistClientId: playlistId,
          track: payload,
          position: count,
          addedAt: Math.floor(Date.now() / 1000),
        });
      }
    }
    return true;
  },

  async addTracksToPlaylist(
    playlistId: string,
    trackIds: string[],
    addedAtMap?: Record<string, number>
  ): Promise<number> {
    if (!trackIds || trackIds.length === 0) return 0;
    const existingPts = await db.playlistTracks.where('playlistId').equals(playlistId).toArray();
    const existingTrackIds = existingPts.map(e => e.trackId);
    const existingDbTracks = existingTrackIds.length > 0
      ? await db.tracks.where('id').anyOf(existingTrackIds).toArray()
      : [];

    const dedupeIndex = createTrackDedupeIndex(existingDbTracks);

    const incomingDbTracks = await db.tracks.where('id').anyOf(trackIds).toArray();
    const incomingMap = new Map(incomingDbTracks.map(t => [t.id, t]));

    let pos = existingPts.length;
    const toAdd: DbPlaylistTrack[] = [];
    const likedIdsToUpdate: string[] = [];
    const existingPtByTrackId = new Map<string, DbPlaylistTrack>();
    for (const pt of existingPts) {
      existingPtByTrackId.set(pt.trackId, pt);
    }
    const addedAtUpdates: Array<{ id: number; addedAt: number }> = [];
    const now = Date.now();

    for (const trackId of trackIds) {
      const incoming = incomingMap.get(trackId) || { id: trackId };
      const customAddedAt = addedAtMap?.[trackId];
      if (dedupeIndex.hasOrAdd(incoming)) {
        const existingPt = existingPtByTrackId.get(trackId);
        if (
          existingPt?.id !== undefined &&
          typeof customAddedAt === 'number' &&
          customAddedAt > 0 &&
          (!existingPt.addedAt || Math.abs(existingPt.addedAt - customAddedAt) > 1000)
        ) {
          addedAtUpdates.push({ id: existingPt.id, addedAt: customAddedAt });
        }
        continue;
      }
      toAdd.push({
        playlistId,
        trackId,
        position: pos++,
        addedAt: typeof customAddedAt === 'number' && customAddedAt > 0 ? customAddedAt : now,
      });
      if (playlistId === 'pl-liked') {
        likedIdsToUpdate.push(trackId);
      }
    }

    if (toAdd.length > 0) {
      await db.playlistTracks.bulkAdd(toAdd);
    }
    if (addedAtUpdates.length > 0) {
      await Promise.all(
        addedAtUpdates.map((u) => db.playlistTracks.update(u.id, { addedAt: u.addedAt }))
      );
    }
    if (likedIdsToUpdate.length > 0) {
      await db.tracks.where('id').anyOf(likedIdsToUpdate).modify({ isLiked: true });
    }

    // Untombstone any of these tracks
    const pl = await db.playlists.get(playlistId);
    let removedTrackIds = pl?.removedTrackIds;
    if (removedTrackIds && removedTrackIds.length > 0) {
      const set = new Set(removedTrackIds);
      for (const trackId of trackIds) {
        set.delete(trackId);
        const match = trackId.match(/([a-zA-Z0-9_-]{11})$/);
        if (match) set.delete(match[1]);
      }
      removedTrackIds = Array.from(set);
    }

    await db.playlists.update(playlistId, {
      songCount: pos,
      updatedAt: Date.now(),
      ...(removedTrackIds !== undefined ? { removedTrackIds } : {}),
    });

    if (toAdd.length > 0 && isSyncablePlaylistId(playlistId)) {
      for (const entry of toAdd) {
        const tr = incomingMap.get(entry.trackId);
        if (!tr) continue;
        const payload = toCloudTrackPayload(tr);
        if (!payload) continue;
        emitCloudSyncOp({
          type: 'add_track',
          playlistClientId: playlistId,
          track: payload,
          position: entry.position,
          addedAt: Math.floor((entry.addedAt || now) / 1000),
        });
      }
    }

    return toAdd.length;
  },

  /**
   * Atomically persist tracks and link them to a playlist in a single Dexie transaction.
   * Deduplicates against existing playlist entries, appends positions after current max,
   * and updates playlist songCount and duration once.
   */
  async importPlaylistTracksBatch(playlistId: string, tracks: Track[]): Promise<void> {
    if (!tracks || tracks.length === 0) return;

    const syncedAdds: Array<{ track: Track; position: number; addedAt: number }> = [];

    await db.transaction('rw', db.tracks, db.playlistTracks, db.playlists, async () => {
      await db.tracks.bulkPut(tracks.map(trackToDbTrack));

      const existingPts = await db.playlistTracks
        .where('playlistId')
        .equals(playlistId)
        .toArray();

      const existingTrackIds = existingPts.map((pt) => pt.trackId);
      const existingDbTracks = existingTrackIds.length > 0
        ? await db.tracks.where('id').anyOf(existingTrackIds).toArray()
        : [];

      const dedupeIndex = createTrackDedupeIndex(existingDbTracks);

      let nextPosition = 0;
      for (const pt of existingPts) {
        if (typeof pt.position === 'number' && pt.position >= nextPosition) {
          nextPosition = pt.position + 1;
        }
      }

      const now = Date.now();
      const toAdd: DbPlaylistTrack[] = [];
      const addedTracks: Track[] = [];

      for (const track of tracks) {
        if (dedupeIndex.hasOrAdd(track)) continue;
        const position = nextPosition++;
        toAdd.push({
          playlistId,
          trackId: track.id,
          position,
          addedAt: now,
        });
        addedTracks.push(track);
        syncedAdds.push({ track, position, addedAt: now });
      }

      if (toAdd.length > 0) {
        await db.playlistTracks.bulkAdd(toAdd);
      }

      const songCount = existingPts.length + toAdd.length;
      let totalSec = 0;
      for (const et of existingDbTracks) {
        if (typeof et.durationSec === 'number' && et.durationSec > 0) {
          totalSec += et.durationSec;
        }
      }
      for (const at of addedTracks) {
        if (typeof at.durationSec === 'number' && at.durationSec > 0) {
          totalSec += at.durationSec;
        }
      }

      const totalMins = Math.round(totalSec / 60);
      const duration =
        totalSec > 0
          ? totalMins >= 60
            ? `${Math.floor(totalMins / 60)}h ${totalMins % 60}m`
            : `${totalMins}m`
          : `${songCount} tracks`;

      await db.playlists.update(playlistId, {
        songCount,
        duration,
        updatedAt: now,
      });
    });

    // Push imported tracks to Otofy Cloud so link-imported playlists (Spotify / YT / SC / .oto) never appear empty on other devices
    if (syncedAdds.length > 0 && isSyncablePlaylistId(playlistId)) {
      for (const item of syncedAdds) {
        const payload = toCloudTrackPayload(item.track);
        if (!payload) continue;
        emitCloudSyncOp({
          type: 'add_track',
          playlistClientId: playlistId,
          track: payload,
          position: item.position,
          addedAt: Math.floor(item.addedAt / 1000),
        });
      }
    }
  },

  async reorderPlaylistTracks(playlistId: string, orderedTrackIds: string[]): Promise<void> {
    const pts = await db.playlistTracks.where('playlistId').equals(playlistId).toArray();
    const ptMap = new Map(pts.map((p) => [p.trackId, p]));

    await db.transaction('rw', [db.playlistTracks, db.playlists], async () => {
      for (let i = 0; i < orderedTrackIds.length; i++) {
        const trackId = orderedTrackIds[i];
        const pt = ptMap.get(trackId);
        if (pt && typeof pt.id === 'number') {
          await db.playlistTracks.update(pt.id, { position: i });
        }
      }
      await db.playlists.update(playlistId, {
        updatedAt: Date.now(),
      });
    });
  },

  async mergeTracksIntoLikedSongs(tracks: Track[]): Promise<number> {
    if (!tracks || tracks.length === 0) return 0;
    const likedId = 'pl-liked';
    const existingPts = await db.playlistTracks.where('playlistId').equals(likedId).sortBy('position');
    const existingTrackIds = new Set(existingPts.map((p) => p.trackId));
    const existingTracks = await db.tracks.bulkGet(existingPts.map((p) => p.trackId));
    const existingCanonical = new Set<string>();
    for (const t of existingTracks) {
      if (!t) continue;
      if (t.sourceId) existingCanonical.add(t.sourceId);
      existingCanonical.add(`${(t.title || '').toLowerCase().trim()}::${(t.artist || '').toLowerCase().trim()}`);
    }

    const toInsert: Track[] = [];
    for (const track of tracks) {
      const canon = `${(track.title || '').toLowerCase().trim()}::${(track.artist || '').toLowerCase().trim()}`;
      if (existingTrackIds.has(track.id) || (track.sourceId && existingCanonical.has(track.sourceId)) || existingCanonical.has(canon)) {
        continue;
      }
      existingTrackIds.add(track.id);
      existingCanonical.add(canon);
      toInsert.push({ ...track, isLiked: true });
    }

    if (toInsert.length === 0) return 0;

    for (const track of toInsert) {
      await this.putTrack(track);
    }

    const startPos = existingPts.length > 0 ? Math.max(...existingPts.map((p) => p.position)) + 1 : 0;
    const now = Date.now();
    const records: DbPlaylistTrack[] = toInsert.map((t, idx) => {
      const parsedMs = t.dateAdded ? Date.parse(t.dateAdded) : NaN;
      const addedAt = Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : now;
      return {
        playlistId: likedId,
        trackId: t.id,
        position: startPos + idx,
        addedAt,
      };
    });

    await db.transaction('rw', db.playlistTracks, db.playlists, async () => {
      await db.playlistTracks.bulkPut(records);
      const totalCount = existingPts.length + records.length;
      await db.playlists.update(likedId, {
        songCount: totalCount,
        updatedAt: Date.now(),
      });
    });

    return toInsert.length;
  },

  async reconcilePlaylistTracks(playlistId: string, tracks: Track[]): Promise<boolean> {
    const pl = await db.playlists.get(playlistId);
    const removedSet = new Set(pl?.removedTrackIds || []);
    // Filter out tombstoned tracks so remote sync does not resurrect user deletions
    const validTracks = removedSet.size === 0 ? tracks : tracks.filter((t) => {
      if (removedSet.has(t.id)) return false;
      if (t.sourceId && removedSet.has(t.sourceId)) return false;
      const match = t.id.match(/([a-zA-Z0-9_-]{11})$/);
      if (match && removedSet.has(match[1])) return false;
      return true;
    });

    for (const track of validTracks) {
      await this.putTrack(track);
    }
    const currentPts = await db.playlistTracks.where('playlistId').equals(playlistId).sortBy('position');
    const currentIds = currentPts.map((p) => p.trackId);
    const newIds = validTracks.map((t) => t.id);

    const isSame =
      currentIds.length === newIds.length &&
      currentIds.every((id, idx) => id === newIds[idx]);

    if (!isSame) {
      await db.transaction('rw', db.playlistTracks, db.playlists, async () => {
        await db.playlistTracks.where('playlistId').equals(playlistId).delete();
        const now = Date.now();
        const records: DbPlaylistTrack[] = validTracks.map((t, idx) => {
          const parsedMs = t.dateAdded ? Date.parse(t.dateAdded) : NaN;
          const addedAt = Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : now;
          return {
            playlistId,
            trackId: t.id,
            position: idx,
            addedAt,
          };
        });
        await db.playlistTracks.bulkAdd(records);
        await db.playlists.where('id').equals(playlistId).modify((p) => {
          p.songCount = validTracks.length;
          p.updatedAt = Date.now();
        });
      });
      return true;
    }
    return false;
  },

  async removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void> {
    await db.playlistTracks
      .where('playlistId')
      .equals(playlistId)
      .and(pt => pt.trackId === trackId)
      .delete();
    if (playlistId === 'pl-liked') {
      await db.tracks.update(trackId, { isLiked: false });
    }
    const count = await db.playlistTracks.where('playlistId').equals(playlistId).count();

    // Tombstone this track in the playlist's removedTrackIds so background sync does not resurrect it
    const pl = await db.playlists.get(playlistId);
    let removedTrackIds = pl?.removedTrackIds || [];
    const track = await db.tracks.get(trackId);
    const set = new Set(removedTrackIds);
    set.add(trackId);
    if (track?.sourceId) set.add(track.sourceId);
    const match = trackId.match(/([a-zA-Z0-9_-]{11})$/);
    if (match) set.add(match[1]);
    removedTrackIds = Array.from(set);

    await db.playlists.update(playlistId, {
      songCount: count,
      updatedAt: Date.now(),
      removedTrackIds,
    });

    if (isSyncablePlaylistId(playlistId) && track) {
      const payload = toCloudTrackPayload(track);
      if (payload) {
        emitCloudSyncOp({
          type: 'remove_track',
          playlistClientId: playlistId,
          source: payload.source,
          sourceId: payload.sourceId,
        });
      }
    }
  },

  async getLikedTrackMatches(tracks: MinimalTrackInfo[]): Promise<boolean[]> {
    if (!tracks || tracks.length === 0) return [];
    const likedPts = await db.playlistTracks.where('playlistId').equals('pl-liked').toArray();
    if (likedPts.length === 0) return tracks.map(() => false);

    const likedIds = likedPts.map((pt) => pt.trackId);
    const likedRows = await db.tracks.where('id').anyOf(likedIds).toArray();
    const idSet = new Set<string>(likedIds);
    const cidSet = new Set<string>();
    const normMap = new Map<string, DbTrack[]>();

    for (const lr of likedRows) {
      idSet.add(lr.id);
      if (lr.sourceId) idSet.add(lr.sourceId);
      const cid = extractCanonicalTrackId(lr.sourceId || lr.id);
      if (cid) cidSet.add(cid);
      const nk = getNormalizedTrackKey(lr);
      if (nk) {
        const arr = normMap.get(nk);
        if (arr) arr.push(lr);
        else normMap.set(nk, [lr]);
      }
    }

    return tracks.map((track) => {
      if (track.id && idSet.has(track.id)) return true;
      if (track.sourceId && idSet.has(track.sourceId)) return true;
      const cid = extractCanonicalTrackId(track.sourceId || track.id);
      if (cid && cidSet.has(cid)) return true;
      const nk = getNormalizedTrackKey(track);
      const candidates = nk ? normMap.get(nk) : undefined;
      if (!candidates || candidates.length === 0) return false;
      const dur = typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : -1;
      return candidates.some((et) => {
        if (dur < 0 || typeof et.durationSec !== 'number' || et.durationSec <= 0) return true;
        return Math.abs(et.durationSec - dur) <= 6;
      });
    });
  },

  async setTracksLiked(
    tracks: Track[],
    liked: boolean
  ): Promise<{ changedCount: number; affectedIds: string[]; likedSongCount: number }> {
    if (!tracks || tracks.length === 0) {
      const count = await db.playlistTracks.where('playlistId').equals('pl-liked').count();
      return { changedCount: 0, affectedIds: [], likedSongCount: count };
    }

    const affectedIdSet = new Set<string>();
    let changedCount = 0;

    if (liked) {
      for (const track of tracks) {
        const existing = await db.tracks.get(track.id);
        if (!existing) {
          await this.putTrack({ ...track, isLiked: true });
        } else if (!existing.isLiked) {
          await db.tracks.update(track.id, { isLiked: true });
        }
        const added = await this.addTrackToPlaylist('pl-liked', track.id);
        if (added) changedCount++;
        affectedIdSet.add(track.id);
      }
      const count = await db.playlistTracks.where('playlistId').equals('pl-liked').count();
      return { changedCount, affectedIds: Array.from(affectedIdSet), likedSongCount: count };
    }

    // Unlike: find ALL matching rows in pl-liked (exact ID, sourceId, canonical ID, or normalized title+artist)
    const likedPts = await db.playlistTracks.where('playlistId').equals('pl-liked').toArray();
    const likedTrackIds = likedPts.map((pt) => pt.trackId);
    const likedRows = likedTrackIds.length > 0 ? await db.tracks.where('id').anyOf(likedTrackIds).toArray() : [];
    const likedRowMap = new Map(likedRows.map((r) => [r.id, r]));

    const targetIds = new Set<string>();
    const targetCids = new Set<string>();
    const targetNorms: Array<{ key: string; dur: number }> = [];

    for (const t of tracks) {
      if (t.id) {
        targetIds.add(t.id);
        affectedIdSet.add(t.id);
      }
      if (t.sourceId) targetIds.add(t.sourceId);
      const cid = extractCanonicalTrackId(t.sourceId || t.id);
      if (cid) targetCids.add(cid);
      const nk = getNormalizedTrackKey(t);
      if (nk) {
        targetNorms.push({
          key: nk,
          dur: typeof t.durationSec === 'number' && t.durationSec > 0 ? t.durationSec : -1,
        });
      }
    }

    const ptIdsToDelete: number[] = [];
    const matchedLikedTrackIds = new Set<string>();

    for (const pt of likedPts) {
      const row = likedRowMap.get(pt.trackId);
      let matched = targetIds.has(pt.trackId);
      if (!matched && row) {
        if (row.sourceId && targetIds.has(row.sourceId)) {
          matched = true;
        } else {
          const rowCid = extractCanonicalTrackId(row.sourceId || row.id);
          if (rowCid && targetCids.has(rowCid)) {
            matched = true;
          } else if (targetNorms.length > 0) {
            const rowNorm = getNormalizedTrackKey(row);
            if (rowNorm) {
              matched = targetNorms.some((tn) => {
                if (tn.key !== rowNorm) return false;
                if (tn.dur < 0 || typeof row.durationSec !== 'number' || row.durationSec <= 0) return true;
                return Math.abs(row.durationSec - tn.dur) <= 6;
              });
            }
          }
        }
      }

      if (matched) {
        if (pt.id !== undefined) ptIdsToDelete.push(pt.id);
        matchedLikedTrackIds.add(pt.trackId);
        affectedIdSet.add(pt.trackId);
      }
    }

    if (ptIdsToDelete.length > 0) {
      await db.playlistTracks.bulkDelete(ptIdsToDelete);
      changedCount = matchedLikedTrackIds.size;
    }

    // Clear isLiked flag on all matched and incoming track IDs in db.tracks
    const idsToUnmark = Array.from(affectedIdSet);
    if (idsToUnmark.length > 0) {
      await db.tracks.where('id').anyOf(idsToUnmark).modify({ isLiked: false });
    }

    // Tombstone removed IDs on pl-liked so cloud sync does not resurrect them
    const pl = await db.playlists.get('pl-liked');
    const removedSet = new Set<string>(pl?.removedTrackIds || []);
    for (const id of idsToUnmark) {
      removedSet.add(id);
      const row = likedRowMap.get(id);
      if (row?.sourceId) removedSet.add(row.sourceId);
      const match = id.match(/([a-zA-Z0-9_-]{11})$/);
      if (match) removedSet.add(match[1]);
    }
    for (const t of tracks) {
      if (t.sourceId) removedSet.add(t.sourceId);
    }

    const remainingCount = await db.playlistTracks.where('playlistId').equals('pl-liked').count();
    await db.playlists.update('pl-liked', {
      songCount: remainingCount,
      updatedAt: Date.now(),
      removedTrackIds: Array.from(removedSet),
    });

    return {
      changedCount,
      affectedIds: idsToUnmark,
      likedSongCount: remainingCount,
    };
  },

  async toggleLike(trackId: string, trackData?: Track): Promise<boolean> {
    let track = await db.tracks.get(trackId);
    if (!track && trackData) {
      await this.putTrack(trackData);
      track = await db.tracks.get(trackId);
    }
    const target: Track | undefined = track ? dbTrackToTrack(track) : trackData;
    if (!target) return false;

    const currentlyLiked = await this.isTrackInPlaylist('pl-liked', target);
    const nextLiked = !currentlyLiked;
    await this.setTracksLiked([target], nextLiked);
    return nextLiked;
  },

  async getLikedTracks(): Promise<Track[]> {
    const liked = await db.tracks.where('isLiked').equals(1).toArray();
    return liked.map(dbTrackToTrack);
  },

  // Settings
  async getSetting(key: string): Promise<string | undefined> {
    const s = await db.settings.get(key);
    return s?.value;
  },

  async setSetting(key: string, value: string): Promise<void> {
    await db.settings.put({ key, value });
  },

  // Followed Artists
  async getFollowedArtists(): Promise<import('../types').FollowedArtist[]> {
    const json = await this.getSetting('followed_artists');
    if (!json) return [];
    try {
      const parsed: import('../types').FollowedArtist[] = JSON.parse(json);
      return parsed.map((a) => ({
        ...a,
        name: normalizeLocalizedArtistName(a.name),
      }));
    } catch {
      return [];
    }
  },
  async setFollowedArtists(artists: import('../types').FollowedArtist[]): Promise<void> {
    await this.setSetting('followed_artists', JSON.stringify(artists));
  },

  // Saved Albums
  async getSavedAlbums(): Promise<import('../types').SavedAlbum[]> {
    const json = await this.getSetting('saved_albums');
    if (!json) return [];
    try {
      return JSON.parse(json);
    } catch {
      return [];
    }
  },
  async setSavedAlbums(albums: import('../types').SavedAlbum[]): Promise<void> {
    await this.setSetting('saved_albums', JSON.stringify(albums));
  },

  // Listening History (Max 100 items, strictly unique by trackId)
  async recordTrackHistory(track: Track): Promise<void> {
    if (!track?.id) return;
    try {
      await this.putTrack(track);
      const now = Date.now();
      await db.tracks.update(track.id, {
        lastPlayedAt: now,
      });

      // Upsert / Deduplicate: remove any existing entry for this trackId so each track exists exactly once
      await db.history.where('trackId').equals(track.id).delete();

      // Insert new history log at current timestamp
      await db.history.add({
        trackId: track.id,
        playedAt: now,
      });

      // Keep strictly max 100 history entries
      const count = await db.history.count();
      if (count > 100) {
        const excess = count - 100;
        const oldest = await db.history.orderBy('playedAt').limit(excess).primaryKeys();
        if (oldest.length > 0) {
          await db.history.bulkDelete(oldest as number[]);
        }
      }
    } catch (err) {
      console.warn('[Repository] recordTrackHistory failed:', err);
    }
  },

  async getHistoryTracks(): Promise<Track[]> {
    try {
      const historyEntries = await db.history.orderBy('playedAt').reverse().limit(100).toArray();
      const seenIds = new Set<string>();
      const deduplicatedEntries: typeof historyEntries = [];
      for (const entry of historyEntries) {
        if (!seenIds.has(entry.trackId)) {
          seenIds.add(entry.trackId);
          deduplicatedEntries.push(entry);
        }
      }

      const uniqueIds = Array.from(seenIds);
      const dbTracks = await db.tracks.where('id').anyOf(uniqueIds).toArray();
      const trackMap = new Map<string, Track>();
      for (const t of dbTracks) {
        trackMap.set(t.id, dbTrackToTrack(t));
      }

      const results: Track[] = [];
      for (const entry of deduplicatedEntries) {
        const track = trackMap.get(entry.trackId);
        if (track) {
          results.push({
            ...track,
            dateAdded: new Date(entry.playedAt).toISOString(),
          });
        }
      }
      return results;
    } catch (err) {
      console.warn('[Repository] getHistoryTracks failed:', err);
      return [];
    }
  },

  async clearHistory(): Promise<void> {
    try {
      await db.history.clear();
    } catch (err) {
      console.warn('[Repository] clearHistory failed:', err);
    }
  },
};

export default repo;
