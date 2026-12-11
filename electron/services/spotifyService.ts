import innertubeService, { extractThumbnailUrl, parseDurationToSec } from './innertubeService.js';
import { cleanArtistAndTitle, escapeRegexLiteral } from './trackParser.js';

export interface SpotifyTrackItem {
  title: string;
  artist: string;
  artists?: string[];
  durationMs: number;
  durationSec: number;
  previewUrl?: string;
  uri?: string;
}

export interface SpotifyPlaylistDetails {
  id: string;
  title: string;
  creator: string;
  artworkUrl?: string;
  trackCount: number;
  tracks: SpotifyTrackItem[];
}

export interface MatchedTrackResult {
  id: string;
  number: number;
  title: string;
  artist: string;
  artists?: string[];
  album: string;
  duration: string;
  durationSec: number;
  dateAdded: string;
  source: 'YT';
  sourceLabel: string;
  sourceId?: string;
  artworkUrl?: string;
  thumbnail?: string;
  iconName: string;
  gradientFrom: string;
  gradientTo: string;
  unresolved?: boolean;
  needsMatch?: boolean;
  alternatives?: Array<{
    id: string;
    title: string;
    artist: string;
    artists?: string[];
    duration: string;
    durationSec: number;
    sourceId: string;
    artworkUrl?: string;
    thumbnail?: string;
  }>;
  originalSpotifyPreview?: string;
}

export function parseSpotifyPlaylistId(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const clean = input.trim();

  // Match https://open.spotify.com/playlist/{id}
  const urlMatch = clean.match(/open\.spotify\.com\/(?:embed\/)?playlist\/([a-zA-Z0-9]+)/i);
  if (urlMatch && urlMatch[1]) return urlMatch[1];

  // Match spotify:playlist:{id}
  const uriMatch = clean.match(/spotify:playlist:([a-zA-Z0-9]+)/i);
  if (uriMatch && uriMatch[1]) return uriMatch[1];

  // Match raw 22-char ID
  if (/^[a-zA-Z0-9]{22}$/.test(clean)) return clean;

  return null;
}

const SEARCH_TIMEOUT_MS = 8000;
const FETCH_TIMEOUT_MS = 12000;
const MATCH_CONCURRENCY = 6;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

async function fetchSpotifyToken(playlistId: string): Promise<string | null> {
  try {
    const tokenRes = await withTimeout(
      fetch('https://open.spotify.com/embed/api/token', {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: `https://open.spotify.com/embed/playlist/${playlistId}`,
        },
      }),
      FETCH_TIMEOUT_MS,
      'Spotify token fetch'
    );
    if (tokenRes.ok) {
      const data = await tokenRes.json();
      return data.accessToken || null;
    }
  } catch {}
  return null;
}

async function fetchSpotifyPlaylistContentsGraphQL(
  playlistId: string,
  token: string,
  offset: number,
  limit: number = 100
): Promise<{ totalCount: number; items: SpotifyTrackItem[] }> {
  const sha = '86dde7b9d9356e2369414647cf6950cfed96e778e129cfdfc99aea6c1613b3b0';
  const url = `https://api-partner.spotify.com/pathfinder/v1/query?operationName=fetchPlaylistContents&variables=${encodeURIComponent(
    JSON.stringify({
      uri: `spotify:playlist:${playlistId}`,
      offset,
      limit,
    })
  )}&extensions=${encodeURIComponent(
    JSON.stringify({
      persistedQuery: { version: 1, sha256Hash: sha },
    })
  )}`;

  const res = await withTimeout(
    fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    }),
    FETCH_TIMEOUT_MS,
    `Spotify GraphQL page offset=${offset}`
  );

  if (!res.ok) {
    return { totalCount: 0, items: [] };
  }

  const json = await res.json();
  const content = json.data?.playlistV2?.content;
  const totalCount = content?.totalCount || 0;
  const rawItems: any[] = content?.items || [];
  const items: SpotifyTrackItem[] = [];

  for (const raw of rawItems) {
    const t = raw?.itemV2?.data;
    if (!t) continue;
    const dMs = t.trackDuration?.totalMilliseconds || 0;
    const durSec = Math.round(dMs / 1000);
    const artistsList = (t.artists?.items || [])
      .map((a: any) => a.profile?.name)
      .filter(Boolean);
    const artistStr = artistsList.join(', ') || 'Unknown Artist';

    items.push({
      title: t.name || 'Untitled',
      artist: artistStr,
      artists: artistsList.length > 0 ? artistsList : [artistStr],
      durationMs: dMs,
      durationSec: durSec,
      uri: t.uri,
    });
  }

  return { totalCount, items };
}

