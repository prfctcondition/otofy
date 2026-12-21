import { BrowserWindow, session as electronSession, type WebContents } from 'electron';
import authService from './authService.js';
import innertubeService, { getInnertube, parseDurationToSec } from './innertubeService.js';
import scResolver from './scResolver.js';
import { cleanArtistAndTitle } from './trackParser.js';
import { electronFetch } from './networkService.js';

const OTOFY_CLOUD_ORIGIN = 'https://otofy-cloud.otofy.workers.dev';

function parseIso8601DurationSec(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  const h = parseInt(m[1] || '0', 10);
  const min = parseInt(m[2] || '0', 10);
  const s = parseInt(m[3] || '0', 10);
  return h * 3600 + min * 60 + s;
}

function formatSecToDuration(sec: number): string {
  if (!sec || sec <= 0 || !Number.isFinite(sec)) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export interface SyncedPlaylist {
  id: string;
  title: string;
  creator: string;
  artworkUrl?: string;
  iconName: string;
  gradientFrom: string;
  gradientTo: string;
  isSynced?: boolean;
  syncSource?: 'youtube' | 'soundcloud' | 'spotify';
  tracks: Array<{
    id: string;
    number: number;
    title: string;
    artist: string;
    album: string;
    duration: string;
    durationSec: number;
    dateAdded: string;
    source: 'YT' | 'SC';
    sourceLabel: string;
    sourceId: string;
    artworkUrl?: string;
    iconName: string;
    gradientFrom: string;
    gradientTo: string;
    isLiked?: boolean;
  }>;
}

export interface SyncProgressPayload {
  platform: 'youtube' | 'soundcloud' | 'spotify';
  current: number;
  total: number;
  message: string;
}

class CloudSyncService {
  public async sync(
    platform: 'youtube' | 'soundcloud' | 'spotify',
    sender?: WebContents
  ): Promise<{ success: boolean; playlists: SyncedPlaylist[]; error?: string }> {
    if (platform === 'youtube') {
      return await this.syncYouTube(sender);
    } else if (platform === 'spotify') {
      return await this.syncSpotify(sender);
    } else {
      return await this.syncSoundCloud(sender);
    }
  }

  private emitProgress(sender: WebContents | undefined, data: SyncProgressPayload) {
    if (!sender) return;
    try {
      sender.send('account:sync-progress', data);
    } catch {}
  }

  private async getValidYoutubeOAuthToken(): Promise<string | null> {
    const accessToken = authService.getYoutubeAccessToken();
    const refreshToken = authService.getYoutubeRefreshToken();
    const expiresAt = authService.getYoutubeTokenExpiresAt();

    if (accessToken && expiresAt > Date.now() + 60_000) {
      return accessToken;
    }

    if (!refreshToken) {
      return accessToken || null;
    }

    try {
      const res = await electronFetch(`${OTOFY_CLOUD_ORIGIN}/v1/oauth/google/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      const data: any = await res.json();
      if (res.ok && data?.access_token) {
        const expiresIn = Number(data.expires_in) || 3500;
        const newExpiresAt = Date.now() + Math.max(300, expiresIn - 60) * 1000;
        authService.updateYoutubeAccessToken(String(data.access_token), newExpiresAt);
        return String(data.access_token);
      }
    } catch (err) {
      console.warn('[CloudSync] Failed to refresh Google OAuth token:', err);
    }

    return accessToken || null;
  }

  private async fetchYoutubeDurations(
    accessToken: string,
    videoIds: string[]
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    const unique = Array.from(new Set(videoIds.filter((id) => id && id.length === 11)));
    for (let i = 0; i < unique.length; i += 50) {
      const batch = unique.slice(i, i + 50);
      try {
        const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(batch.join(','))}`;
        const res = await electronFetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) continue;
        const data: any = await res.json();
        for (const item of data?.items || []) {
          if (item?.id && item?.contentDetails?.duration) {
            map.set(item.id, parseIso8601DurationSec(item.contentDetails.duration));
          }
        }
      } catch {}
    }
    return map;
  }

  private async fetchYoutubeOAuthPlaylistItems(
    accessToken: string,
    playlistId: string,
    maxTracks = 250
  ): Promise<
    Array<{
      videoId: string;
      rawTitle: string;
      rawChannel: string;
      artworkUrl?: string;
      dateAdded: string;
    }>
  > {
    const items: Array<{
      videoId: string;
      rawTitle: string;
      rawChannel: string;
      artworkUrl?: string;
      dateAdded: string;
    }> = [];
    let pageToken = '';

    while (items.length < maxTracks) {
      const params = new URLSearchParams({
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: '50',
      });
      if (pageToken) params.set('pageToken', pageToken);

      const res = await electronFetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?${params.toString()}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!res.ok) break;
      const data: any = await res.json();
      const rows = Array.isArray(data?.items) ? data.items : [];
      for (const row of rows) {
        const snippet = row?.snippet;
        const videoId = row?.contentDetails?.videoId || snippet?.resourceId?.videoId || '';
        const rawTitle = String(snippet?.title || '').trim();
        if (
          !videoId ||
          !rawTitle ||
          rawTitle === 'Private video' ||
          rawTitle === 'Deleted video'
        ) {
          continue;
        }
        const rawChannel = String(
          snippet?.videoOwnerChannelTitle || snippet?.channelTitle || 'YouTube'
        )
          .replace(/\s*-\s*Topic$/i, '')
          .trim();
        const thumbs = snippet?.thumbnails || {};
        const artworkUrl =
          thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || undefined;
        const dateAdded =
          typeof snippet?.publishedAt === 'string' && snippet.publishedAt
            ? snippet.publishedAt
            : new Date().toISOString();

        items.push({ videoId, rawTitle, rawChannel, artworkUrl, dateAdded });
        if (items.length >= maxTracks) break;
      }

      if (!data?.nextPageToken || rows.length === 0) break;
      pageToken = String(data.nextPageToken);
    }

    return items;
  }

  private async syncYouTubeOAuth(
    sender?: WebContents
  ): Promise<{ success: boolean; playlists: SyncedPlaylist[]; error?: string }> {
    const accessToken = await this.getValidYoutubeOAuthToken();
    if (!accessToken) {
      return {
        success: false,
        playlists: [],
        error: 'YouTube session expired. Please reconnect your Google account.',
      };
    }

    try {
      this.emitProgress(sender, {
        platform: 'youtube',
        current: 5,
        total: 100,
        message: 'Connecting to YouTube Data API...',
      });

      const user = authService.getSession().youtube?.username || 'You';
      const rawPlaylists: Array<{
        id: string;
        title: string;
        artworkUrl?: string;
        isLikedPlaylist?: boolean;
        items: Array<{
          videoId: string;
          rawTitle: string;
          rawChannel: string;
          artworkUrl?: string;
          dateAdded: string;
        }>;
      }> = [];

      // 1. Fetch user's own playlists
      this.emitProgress(sender, {
        platform: 'youtube',
        current: 15,
        total: 100,
        message: 'Fetching YouTube playlists...',
      });

      const candidatePlaylists: Array<{ id: string; title: string; artworkUrl?: string }> = [];
      let plPageToken = '';
      while (candidatePlaylists.length < 40) {
        const params = new URLSearchParams({
          part: 'snippet,contentDetails',
          mine: 'true',
          maxResults: '50',
        });
        if (plPageToken) params.set('pageToken', plPageToken);

        const plRes = await electronFetch(
          `https://www.googleapis.com/youtube/v3/playlists?${params.toString()}`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (plRes.status === 401) {
          return {
            success: false,
            playlists: [],
            error: 'YouTube authorization expired. Please reconnect your Google account.',
          };
        }
        if (!plRes.ok) break;
        const plData: any = await plRes.json();
        const rows = Array.isArray(plData?.items) ? plData.items : [];
        for (const row of rows) {
          if (!row?.id) continue;
          const title = String(row?.snippet?.title || 'YouTube Playlist').trim();
          const thumbs = row?.snippet?.thumbnails || {};
          const artworkUrl =
            thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || undefined;
          candidatePlaylists.push({ id: String(row.id), title, artworkUrl });
          if (candidatePlaylists.length >= 40) break;
        }
        if (!plData?.nextPageToken || rows.length === 0) break;
        plPageToken = String(plData.nextPageToken);
      }

      // 2. Fetch items for each playlist
      const allVideoIds: string[] = [];
      for (let i = 0; i < candidatePlaylists.length; i++) {
        const pl = candidatePlaylists[i];
        const pct = 20 + Math.round(((i + 1) / Math.max(1, candidatePlaylists.length)) * 55);
        this.emitProgress(sender, {
          platform: 'youtube',
          current: pct,
          total: 100,
          message: `Syncing "${pl.title}" (${i + 1}/${candidatePlaylists.length})...`,
        });

        const plItems = await this.fetchYoutubeOAuthPlaylistItems(accessToken, pl.id, 250);
        if (plItems.length > 0) {
          for (const it of plItems) allVideoIds.push(it.videoId);
          rawPlaylists.push({
            id: `yt-sync-${pl.id}`,
            title: pl.title,
            artworkUrl: pl.artworkUrl || plItems[0]?.artworkUrl,
            items: plItems,
          });
        }
      }

      // 3. Batch-fetch video durations (1 quota unit per 50 videos)
      this.emitProgress(sender, {
        platform: 'youtube',
        current: 82,
        total: 100,
        message: 'Fetching track durations...',
      });
      const durations = await this.fetchYoutubeDurations(accessToken, allVideoIds);

      // 4. Build SyncedPlaylist[]
      const resultPlaylists: SyncedPlaylist[] = rawPlaylists.map((pl) => ({
        id: pl.id,
        title: pl.title,
        creator: user,
        artworkUrl: pl.artworkUrl,
        iconName: 'Youtube',
        gradientFrom: '#ef4444',
        gradientTo: '#991b1b',
        isSynced: true,
        syncSource: 'youtube',
        tracks: pl.items.map((it, idx) => {
          const cleaned = cleanArtistAndTitle(it.rawTitle, it.rawChannel);
          const durationSec = durations.get(it.videoId) || 0;
          return {
            id: `yt-${it.videoId}`,
            number: idx + 1,
            title: cleaned.title || it.rawTitle,
            artist: cleaned.artist || it.rawChannel || 'YouTube',
            album: pl.title,
            duration: formatSecToDuration(durationSec),
            durationSec,
            dateAdded: it.dateAdded,
            source: 'YT' as const,
            sourceLabel: 'YouTube',
            sourceId: it.videoId,
            artworkUrl: it.artworkUrl || `https://i.ytimg.com/vi/${it.videoId}/hqdefault.jpg`,
            iconName: 'Youtube',
            gradientFrom: '#ef4444',
            gradientTo: '#991b1b',
          };
        }),
      }));

      this.emitProgress(sender, {
        platform: 'youtube',
        current: 100,
        total: 100,
        message: 'YouTube sync complete!',
      });

      return { success: true, playlists: resultPlaylists };
    } catch (err: any) {
      console.error('[CloudSync] YouTube OAuth sync failed:', err);
      return { success: false, playlists: [], error: err?.message || 'YouTube sync failed' };
    }
  }

  private async syncYouTube(
    sender?: WebContents
  ): Promise<{ success: boolean; playlists: SyncedPlaylist[]; error?: string }> {
    if (authService.getYoutubeAccessToken() || authService.getYoutubeRefreshToken()) {
      return await this.syncYouTubeOAuth(sender);
    }

    const cookie = authService.getYoutubeCookie();
    if (!cookie) {
      return { success: false, playlists: [], error: 'YouTube account is not connected.' };
    }

    try {
      this.emitProgress(sender, {
        platform: 'youtube',
        current: 0,
        total: 100,
        message: 'Connecting to YouTube Music library...',
      });

      const yt = await getInnertube();
      const user = authService.getSession().youtube?.username || 'You';
      const resultPlaylists: SyncedPlaylist[] = [];

      // Fetch User Custom Playlists only (no Liked Songs)
      this.emitProgress(sender, {
        platform: 'youtube',
        current: 40,
        total: 100,
        message: 'Fetching user playlists...',
      });

      try {
        const candidatePlaylists: Array<{ id: string; title: string; artworkUrl?: string }> = [];
        const seenIds = new Set<string>();

        // Recursive walker to extract any playlists from YouTube/YTMusic browse responses
        const extractFromResponse = (data: any) => {
          function walk(obj: any) {
            if (!obj || typeof obj !== 'object') return;

            if (obj.musicTwoRowItemRenderer) {
              const item = obj.musicTwoRowItemRenderer;
              const bId =
                item.navigationEndpoint?.browseEndpoint?.browseId ||
                item.onTap?.browseEndpoint?.browseId ||
                item.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.playlistId;
              const cleanId = bId ? bId.replace(/^VL/, '') : '';
              if (cleanId && (cleanId.startsWith('PL') || cleanId.startsWith('RDCLAK') || cleanId.startsWith('OLAK'))) {
                const title =
                  item.title?.runs?.[0]?.text ||
                  (typeof item.title === 'string' ? item.title : 'Playlist');
                const thumbs = item.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
                const artworkUrl = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : undefined;
                if (!seenIds.has(cleanId)) {
                  seenIds.add(cleanId);
                  candidatePlaylists.push({ id: cleanId, title, artworkUrl });
                }
              }
            }

            if (obj.gridPlaylistRenderer || obj.playlistRenderer) {
              const pl = obj.gridPlaylistRenderer || obj.playlistRenderer;
              const cleanId = pl.playlistId ? pl.playlistId.replace(/^VL/, '') : '';
              if (cleanId && !seenIds.has(cleanId)) {
                seenIds.add(cleanId);
                const title =
                  pl.title?.runs?.[0]?.text ||
                  pl.title?.simpleText ||
                  (typeof pl.title === 'string' ? pl.title : 'Playlist');
                const thumbs = pl.thumbnail?.thumbnails || [];
                const artworkUrl = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : undefined;
                candidatePlaylists.push({ id: cleanId, title, artworkUrl });
              }
            }

            if (Array.isArray(obj)) {
              for (const el of obj) walk(el);
            } else {
              for (const k of Object.keys(obj)) walk(obj[k]);
            }
          }
          walk(data);
        };

        // Query YouTube Music library landing and liked playlists
        for (const browseId of ['FEmusic_liked_playlists', 'FEmusic_library_landing']) {
          try {
            const res = await yt.actions.execute('/browse', { browseId, client: 'YTMUSIC' });
            if (res?.data) {
              extractFromResponse(res.data);
            }
          } catch (bErr) {
            console.warn(`[CloudSync] Browse ${browseId} error:`, bErr);
          }
        }

        // Fallback: Query standard YouTube library (FElibrary)
        if (candidatePlaylists.length === 0) {
          try {
            const res = await yt.actions.execute('/browse', { browseId: 'FElibrary' });
            if (res?.data) {
              extractFromResponse(res.data);
            }
          } catch (fErr) {
            console.warn('[CloudSync] Browse FElibrary error:', fErr);
          }
        }

        const maxSync = Math.min(candidatePlaylists.length, 15);

        for (let i = 0; i < maxSync; i++) {
          const pl = candidatePlaylists[i];
          const plId = pl.id;
          if (!plId) continue;

          const progressVal = 40 + Math.round(((i + 1) / maxSync) * 55);
          this.emitProgress(sender, {
            platform: 'youtube',
            current: progressVal,
            total: 100,
            message: `Syncing playlist "${pl.title || 'Playlist'}"...`,
          });

          try {
            const tracksData = await innertubeService.getPlaylistTracks(plId);
            if (tracksData && tracksData.tracks.length > 0) {
              const formattedTracks = tracksData.tracks.map((t, idx) => ({
                id: `yt-sync-${plId}-${t.id || idx}`,
                number: idx + 1,
                title: t.title,
                artist: t.artist,
                album: tracksData.title || pl.title || 'Playlist',
                duration: t.duration,
                durationSec: t.durationSec,
                dateAdded: new Date().toISOString(),
                source: 'YT' as const,
                sourceLabel: 'YouTube Music',
                sourceId: t.sourceId || t.id,
                artworkUrl: t.artworkUrl,
                iconName: 'music',
                gradientFrom: '#7C3AED',
                gradientTo: '#4C1D95',
              }));

              resultPlaylists.push({
                id: `pl-yt-${plId}`,
                title: tracksData.title || pl.title || 'YouTube Playlist',
                creator: tracksData.author || user,
                artworkUrl: tracksData.artworkUrl || pl.artworkUrl,
                iconName: 'music',
                gradientFrom: '#7C3AED',
                gradientTo: '#4C1D95',
                isSynced: true,
                syncSource: 'youtube',
                tracks: formattedTracks,
              });
            }
          } catch (itemErr) {
            console.warn(`[CloudSync] Failed to sync playlist ${plId}:`, itemErr);
          }
        }
      } catch (feedErr) {
        console.warn('[CloudSync] Failed to fetch playlists feed:', feedErr);
      }

      this.emitProgress(sender, {
        platform: 'youtube',
        current: 100,
        total: 100,
        message: `Synchronization complete! Imported ${resultPlaylists.length} playlists.`,
      });

      return { success: true, playlists: resultPlaylists };
    } catch (err: any) {
      console.error('[CloudSync] YouTube sync failed:', err);
      return { success: false, playlists: [], error: err?.message || 'Failed to sync YouTube library' };
    }
  }

  private async syncSoundCloud(
    sender?: WebContents
  ): Promise<{ success: boolean; playlists: SyncedPlaylist[]; error?: string }> {
    const token = authService.getSoundcloudToken();
    const cookie = authService.getSoundcloudCookie();
    const user = authService.getSession().soundcloud?.username || 'SoundCloud User';
    const clientId = 'y7xP5e50k2cT7Uo3n30zG6jPffV4d00B';

    try {
      this.emitProgress(sender, {
        platform: 'soundcloud',
        current: 10,
        total: 100,
        message: 'Connecting to SoundCloud...',
      });

      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      };
      if (token) {
        headers['Authorization'] = `OAuth ${token}`;
      }
      if (cookie) {
        headers['Cookie'] = cookie;
      }

      const resultPlaylists: SyncedPlaylist[] = [];

      // Fetch User Custom Playlists only (no Liked Tracks)
      this.emitProgress(sender, {
        platform: 'soundcloud',
        current: 60,
        total: 100,
        message: 'Fetching SoundCloud playlists...',
      });

      try {
        const plRes = await fetch(
          `https://api-v2.soundcloud.com/me/playlists?client_id=${clientId}&limit=20`,
          { headers }
        );

        if (plRes.ok) {
          const plData = await plRes.json();
          const collections: any[] = plData.collection || plData || [];

          for (let i = 0; i < collections.length; i++) {
            const pl = collections[i];
            const rawTracks: any[] = pl.tracks || [];
            const validTracks = rawTracks.filter((t) => t && t.id);

            const tracks = validTracks.map((t: any, idx: number) => {
              const durSec = Math.round((t.duration || 0) / 1000);
              const title = (t.title || 'Untitled').trim();
              const artist = (t.user?.username || 'SoundCloud Artist').trim();
              const rawArt = t.artwork_url || t.user?.avatar_url || pl.artwork_url || '';
              const artworkUrl = rawArt ? rawArt.replace('-large.', '-t500x500.') : undefined;

              return {
                id: `sc-sync-${pl.id}-${t.id || idx}`,
                number: idx + 1,
                title,
                artist,
                album: pl.title || 'Playlist',
                duration: scResolver.formatDuration(durSec),
                durationSec: durSec,
                dateAdded: new Date().toISOString(),
                source: 'SC' as const,
                sourceLabel: 'SoundCloud',
                sourceId: String(t.id),
                artworkUrl,
                iconName: 'radio',
                gradientFrom: '#EA580C',
                gradientTo: '#C2410C',
              };
            });

            if (tracks.length > 0) {
              const plArt = (pl.artwork_url || tracks[0]?.artworkUrl || '').replace('-large.', '-t500x500.');
              resultPlaylists.push({
                id: `pl-sc-${pl.id}`,
                title: pl.title || 'SoundCloud Playlist',
                creator: pl.user?.username || user,
                artworkUrl: plArt || undefined,
                iconName: 'radio',
                gradientFrom: '#EA580C',
                gradientTo: '#C2410C',
                isSynced: true,
                syncSource: 'soundcloud',
                tracks,
              });
            }
          }
        }
      } catch (plErr) {
        console.warn('[CloudSync] SoundCloud playlists fetch error:', plErr);
      }

      this.emitProgress(sender, {
        platform: 'soundcloud',
        current: 100,
        total: 100,
        message: `Synchronization complete! Imported ${resultPlaylists.length} playlists.`,
      });

      return { success: true, playlists: resultPlaylists };
    } catch (err: any) {
      console.error('[CloudSync] SoundCloud sync failed:', err);
      return { success: false, playlists: [], error: err?.message || 'Failed to sync SoundCloud library' };
    }
  }

  public async addTrackToCloudPlaylist(
    platform: 'youtube' | 'soundcloud',
    playlistId: string,
    track: { id: string; sourceId?: string; title?: string; artist?: string; source?: string }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (platform === 'youtube') {
        const cleanPlId = playlistId.replace(/^pl-yt-/, '').replace(/^VL/, '');
        const rawId = track.sourceId || track.id || '';
        const match = rawId.match(/([a-zA-Z0-9_-]{11})$/);
        const vId = match ? match[1] : rawId.replace(/^yt-/, '');

        if (!vId || vId.length !== 11) {
          return { success: false, error: 'Invalid YouTube video ID' };
        }

        const yt = await getInnertube();
        try {
          const res = await yt.actions.execute('/browse/edit_playlist', {
            playlistId: cleanPlId,
            actions: [
              {
                action: 'ACTION_ADD_VIDEO',
                addedVideoId: vId,
              },
            ],
            client: 'YTMUSIC',
          });
          if (res.status_code === 200) {
            console.log(`[CloudSync] Successfully added video ${vId} to YouTube playlist ${cleanPlId}`);
            return { success: true };
          }
        } catch (ytmErr) {
          console.warn('[CloudSync] YTMUSIC add endpoint error, trying fallback:', ytmErr);
        }

        await yt.playlist.addVideos(cleanPlId, [vId]);
        return { success: true };
      } else if (platform === 'soundcloud') {
        const cleanPlId = playlistId.replace(/^pl-sc-/, '');
        const token = authService.getSoundcloudToken();
        const cookie = authService.getSoundcloudCookie();
        const clientId = 'y7xP5e50k2cT7Uo3n30zG6jPffV4d00B';
        const headers: Record<string, string> = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: 'https://soundcloud.com/',
        };
        if (token) headers['Authorization'] = `OAuth ${token}`;
        if (cookie) headers['Cookie'] = cookie;

        const curRes = await fetch(`https://api-v2.soundcloud.com/playlists/${cleanPlId}?client_id=${clientId}`, { headers });
        if (!curRes.ok) throw new Error(`Failed to load SoundCloud playlist: ${curRes.status}`);
        const curData: any = await curRes.json();
        const existingTrackIds: number[] = (curData.tracks || [])
          .map((t: any) => Number(t.id || t))
          .filter((n: number) => !isNaN(n) && n > 0);

        const rawScId = track.sourceId || track.id || '';
        const numId = Number(rawScId.replace(/^sc-/, ''));
        if (!isNaN(numId) && !existingTrackIds.includes(numId)) {
          existingTrackIds.push(numId);
        }

        const updateRes = await fetch(`https://api-v2.soundcloud.com/playlists/${cleanPlId}?client_id=${clientId}`, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ playlist: { tracks: existingTrackIds } }),
        });
        if (!updateRes.ok) throw new Error(`SoundCloud update failed with status ${updateRes.status}`);
        return { success: true };
      }
      return { success: false, error: 'Unsupported cloud platform' };
    } catch (err: any) {
      console.warn(`[CloudSync] addTrackToCloudPlaylist error (${platform}):`, err?.message || err);
      return { success: false, error: err?.message || 'Failed to add track to cloud playlist' };
    }
  }

  public async removeTrackFromCloudPlaylist(
    platform: 'youtube' | 'soundcloud',
    playlistId: string,
    trackId: string,
    sourceId?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (platform === 'youtube') {
        const cleanPlId = playlistId.replace(/^pl-yt-/, '').replace(/^VL/, '');
        let vId = sourceId;
        if (!vId) {
          if (trackId.startsWith(`yt-sync-${cleanPlId}-`)) {
            vId = trackId.slice(`yt-sync-${cleanPlId}-`.length);
          } else if (trackId.startsWith('yt-')) {
            vId = trackId.slice(3);
          } else {
            const match = trackId.match(/([a-zA-Z0-9_-]{11})$/);
            vId = match ? match[1] : trackId;
          }
        }

        if (!vId) {
          return { success: false, error: 'Invalid YouTube video ID' };
        }

        const yt = await getInnertube();

        // 1. Locate setVideoId via YouTube Music playlist
        let setVideoId: string | null = null;
        try {
          const pl = await yt.music.getPlaylist(cleanPlId);
          const allItems: any[] = [...((pl.items as any[]) || [])];
          let plPage = pl;
          let pages = 0;
          while (plPage && (plPage as any).has_continuation && pages < 20) {
            try {
              plPage = await (plPage as any).getContinuation();
              if (plPage?.items && Array.isArray(plPage.items)) {
                allItems.push(...plPage.items);
              }
            } catch {
              break;
            }
            pages++;
          }

          const targetItem = allItems.find((it: any) => {
            if (it.id === vId) return true;
            if (it.endpoint?.payload?.videoId === vId) return true;
            return false;
          });

          if (targetItem?.menu?.items) {
            for (const m of targetItem.menu.items) {
              if (m.endpoint?.payload?.actions) {
                for (const act of m.endpoint.payload.actions) {
                  if (act.action === 'ACTION_REMOVE_VIDEO' && act.setVideoId) {
                    setVideoId = act.setVideoId;
                    break;
                  }
                }
              }
              if (setVideoId) break;
            }
          }

          if (!setVideoId && targetItem) {
            function walk(o: any) {
              if (setVideoId || !o || typeof o !== 'object') return;
              if (typeof o.setVideoId === 'string' && o.setVideoId) {
                setVideoId = o.setVideoId;
                return;
              }
              if (Array.isArray(o)) {
                for (const el of o) walk(el);
              } else {
                for (const k of Object.keys(o)) walk(o[k]);
              }
            }
            walk(targetItem);
          }
        } catch (mErr) {
          console.warn('[CloudSync] yt.music.getPlaylist error during removal:', mErr);
        }

        // 2. If setVideoId found, call official YouTube Music edit_playlist endpoint
        if (setVideoId) {
          const removeRes = await yt.actions.execute('/browse/edit_playlist', {
            playlistId: cleanPlId,
            actions: [
              {
                action: 'ACTION_REMOVE_VIDEO',
                setVideoId,
                removedVideoId: vId,
              },
            ],
            client: 'YTMUSIC',
          });
          if (removeRes.status_code === 200) {
            console.log(`[CloudSync] Successfully removed video ${vId} (setVideoId: ${setVideoId}) from YouTube playlist ${cleanPlId}`);
            return { success: true };
          }
        }

        // 3. Fallback: try standard Innertube removeVideos
        try {
          await yt.playlist.removeVideos(cleanPlId, [vId]);
          console.log(`[CloudSync] Removed video ${vId} via fallback removeVideos`);
          return { success: true };
        } catch (fallbackErr: any) {
          console.warn('[CloudSync] Fallback removeVideos failed:', fallbackErr?.message || fallbackErr);
        }

        return { success: false, error: 'Could not find video in remote YouTube playlist to remove' };
      } else if (platform === 'soundcloud') {
        const cleanPlId = playlistId.replace(/^pl-sc-/, '');
        const token = authService.getSoundcloudToken();
        const cookie = authService.getSoundcloudCookie();
        const clientId = 'y7xP5e50k2cT7Uo3n30zG6jPffV4d00B';
        const headers: Record<string, string> = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: 'https://soundcloud.com/',
        };
        if (token) headers['Authorization'] = `OAuth ${token}`;
        if (cookie) headers['Cookie'] = cookie;

        const curRes = await fetch(`https://api-v2.soundcloud.com/playlists/${cleanPlId}?client_id=${clientId}`, { headers });
        if (!curRes.ok) throw new Error(`Failed to load SoundCloud playlist: ${curRes.status}`);
        const curData: any = await curRes.json();
        const rawId = sourceId || trackId;
        const targetNum = Number(rawId.replace(/^sc-/, ''));
        const remainingTrackIds = (curData.tracks || [])
          .map((t: any) => Number(t.id || t))
          .filter((n: number) => !isNaN(n) && n > 0 && n !== targetNum);

        const updateRes = await fetch(`https://api-v2.soundcloud.com/playlists/${cleanPlId}?client_id=${clientId}`, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ playlist: { tracks: remainingTrackIds } }),
        });
        if (!updateRes.ok) throw new Error(`SoundCloud update failed with status ${updateRes.status}`);
        return { success: true };
      }
      return { success: false, error: 'Unsupported cloud platform' };
    } catch (err: any) {
      console.warn(`[CloudSync] removeTrackFromCloudPlaylist error (${platform}):`, err?.message || err);
      return { success: false, error: err?.message || 'Failed to remove track from cloud playlist' };
    }
  }
  private static readonly SPOTIFY_PF_FALLBACK_HASHES: Record<string, string> = {
    profileAttributes: '08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0',
    libraryV3: '83c39c86ce0bd2f045ba068154ef1bf7a75483951fa1c7f1bf28a77b9540f38c',
    fetchPlaylist: '9d10e82a075b6d371a5a8161fc8b1b802ca55971d52bb79d127a0251a432c57e',
    fetchLibraryTracks: '087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
  };

  private async querySpotifyPathfinder(
    bearer: string,
    clientToken: string,
    operationName: string,
    variables: Record<string, unknown>,
    capturedHashes?: Map<string, string>
  ): Promise<any | null> {
    const sha256Hash =
      capturedHashes?.get(operationName) || CloudSyncService.SPOTIFY_PF_FALLBACK_HASHES[operationName];
    if (!sha256Hash) return null;

    const res = await electronFetch('https://api-partner.spotify.com/pathfinder/v2/query', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearer}`,
        'client-token': clientToken,
        'Content-Type': 'application/json',
        'app-platform': 'WebPlayer',
      },
      body: JSON.stringify({
        operationName,
        variables,
        extensions: { persistedQuery: { version: 1, sha256Hash } },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  }

  private async refreshSpotifySessionViaHiddenWindow(
    spDc: string
  ): Promise<{ bearer: string; clientToken: string; hashes: Map<string, string> } | null> {
    return await new Promise((resolve) => {
      let settled = false;
      let win: BrowserWindow | null = null;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const authSess = electronSession.fromPartition('persist:otofy-auth');
      let bearer = '';
      let clientToken = '';
      const hashes = new Map<string, string>();

      const finish = (
        result: { bearer: string; clientToken: string; hashes: Map<string, string> } | null
      ) => {
        if (settled) return;
        settled = true;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        try {
          authSess.webRequest.onBeforeRequest(null);
          authSess.webRequest.onBeforeSendHeaders(null);
        } catch {}
        try {
          if (win && !win.isDestroyed()) win.destroy();
        } catch {}
        resolve(result);
      };

      const start = async () => {
        try {
          const existingCookies = await authSess.cookies.get({ name: 'sp_dc' });
          if (!existingCookies.some((c) => c.value === spDc)) {
            await authSess.cookies.set({
              url: 'https://open.spotify.com',
              name: 'sp_dc',
              value: spDc,
              domain: '.spotify.com',
              path: '/',
              secure: true,
              httpOnly: true,
            });
          }

          authSess.webRequest.onBeforeRequest(
            { urls: ['*://api-partner.spotify.com/pathfinder/v2/query*'] },
            (details, callback) => {
              try {
                if (details.uploadData?.[0]?.bytes) {
                  const body = JSON.parse(details.uploadData[0].bytes.toString('utf8'));
                  if (body?.operationName && body?.extensions?.persistedQuery?.sha256Hash) {
                    hashes.set(body.operationName, body.extensions.persistedQuery.sha256Hash);
                  }
                }
              } catch {}
              callback({});
            }
          );

          authSess.webRequest.onBeforeSendHeaders(
            {
              urls: [
                '*://api-partner.spotify.com/*',
                '*://spclient.wg.spotify.com/*',
              ],
            },
            (details, callback) => {
              const authHeader =
                details.requestHeaders['Authorization'] || details.requestHeaders['authorization'];
              const ctHeader =
                details.requestHeaders['client-token'] || details.requestHeaders['Client-Token'];
              if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
                const tok = authHeader.slice(7).trim();
                if (tok.length > 40) bearer = tok;
              }
              if (typeof ctHeader === 'string' && ctHeader.trim().length > 20) {
                clientToken = ctHeader.trim();
              }
              if (bearer && clientToken && !settled) {
                // Verify token works on Pathfinder profileAttributes (logged-in check)
                const b = bearer;
                const ct = clientToken;
                void this.querySpotifyPathfinder(b, ct, 'profileAttributes', {}, hashes)
                  .then((prof) => {
                    const p = prof?.data?.me?.profile;
                    if (p) {
                      const displayName =
                        (typeof p.name === 'string' && p.name.trim()) ||
                        (typeof p.username === 'string' && p.username.trim()) ||
                        authService.getSession().spotify?.username;
                      authService.setSpotifyAuth(spDc, b, displayName, ct);
                      finish({ bearer: b, clientToken: ct, hashes });
                    }
                  })
                  .catch(() => {});
              }
              callback({ requestHeaders: details.requestHeaders });
            }
          );

          win = new BrowserWindow({
            width: 1000,
            height: 700,
            show: false,
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              partition: 'persist:otofy-auth',
            },
          });

          const rawUA = authSess.getUserAgent();
          const cleanUA = rawUA.replace(/Electron\/\S+\s?/, '').replace(/Otofy\/\S+\s?/, '');
          win.webContents.setUserAgent(cleanUA);

          timeoutHandle = setTimeout(() => {
            if (bearer && clientToken) {
              finish({ bearer, clientToken, hashes });
            } else {
              finish(null);
            }
          }, 15_000);
          win.on('closed', () => finish(null));
          await win.loadURL('https://open.spotify.com/');
        } catch {
          finish(null);
        }
      };

      void start();
    });
  }

  private async resolveSpotifyPathfinderSession(): Promise<{
    bearer: string;
    clientToken: string;
    hashes: Map<string, string>;
  } | null> {
    const existingBearer = authService.getSpotifyAccessToken();
    const existingClientToken = authService.getSpotifyClientToken();
    const spDc = authService.getSpotifySpDc();

    if (existingBearer && existingClientToken) {
      try {
        const prof = await this.querySpotifyPathfinder(
          existingBearer,
          existingClientToken,
          'profileAttributes',
          {}
        );
        if (prof?.data?.me?.profile) {
          return {
            bearer: existingBearer,
            clientToken: existingClientToken,
            hashes: new Map(),
          };
        }
      } catch {}
    }

    if (!spDc) return null;
    return await this.refreshSpotifySessionViaHiddenWindow(spDc);
  }

  private static pickSpotifyImage(sources?: Array<{ url?: string; width?: number }>): string | undefined {
    if (!Array.isArray(sources) || sources.length === 0) return undefined;
    const sorted = [...sources].sort((a, b) => (b.width || 0) - (a.width || 0));
    return sorted[0]?.url;
  }

  private async syncSpotify(
    sender?: WebContents
  ): Promise<{ success: boolean; playlists: SyncedPlaylist[]; error?: string }> {
    this.emitProgress(sender, {
      platform: 'spotify',
      current: 5,
      total: 100,
      message: 'Connecting to Spotify...',
    });

    const spSession = await this.resolveSpotifyPathfinderSession();
    if (!spSession) {
      return {
        success: false,
        playlists: [],
        error: 'Spotify session expired or not connected. Please sign in to Spotify again.',
      };
    }

    const { bearer, clientToken, hashes } = spSession;
    const resultPlaylists: SyncedPlaylist[] = [];
    const formatDur = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

    try {
      let username = authService.getSession().spotify?.username || 'Spotify User';
      try {
        const prof = await this.querySpotifyPathfinder(bearer, clientToken, 'profileAttributes', {}, hashes);
        const p = prof?.data?.me?.profile;
        if (p?.name) username = String(p.name);
        else if (p?.username) username = String(p.username);
      } catch {}

      // 1. Collect Liked Songs via Pathfinder fetchLibraryTracks (up to 500 most recent, with exact addedAt dates)
      this.emitProgress(sender, {
        platform: 'spotify',
        current: 12,
        total: 100,
        message: 'Fetching Spotify Liked Songs...',
      });

      const likedTracks: SyncedPlaylist['tracks'] = [];
      let likedOffset = 0;
      const LIKED_PAGE = 50;

      while (likedTracks.length < 500) {
        try {
          const data = await this.querySpotifyPathfinder(
            bearer,
            clientToken,
            'fetchLibraryTracks',
            { offset: likedOffset, limit: LIKED_PAGE },
            hashes
          );
          const page = data?.data?.me?.library?.tracks;
          const rows = Array.isArray(page?.items) ? page.items : [];
          if (rows.length === 0) break;

          for (const row of rows) {
            const tr = row?.track?.data;
            if (!tr || !tr.name) continue;
            const artists = Array.isArray(tr.artists?.items)
              ? tr.artists.items.map((a: any) => a?.profile?.name).filter(Boolean)
              : [];
            const durMs =
              Number(tr.duration?.totalMilliseconds) ||
              Number(tr.trackDuration?.totalMilliseconds) ||
              0;
            const durSec = Math.round(durMs / 1000);
            const rawUri = String(row?.track?._uri || tr.uri || '');
            const spId = rawUri.split(':').pop() || `${likedTracks.length}-${tr.name}`;
            likedTracks.push({
              id: `sp-${spId}`,
              number: likedTracks.length + 1,
              title: String(tr.name),
              artist: artists.join(', ') || 'Unknown Artist',
              album: String(tr.albumOfTrack?.name || 'Spotify Liked Songs'),
              duration: formatDur(durSec),
              durationSec: durSec,
              dateAdded: row?.addedAt?.isoString || new Date().toISOString(),
              source: 'YT',
              sourceLabel: 'YouTube Music',
              sourceId: '',
              artworkUrl: CloudSyncService.pickSpotifyImage(tr.albumOfTrack?.coverArt?.sources),
              iconName: 'music',
              gradientFrom: '#142347',
              gradientTo: '#0F172A',
              isLiked: true,
            });
          }

          likedOffset += rows.length;
          const totalCount = Number(page?.totalCount) || 0;
          if (rows.length < LIKED_PAGE || (totalCount > 0 && likedOffset >= totalCount)) break;
        } catch {
          break;
        }
      }

      if (likedTracks.length > 0) {
        resultPlaylists.push({
          id: 'pl-sp-liked',
          title: 'Spotify Liked Songs',
          creator: username,
          artworkUrl: likedTracks[0]?.artworkUrl,
          iconName: 'heart',
          gradientFrom: '#142347',
          gradientTo: '#0F172A',
          isSynced: false,
          syncSource: 'spotify',
          tracks: likedTracks,
        });
      }

      // 2. Collect User Playlists via Pathfinder libraryV3 (up to 40 playlists)
      this.emitProgress(sender, {
        platform: 'spotify',
        current: 30,
        total: 100,
        message: 'Loading your Spotify playlists...',
      });

      const rawPlaylists: Array<{ id: string; uri: string; title: string; creator: string; artworkUrl?: string }> = [];
      let plOffset = 0;
      while (rawPlaylists.length < 40) {
        try {
          const libData = await this.querySpotifyPathfinder(
            bearer,
            clientToken,
            'libraryV3',
            {
              filters: ['Playlists'],
              order: null,
              textFilter: '',
              features: ['LIKED_SONGS'],
              limit: 50,
              offset: plOffset,
              flatten: false,
              expandedFolders: [],
              folderUri: null,
              includeFoldersWhenFlattening: true,
            },
            hashes
          );
          const lib = libData?.data?.me?.libraryV3;
          const rows = Array.isArray(lib?.items) ? lib.items : [];
          if (rows.length === 0) break;

          for (const row of rows) {
            const uri = String(row?.item?._uri || '');
            const plData = row?.item?.data;
            if (!uri.startsWith('spotify:playlist:') || !plData?.name) continue;
            const id = uri.split(':').pop() || '';
            if (!id) continue;
            const imgSources = plData?.images?.items?.[0]?.sources;
            rawPlaylists.push({
              id,
              uri,
              title: String(plData.name),
              creator: String(plData.ownerV2?.data?.name || username),
              artworkUrl: CloudSyncService.pickSpotifyImage(imgSources),
            });
            if (rawPlaylists.length >= 40) break;
          }

          plOffset += rows.length;
          const totalCount = Number(lib?.totalCount) || 0;
          if (rows.length < 50 || (totalCount > 0 && plOffset >= totalCount)) break;
        } catch {
          break;
        }
      }

      // 3. Fetch tracks for each playlist via Pathfinder fetchPlaylist (parallel batches of 4, ~1-2s total)
      const BATCH_SIZE = 4;
      for (let i = 0; i < rawPlaylists.length; i += BATCH_SIZE) {
        const chunk = rawPlaylists.slice(i, i + BATCH_SIZE);
        const pct = 35 + Math.round((i / Math.max(1, rawPlaylists.length)) * 60);
        this.emitProgress(sender, {
          platform: 'spotify',
          current: pct,
          total: 100,
          message: `Importing playlists (${Math.min(i + chunk.length, rawPlaylists.length)}/${rawPlaylists.length})...`,
        });

        const fetched = await Promise.all(
          chunk.map(async (pl) => {
            const plTracks: SyncedPlaylist['tracks'] = [];
            let offset = 0;
            const PAGE = 100;
            let resolvedArtwork = pl.artworkUrl;

            while (plTracks.length < 300) {
              try {
                const plRes = await this.querySpotifyPathfinder(
                  bearer,
                  clientToken,
                  'fetchPlaylist',
                  {
                    uri: pl.uri,
                    offset,
                    limit: PAGE,
                    enableWatchFeedEntrypoint: false,
                  },
                  hashes
                );
                const pv2 = plRes?.data?.playlistV2;
                if (!resolvedArtwork) {
                  resolvedArtwork = CloudSyncService.pickSpotifyImage(pv2?.images?.items?.[0]?.sources);
                }
                const content = pv2?.content;
                const rows = Array.isArray(content?.items) ? content.items : [];
                if (rows.length === 0) break;

                for (const row of rows) {
                  const tr = row?.itemV2?.data;
                  if (!tr || tr.__typename !== 'Track' || !tr.name) continue;
                  const artists = Array.isArray(tr.artists?.items)
                    ? tr.artists.items.map((a: any) => a?.profile?.name).filter(Boolean)
                    : [];
                  const durMs =
                    Number(tr.trackDuration?.totalMilliseconds) ||
                    Number(tr.duration?.totalMilliseconds) ||
                    0;
                  const durSec = Math.round(durMs / 1000);
                  const rawUri = String(tr.uri || '');
                  const spId = rawUri.split(':').pop() || `${pl.id}-${plTracks.length}`;
                  plTracks.push({
                    id: `sp-${spId}`,
                    number: plTracks.length + 1,
                    title: String(tr.name),
                    artist: artists.join(', ') || 'Unknown Artist',
                    album: String(tr.albumOfTrack?.name || pl.title),
                    duration: formatDur(durSec),
                    durationSec: durSec,
                    dateAdded: row?.addedAt?.isoString || new Date().toISOString(),
                    source: 'YT',
                    sourceLabel: 'YouTube Music',
                    sourceId: '',
                    artworkUrl:
                      CloudSyncService.pickSpotifyImage(tr.albumOfTrack?.coverArt?.sources) ||
                      resolvedArtwork,
                    iconName: 'music',
                    gradientFrom: '#142347',
                    gradientTo: '#0F172A',
                    isLiked: false,
                  });
                }

                offset += rows.length;
                const totalCount = Number(content?.totalCount) || 0;
                if (rows.length < PAGE || (totalCount > 0 && offset >= totalCount)) break;
              } catch {
                break;
              }
            }

            if (plTracks.length === 0) return null;
            return {
              id: `pl-sp-${pl.id}`,
              title: pl.title,
              creator: pl.creator,
              artworkUrl: resolvedArtwork || plTracks[0]?.artworkUrl,
              iconName: 'music',
              gradientFrom: '#142347',
              gradientTo: '#0F172A',
              isSynced: false,
              syncSource: 'spotify' as const,
              tracks: plTracks,
            };
          })
        );

        for (const item of fetched) {
          if (item) resultPlaylists.push(item);
        }
      }

      this.emitProgress(sender, {
        platform: 'spotify',
        current: 100,
        total: 100,
        message: `Imported ${resultPlaylists.length} Spotify playlists.`,
      });

      return { success: true, playlists: resultPlaylists };
    } catch (err: any) {
      console.error('[CloudSync] Spotify import error:', err);
      return {
        success: false,
        playlists: [],
        error: err?.message || 'Failed to import Spotify library.',
      };
    }
  }
}

export const cloudSyncService = new CloudSyncService();
export default cloudSyncService;
