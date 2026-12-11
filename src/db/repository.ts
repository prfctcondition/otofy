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
    return dbPlaylistToPlaylist(dp);
  },

  async deletePlaylist(id: string): Promise<void> {
    await db.playlistTracks.where('playlistId').equals(id).delete();
    await db.playlists.delete(id);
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
    const uniqueTracks: Track[] = [];
    const duplicatePtIds: number[] = [];
    const dedupeIndex = createTrackDedupeIndex();

    for (const pt of pts) {
      const t = trackMap.get(pt.trackId);
      if (!t) continue;
      const track = dbTrackToTrack(t);
      if (playlistId === 'pl-liked') {
        track.isLiked = true;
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
    await db.tracks.put(trackToDbTrack(track));
  },

  async putTracks(tracks: Track[]): Promise<void> {
    if (!tracks || tracks.length === 0) return;
    await db.tracks.bulkPut(tracks.map(trackToDbTrack));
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
    return true;
  },

  async addTracksToPlaylist(playlistId: string, trackIds: string[]): Promise<number> {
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
    const now = Date.now();

    for (const trackId of trackIds) {
      const incoming = incomingMap.get(trackId) || { id: trackId };
      if (dedupeIndex.hasOrAdd(incoming)) {
        continue;
      }
      toAdd.push({
        playlistId,
        trackId,
        position: pos++,
        addedAt: now,
      });
      if (playlistId === 'pl-liked') {
        likedIdsToUpdate.push(trackId);
      }
    }

    if (toAdd.length > 0) {
      await db.playlistTracks.bulkAdd(toAdd);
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

    return toAdd.length;
  },

  /**
   * Atomically persist tracks and link them to a playlist in a single Dexie transaction.
   * Deduplicates against existing playlist entries, appends positions after current max,
   * and updates playlist songCount and duration once.
   */
  async importPlaylistTracksBatch(playlistId: string, tracks: Track[]): Promise<void> {
    if (!tracks || tracks.length === 0) return;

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
        toAdd.push({
          playlistId,
          trackId: track.id,
          position: nextPosition++,
          addedAt: now,
        });
        addedTracks.push(track);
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
        const records: DbPlaylistTrack[] = validTracks.map((t, idx) => ({
          playlistId,
          trackId: t.id,
          position: idx,
          addedAt: Date.now(),
        }));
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
  },

  async toggleLike(trackId: string, trackData?: Track): Promise<boolean> {
    let track = await db.tracks.get(trackId);
    if (!track && trackData) {
      await this.putTrack(trackData);
      track = await db.tracks.get(trackId);
    }
    if (!track) return false;
    const newLiked = !track.isLiked;
    await db.tracks.update(trackId, { isLiked: newLiked });
    if (newLiked) {
      await this.addTrackToPlaylist('pl-liked', trackId);
    } else {
      await this.removeTrackFromPlaylist('pl-liked', trackId);
    }
    return newLiked;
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