export async function inspectSpotifyPlaylist(urlOrId: string): Promise<SpotifyPlaylistDetails> {
  const playlistId = parseSpotifyPlaylistId(urlOrId);
  if (!playlistId) {
    throw new Error('Invalid Spotify playlist URL or ID.');
  }

  const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;
  const response = await withTimeout(
    fetch(embedUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    }),
    FETCH_TIMEOUT_MS,
    'Spotify embed fetch'
  );

  if (!response.ok) {
    throw new Error(`Failed to load Spotify playlist embed (${response.status} ${response.statusText})`);
  }

  const html = await response.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!nextDataMatch || !nextDataMatch[1]) {
    throw new Error('Could not parse Spotify playlist data.');
  }

  const data = JSON.parse(nextDataMatch[1]);
  const entity = data.props?.pageProps?.state?.data?.entity;
  if (!entity) {
    throw new Error('Spotify playlist not found or private.');
  }

  const title = entity.title || entity.name || 'Spotify Playlist';
  const creator = entity.subtitle || entity.authors?.[0]?.name || 'Spotify';
  const artworkUrl =
    entity.coverArt?.sources?.[0]?.url ||
    entity.visualIdentity?.image?.[2]?.url ||
    entity.visualIdentity?.image?.[1]?.url ||
    entity.visualIdentity?.image?.[0]?.url;

  const rawTracks: any[] = entity.trackList || [];
  const tracks: SpotifyTrackItem[] = rawTracks.map((t: any) => {
    const dMs = t.duration || 0;
    const durSec = Math.round(dMs / 1000);
    const rawA = t.subtitle || (Array.isArray(t.artists) ? t.artists.map((a: any) => a.name).join(', ') : '');
    const artistsList = Array.isArray(t.artists) && t.artists.length > 0
      ? t.artists.map((a: any) => (typeof a === 'string' ? a : a.name)).filter(Boolean)
      : (t.subtitle ? [t.subtitle] : ['Unknown Artist']);

    // Spotify metadata is clean and official: preserve title and artist as-is
    return {
      title: t.title || 'Untitled',
      artist: rawA || 'Unknown Artist',
      artists: artistsList,
      durationMs: dMs,
      durationSec: durSec,
      previewUrl: t.audioPreview?.url,
      uri: t.uri,
    };
  });

  // Fetch full contents via GraphQL when playlist has more tracks than initial embed
  try {
    const token = await fetchSpotifyToken(playlistId);
    if (token) {
      const firstPage = await fetchSpotifyPlaylistContentsGraphQL(playlistId, token, 0, 100);
      if (firstPage.totalCount > tracks.length) {
        const allGraphQLTracks: SpotifyTrackItem[] = [...firstPage.items];
        const total = firstPage.totalCount;
        const pageOffsets: number[] = [];
        for (let off = 100; off < total; off += 100) {
          pageOffsets.push(off);
        }

        const BATCH_SIZE = MATCH_CONCURRENCY;
        for (let i = 0; i < pageOffsets.length; i += BATCH_SIZE) {
          const batch = pageOffsets.slice(i, i + BATCH_SIZE);
          const batchResults = await Promise.allSettled(
            batch.map((offset) => fetchSpotifyPlaylistContentsGraphQL(playlistId, token, offset, 100))
          );
          for (const settled of batchResults) {
            if (settled.status === 'fulfilled') {
              allGraphQLTracks.push(...settled.value.items);
            } else {
              console.warn('[spotifyService] GraphQL page fetch failed:', settled.reason);
            }
          }
        }

        if (allGraphQLTracks.length > tracks.length) {
          tracks.length = 0;
          tracks.push(...allGraphQLTracks);
        }
      }
    }
  } catch (graphQLErr) {
    console.warn('[spotifyService] GraphQL pagination error:', graphQLErr);
  }

  return {
    id: playlistId,
    title,
    creator,
    artworkUrl,
    trackCount: tracks.length,
    tracks,
  };
}

async function matchSingleSpotifyTrack(
  yt: Awaited<ReturnType<typeof innertubeService.getInnertube>>,
  spTrack: SpotifyTrackItem,
  globalIndex: number,
  playlistTitle: string
): Promise<{ trackItem: MatchedTrackResult; isConfirmed: boolean }> {
  const query = `${spTrack.artist} - ${spTrack.title}`;
  const candidates: Array<{
    id: string;
    title: string;
    artist: string;
    artists?: string[];
    duration: string;
    durationSec: number;
    sourceId: string;
    artworkUrl?: string;
    thumbnail?: string;
  }> = [];

  try {
    const searchRes = await withTimeout(
      yt.music.search(query, { type: 'song' }),
      SEARCH_TIMEOUT_MS,
      `YouTube Music search "${query}"`
    );
    const shelf = searchRes.contents?.[0];
    const items: any[] = shelf && 'contents' in shelf ? (shelf.contents as any[]) : [];

    for (const item of items.slice(0, 5)) {
      const vId = item.id;
      if (!vId) continue;

      let candTitle = typeof item.title === 'string' ? item.title : item.title?.text || 'Untitled';
      let candArtist = '';
      let candArtists: string[] = [];
      if (Array.isArray(item.artists) && item.artists.length > 0) {
        candArtists = item.artists.map((a: any) => (typeof a === 'string' ? a : a.name)).filter(Boolean);
        candArtist = candArtists.join(', ');
      } else if (item.author?.name) {
        candArtist = item.author.name.replace(/\s*-\s*topic$/i, '').trim();
        candArtists = [candArtist];
      } else {
        candArtist = spTrack.artist;
        candArtists = spTrack.artists || [spTrack.artist];
      }

      candTitle = candTitle
        .replace(/\[\s*(copyright\s*free|no\s*copyright|ncs(\s*release)?|free(\s*download)?|official\s*(music\s*)?video|official\s*audio|lyrics|hd|4k|hq|audio|visualizer)\s*\]/gi, '')
        .replace(/\(\s*(copyright\s*free|no\s*copyright|ncs(\s*release)?|free(\s*download)?|official\s*(music\s*)?video|official\s*audio|lyrics|hd|4k|hq|audio|visualizer)\s*\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (candArtist) {
        try {
          const prefixRegex = new RegExp(`^${escapeRegexLiteral(candArtist)}\\s{0,}[-–—]\\s{0,}`, 'i');
          candTitle = candTitle.replace(prefixRegex, '').trim();
        } catch {}
      }

      const durStr = item.duration?.text || '0:00';
      const durSec = parseDurationToSec(durStr);
      const artwork = extractThumbnailUrl(item.thumbnails || item.thumbnail);

      candidates.push({
        id: `yt-${vId}`,
        title: candTitle,
        artist: candArtist,
        artists: candArtists,
        duration: durStr,
        durationSec: durSec,
        sourceId: vId,
        artworkUrl: artwork || `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
        thumbnail: artwork || `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
      });
    }
  } catch (err) {
    console.warn(`[SpotifyService] YouTube Music search failed for "${query}":`, err);
  }

  candidates.sort((a, b) => {
    const diffA = Math.abs(a.durationSec - spTrack.durationSec);
    const diffB = Math.abs(b.durationSec - spTrack.durationSec);
    return diffA - diffB;
  });

  const bestCandidate = candidates[0];
  const durationDiff = bestCandidate ? Math.abs(bestCandidate.durationSec - spTrack.durationSec) : 999;
  const isConfirmed = Boolean(bestCandidate && durationDiff <= 10);

  const trackItem: MatchedTrackResult = {
    id: isConfirmed ? `yt-${bestCandidate.sourceId}` : `sp-${Date.now()}-${globalIndex}-${Math.random().toString(36).slice(2, 6)}`,
    number: globalIndex + 1,
    title: spTrack.title,
    artist: spTrack.artist,
    artists: spTrack.artists || [spTrack.artist],
    album: playlistTitle || 'Spotify Import',
    duration: isConfirmed ? bestCandidate.duration : formatDuration(spTrack.durationSec),
    durationSec: isConfirmed ? bestCandidate.durationSec : spTrack.durationSec,
    dateAdded: new Date().toISOString(),
    source: 'YT',
    sourceLabel: 'YouTube Music',
    sourceId: isConfirmed ? bestCandidate.sourceId : bestCandidate?.sourceId,
    artworkUrl: bestCandidate?.artworkUrl,
    thumbnail: bestCandidate?.artworkUrl,
    iconName: 'music',
    gradientFrom: '#1E293B',
    gradientTo: '#142347',
    unresolved: !isConfirmed,
    needsMatch: !isConfirmed,
    alternatives: candidates.slice(0, 3),
    originalSpotifyPreview: spTrack.previewUrl,
  };

  return { trackItem, isConfirmed };
}

export async function matchSpotifyTracks(
  tracks: SpotifyTrackItem[],
  playlistTitle: string,
  onProgress?: (data: {
    current: number;
    total: number;
    matched: number;
    unresolved: number;
    currentTrackTitle: string;
  }) => void
): Promise<MatchedTrackResult[]> {
  const total = tracks.length;
  if (total === 0) {
    onProgress?.({
      current: 0,
      total: 0,
      matched: 0,
      unresolved: 0,
      currentTrackTitle: '',
    });
    return [];
  }

  const yt = await innertubeService.getInnertube();
  const results = new Array<MatchedTrackResult>(total);
  let matched = 0;
  let unresolved = 0;
  let completed = 0;
  let nextIndex = 0;
  let lastProgressEmitAt = 0;
  let lastTrackTitle = '';
  const workerCount = Math.min(MATCH_CONCURRENCY, total);

  const runWorker = async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= total) break;

      const spTrack = tracks[idx];
      let outcome: { trackItem: MatchedTrackResult; isConfirmed: boolean };
      try {
        outcome = await matchSingleSpotifyTrack(yt, spTrack, idx, playlistTitle);
      } catch (err) {
        console.warn(`[SpotifyService] Unexpected match error at index ${idx}:`, err);
        outcome = {
          isConfirmed: false,
          trackItem: {
            id: `sp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            number: idx + 1,
            title: spTrack.title,
            artist: spTrack.artist,
            artists: spTrack.artists || [spTrack.artist],
            album: playlistTitle || 'Spotify Import',
            duration: formatDuration(spTrack.durationSec),
            durationSec: spTrack.durationSec,
            dateAdded: new Date().toISOString(),
            source: 'YT',
            sourceLabel: 'YouTube Music',
            iconName: 'music',
            gradientFrom: '#1E293B',
            gradientTo: '#142347',
            unresolved: true,
            needsMatch: true,
            alternatives: [],
            originalSpotifyPreview: spTrack.previewUrl,
          },
        };
      }

      results[idx] = outcome.trackItem;
      if (outcome.isConfirmed) {
        matched++;
      } else {
        unresolved++;
      }
      completed++;
      lastTrackTitle = outcome.trackItem.title;

      if (onProgress && completed < total) {
        const now = Date.now();
        if (now - lastProgressEmitAt >= 180) {
          lastProgressEmitAt = now;
          onProgress({
            current: completed,
            total,
            matched,
            unresolved,
            currentTrackTitle: lastTrackTitle,
          });
        }
      }

      // Gentle pacing pause to protect against YouTube WAF / bot challenges
      if (nextIndex < total) {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
  };

  await Promise.allSettled(Array.from({ length: workerCount }, () => runWorker()));

  if (onProgress) {
    onProgress({
      current: total,
      total,
      matched,
      unresolved,
      currentTrackTitle: lastTrackTitle || tracks[total - 1]?.title || '',
    });
  }

  return results;
}

export default {
  parseSpotifyPlaylistId,
  inspectSpotifyPlaylist,
  matchSpotifyTracks,
};
