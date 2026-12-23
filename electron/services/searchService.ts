import innertubeService, { parseSubscriberCount, getCanonicalArtistMapping } from './innertubeService.js';
import scResolver from './scResolver.js';
import { cleanArtistAndTitle } from './trackParser.js';
import { detectMusicUrl } from './urlDetector.js';
import { LRUCache } from './lruCache.js';

export interface SearchResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: string;
  durationSec: number;
  source: 'YT' | 'SC';
  sourceLabel: string;
  artworkUrl?: string;
  sourceId: string;
  releaseDate?: string;
  releaseYear?: string;
  artistBrowseId?: string;
  artists?: string[];
  artistBrowseIds?: Record<string, string>;
  artistUrl?: string;
  albumBrowseId?: string;
  externalUrl?: string;
  views?: number;
  playbackCount?: number;
  rawTitle?: string;
  ytContentType?: 'song' | 'video';
}

export type SearchFilterMode = 'clean' | 'raw';
export type SearchResolvedType = 'track' | 'playlist' | 'artist' | 'search';

export interface SearchPlaylistResult {
  id: string;
  title: string;
  creator: string;
  songCount?: number;
  artworkUrl?: string;
  source: 'YT' | 'SC';
  sourceLabel: string;
}

export interface UnifiedSearchResponse {
  artistCard?: {
    name: string;
    avatarUrl?: string;
    subtitle?: string;
    browseId?: string;
    externalUrl?: string;
    source?: 'YT' | 'SC';
  };
  playlistCard?: SearchPlaylistResult;
  resolvedType?: SearchResolvedType;
  results: SearchResult[];
}

const SOURCE_TIMEOUT_MS = 2800;
const URL_RESOLVE_TIMEOUT_MS = 5000;

const searchServiceCache = new LRUCache<UnifiedSearchResponse>({
  maxEntries: 80,
  defaultTtlMs: 5 * 60 * 1000,
});

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

const BYPASSABLE_MODIFIERS: Array<{ key: string; pattern: RegExp; stripInClean: boolean }> = [
  { key: 'slowed', pattern: /\bslowed\b/i, stripInClean: true },
  { key: 'reverb', pattern: /\breverb\b/i, stripInClean: true },
  { key: 'sped_up', pattern: /\bsped[\s-]*up\b|\bspeed[\s-]*up\b/i, stripInClean: true },
  { key: 'nightcore', pattern: /\bnightcore\b/i, stripInClean: true },
  { key: 'tiktok', pattern: /\btik[\s-]*tok\b/i, stripInClean: true },
  { key: '8d', pattern: /\b8d(?:\s+audio)?\b/i, stripInClean: true },
  { key: 'bass_boosted', pattern: /\bbass[\s-]*boost(?:ed)?\b/i, stripInClean: true },
  { key: 'mashup', pattern: /\bmashup\b/i, stripInClean: true },
  { key: 'bootleg', pattern: /\bbootleg\b/i, stripInClean: true },
  { key: 'karaoke', pattern: /\bkaraoke\b/i, stripInClean: true },
  { key: 'reaction', pattern: /\breaction\b|\bfirst\s+time\s+hearing\b/i, stripInClean: true },
  { key: 'remix', pattern: /\bremix\b/i, stripInClean: false },
  { key: 'edit', pattern: /\bedit\b/i, stripInClean: false },
  { key: 'instrumental', pattern: /\binstrumental\b/i, stripInClean: false },
  { key: 'acoustic', pattern: /\bacoustic\b/i, stripInClean: false },
  { key: 'cover', pattern: /\bcover\b/i, stripInClean: false },
  { key: 'live', pattern: /\blive(?:\s+(?:version|performance|session|at))?\b/i, stripInClean: false },
];

const REUPLOAD_SPAM_PATTERN =
  /\b(reupload|re-upload|fan[\s-]*upload|type[\s-]*beat|free[\s-]*beat|1\s*hour|10\s*hours?|hour\s*loop|full\s*album|megamix|continuous\s*mix|pitched\s*(?:up|down))\b/i;

const LYRIC_VIDEO_PATTERN =
  /\blyrics?\s*(?:video|on\s*screen)?\b|\bwith\s*lyrics\b|\bcolor\s*coded\s*lyrics\b/i;

const QUERY_REQUESTS_LYRICS_PATTERN = /\blyrics?\b/i;

const STOP_QUERY_TOKENS = new Set([
  'ft',
  'feat',
  'featuring',
  'vs',
  'x',
  'and',
  'official',
  'audio',
  'video',
]);

const INVALID_MATCH_ARTISTS = new Set([
  'unknown artist',
  'unknown',
  'various artists',
  'youtube',
  'youtube music',
  'soundcloud',
  'untitled',
]);

function normalizeForTokenize(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/['’`]/g, '');
}

function tokenizeWords(text: string, dropStopTokens: boolean = true): string[] {
  const raw = normalizeForTokenize(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const keepShortTail = raw.length <= 2;
  const filtered = raw.filter((tok) => {
    if (dropStopTokens && STOP_QUERY_TOKENS.has(tok)) return false;
    return tok.length >= 2 || /^\d+$/.test(tok) || keepShortTail;
  });
  if (filtered.length > 0) return Array.from(new Set(filtered));
  const fallback = raw.filter((tok) => !dropStopTokens || !STOP_QUERY_TOKENS.has(tok));
  return Array.from(new Set(fallback));
}

interface ParsedSearchQuery {
  cleanQ: string;
  strippedQ: string;
  hasSeparator: boolean;
  artistPartClean: string;
  trackPartClean: string;
  artistPartTokens: string[];
  trackPartTokens: string[];
  allQueryTokens: string[];
}

function parseSearchQuery(query: string): ParsedSearchQuery {
  const trimmed = (query || '').trim();
  const cleanQ = trimmed.toLowerCase();
  const strippedQ = normalizeForTokenize(cleanQ).replace(/[^\p{L}\p{N}]/gu, '');

  const sepMatch = trimmed.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  let hasSeparator = false;
  let artistPartClean = '';
  let trackPartClean = '';
  let artistPartTokens: string[] = [];
  let trackPartTokens: string[] = [];

  if (sepMatch) {
    artistPartClean = sepMatch[1].trim().toLowerCase();
    trackPartClean = sepMatch[2].trim().toLowerCase();
    artistPartTokens = tokenizeWords(artistPartClean, true);
    trackPartTokens = tokenizeWords(trackPartClean, true);
    hasSeparator = artistPartTokens.length > 0 && trackPartTokens.length > 0;
  }

  const allQueryTokens = hasSeparator
    ? Array.from(new Set([...artistPartTokens, ...trackPartTokens]))
    : tokenizeWords(trimmed, true);

  return {
    cleanQ,
    strippedQ,
    hasSeparator,
    artistPartClean,
    trackPartClean,
    artistPartTokens,
    trackPartTokens,
    allQueryTokens,
  };
}

interface TrackRelevanceMetrics {
  realArtist: string;
  validArtistsList: string[];
  strippedCombined: string;
  matchedAllCount: number;
  tokenCoverage: number;
  titleCoverage: number;
  artistPartCoverage: number;
  artistPartInArtist: number;
  trackPartCoverage: number;
  trackPartInTitle: number;
}

function computeTrackRelevance(track: SearchResult, parsed: ParsedSearchQuery): TrackRelevanceMetrics {
  const rawArtistStr = (track.artist || '').trim();
  const realArtist = INVALID_MATCH_ARTISTS.has(rawArtistStr.toLowerCase()) ? '' : rawArtistStr;
  const validArtistsList = (track.artists || []).filter(
    (a) => a && !INVALID_MATCH_ARTISTS.has(a.trim().toLowerCase())
  );
  const artistMatchSource = [realArtist, ...validArtistsList].filter(Boolean).join(' ');

  const titleWords = tokenizeWords(track.title || '', false);
  const rawTitleWords = tokenizeWords(track.rawTitle || track.title || '', false);
  const artistWords = tokenizeWords(artistMatchSource, false);

  const titleTokenSet = new Set([...titleWords, ...rawTitleWords]);
  const artistTokenSet = new Set(artistWords);
  const combinedTokenSet = new Set([...titleWords, ...rawTitleWords, ...artistWords]);

  const strippedTitle = normalizeForTokenize(track.rawTitle || track.title || '').replace(/[^\p{L}\p{N}]/gu, '');
  const strippedCombined = normalizeForTokenize(`${track.rawTitle || track.title || ''} ${artistMatchSource}`).replace(
    /[^\p{L}\p{N}]/gu,
    ''
  );

  const isStrippedPhraseMatch = parsed.strippedQ.length >= 4 && strippedCombined.includes(parsed.strippedQ);
  const totalTokens = parsed.allQueryTokens.length;

  const matchedAllCount = isStrippedPhraseMatch
    ? totalTokens
    : parsed.allQueryTokens.filter((t) => combinedTokenSet.has(t)).length;
  const tokenCoverage = totalTokens > 0 ? matchedAllCount / totalTokens : 1;

  const isStrippedTitleMatch = parsed.strippedQ.length >= 4 && strippedTitle.includes(parsed.strippedQ);
  const matchedTitleCount = isStrippedTitleMatch
    ? totalTokens
    : parsed.allQueryTokens.filter((t) => titleTokenSet.has(t)).length;
  const titleCoverage = totalTokens > 0 ? matchedTitleCount / totalTokens : 1;

  let artistPartCoverage = 0;
  let artistPartInArtist = 0;
  let trackPartCoverage = 0;
  let trackPartInTitle = 0;

  if (parsed.hasSeparator) {
    const aLen = parsed.artistPartTokens.length;
    const tLen = parsed.trackPartTokens.length;
    artistPartCoverage = aLen > 0 ? parsed.artistPartTokens.filter((t) => combinedTokenSet.has(t)).length / aLen : 0;
    artistPartInArtist = aLen > 0 ? parsed.artistPartTokens.filter((t) => artistTokenSet.has(t)).length / aLen : 0;
    trackPartCoverage = tLen > 0 ? parsed.trackPartTokens.filter((t) => combinedTokenSet.has(t)).length / tLen : 0;
    trackPartInTitle = tLen > 0 ? parsed.trackPartTokens.filter((t) => titleTokenSet.has(t)).length / tLen : 0;
  }

  return {
    realArtist,
    validArtistsList,
    strippedCombined,
    matchedAllCount,
    tokenCoverage,
    titleCoverage,
    artistPartCoverage,
    artistPartInArtist,
    trackPartCoverage,
    trackPartInTitle,
  };
}

function getRequestedModifiers(query: string): Set<string> {
  const requested = new Set<string>();
  for (const mod of BYPASSABLE_MODIFIERS) {
    if (mod.pattern.test(query)) {
      requested.add(mod.key);
    }
  }
  // If user explicitly searched slowed or reverb, allow paired slowed+reverb tracks too
  if (requested.has('slowed')) requested.add('reverb');
  if (requested.has('reverb')) requested.add('slowed');
  if (requested.has('tiktok')) requested.add('sped_up');
  return requested;
}

async function searchGeneralYouTubeVideos(query: string): Promise<SearchResult[]> {
  try {
    const yt = await innertubeService.getInnertube();
    const res: any = await yt.search(query, { type: 'video' });
    const rawItems: any[] = res?.videos || res?.results || [];
    const mapped: SearchResult[] = [];
    for (const item of rawItems) {
      if (mapped.length >= 12) break;
      const vId = item?.id || item?.video_id;
      if (!vId || typeof vId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(vId)) continue;
      const durSec =
        typeof item?.duration?.seconds === 'number'
          ? item.duration.seconds
          : innertubeService.parseDurationToSec(item?.duration?.text);
      if (durSec <= 15 || durSec > 3600) continue;
      const mins = Math.floor(durSec / 60);
      const secs = Math.floor(durSec % 60);
      const rawTitle = (typeof item.title === 'string' ? item.title : item.title?.text) || 'Untitled';
      const rawAuthor = item.author?.name || item.author?.text || '';
      const { title, artist } = cleanArtistAndTitle(rawTitle, rawAuthor);
      const rawArt =
        item.best_thumbnail?.url ||
        item.thumbnails?.[0]?.url ||
        `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`;
      const rawViews = String(item.view_count?.text || item.short_view_count?.text || '');
      const viewsMatch = rawViews.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([KMB])?/i);
      let views: number | undefined;
      if (viewsMatch) {
        let num = parseFloat(viewsMatch[1]);
        const suf = (viewsMatch[2] || '').toUpperCase();
        if (suf === 'K') num *= 1_000;
        else if (suf === 'M') num *= 1_000_000;
        else if (suf === 'B') num *= 1_000_000_000;
        views = Math.round(num);
      }

      mapped.push({
        id: vId,
        title,
        rawTitle: rawTitle.trim() || 'Untitled',
        artist: artist || rawAuthor || 'YouTube',
        album: 'YouTube',
        duration: item?.duration?.text || `${mins}:${secs.toString().padStart(2, '0')}`,
        durationSec: durSec,
        source: 'YT',
        sourceLabel: 'YouTube',
        artworkUrl: rawArt,
        sourceId: vId,
        artistBrowseId: item.author?.id,
        externalUrl: `https://www.youtube.com/watch?v=${vId}`,
        views,
        ytContentType: 'video',
      });
    }
    return mapped;
  } catch {
    return [];
  }
}

function isExactArtistMatch(name: string, query: string): boolean {
  const cleanN = (name || '').trim().toLowerCase();
  const cleanQ = (query || '').trim().toLowerCase();
  if (cleanN === cleanQ) return true;
  const strippedN = cleanN.replace(/[^\p{L}\p{N}]/gu, '');
  const strippedQ = cleanQ.replace(/[^\p{L}\p{N}]/gu, '');
  if (strippedN.length > 0 && strippedN === strippedQ) return true;

  // Canonical aliases check (in-memory lookup, instant)
  const canonical = getCanonicalArtistMapping(query) || getCanonicalArtistMapping(name);
  if (canonical) {
    const norm = (s: string) => (s || '').toLowerCase().trim().replace(/[^\p{L}\p{N}]/gu, '');
    const nNorm = norm(name);
    const qNorm = norm(query);
    const cNorm = norm(canonical.canonicalName);
    if (nNorm === cNorm || qNorm === cNorm) return true;
    if (canonical.aliases.some((a) => norm(a) === nNorm || norm(a) === qNorm)) return true;
  }
  return false;
}

function shouldReplaceArtistCard(
  existing: UnifiedSearchResponse['artistCard'] | undefined,
  candidate: UnifiedSearchResponse['artistCard'] | undefined,
  query: string
): boolean {
  if (!candidate) return false;
  if (!existing) return true;

  const isExistingExact = isExactArtistMatch(existing.name, query);
  const isCandidateExact = isExactArtistMatch(candidate.name, query);

  // EXACT MATCH IMMUNITY RULE:
  // An exact match can NEVER be overwritten by a non-exact match!
  if (isExistingExact && !isCandidateExact) {
    return false;
  }
  if (!isExistingExact && isCandidateExact) {
    return true;
  }

  // If both are exact or neither is exact, prefer YouTube source over SoundCloud
  if (existing.source === 'YT' && candidate.source === 'SC') {
    return false;
  }
  if (candidate.source === 'YT' && existing.source === 'SC') {
    return true;
  }

  const existingSubs = parseSubscriberCount(existing.subtitle);
  const candidateSubs = parseSubscriberCount(candidate.subtitle);
  return candidateSubs > existingSubs;
}

async function searchAll(
  query: string,
  sourceFilter: 'ALL' | 'YT' | 'SC' = 'ALL',
  filterMode: SearchFilterMode = 'clean'
): Promise<UnifiedSearchResponse> {
  const cacheKey = `${sourceFilter}:${filterMode}:${query.trim().replace(/\s+/g, ' ').toLowerCase()}`;
  const cached = searchServiceCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // 0. Direct URL Detection & Resolution (bypasses fuzzy text search)
  const detected = detectMusicUrl(query);
  if (detected) {
    // 0a. YouTube Channel / Handle
    if (detected.type === 'yt_channel' || detected.type === 'yt_handle') {
      try {
        const targetId = detected.type === 'yt_channel' ? detected.channelId : detected.handle;
        const artistDetails = await withTimeout(innertubeService.getArtist(targetId), URL_RESOLVE_TIMEOUT_MS, null);
        if (artistDetails) {
          const artistCard: UnifiedSearchResponse['artistCard'] = {
            name: artistDetails.artist,
            avatarUrl: artistDetails.avatarUrl,
            subtitle: artistDetails.subscribers || 'Official YouTube Channel',
            browseId: artistDetails.channelId || artistDetails.browseId,
            externalUrl: artistDetails.externalUrl || detected.rawUrl,
            source: 'YT',
          };
          const results: SearchResult[] = (artistDetails.topTracks || []).map((t) => ({
            ...t,
            source: 'YT' as const,
            sourceLabel: 'YouTube Music',
          }));
          const resp: UnifiedSearchResponse = { artistCard, resolvedType: 'artist', results };
          searchServiceCache.set(cacheKey, resp);
          return resp;
        }
      } catch (err) {
        console.warn('[searchService] Direct YT channel resolution failed:', err);
      }
      return { artistCard: undefined, resolvedType: 'artist', results: [] };
    }

    // 0b. YouTube Playlist / Album
    if (detected.type === 'yt_playlist') {
      try {
        const isAlbumId = detected.playlistId.startsWith('OLAK') || detected.playlistId.startsWith('MPREb_');
        if (isAlbumId) {
          const albumDetails = await withTimeout(
            innertubeService.getAlbum(detected.playlistId),
            URL_RESOLVE_TIMEOUT_MS,
            null
          );
          if (albumDetails && albumDetails.tracks.length > 0) {
            const results: SearchResult[] = albumDetails.tracks.map((t) => ({
              ...t,
              source: 'YT' as const,
              sourceLabel: 'YouTube Music',
            }));
            const playlistCard: SearchPlaylistResult = {
              id: detected.playlistId,
              title: albumDetails.title,
              creator: albumDetails.artist || 'YouTube Music',
              songCount: results.length,
              artworkUrl: albumDetails.artworkUrl || results[0]?.artworkUrl,
              source: 'YT',
              sourceLabel: 'YouTube Music',
            };
            const resp: UnifiedSearchResponse = {
              artistCard: undefined,
              playlistCard,
              resolvedType: 'playlist',
              results,
            };
            searchServiceCache.set(cacheKey, resp);
            return resp;
          }
        } else {
          const plDetails = await withTimeout(
            innertubeService.getPlaylistTracks(detected.playlistId),
            URL_RESOLVE_TIMEOUT_MS,
            null
          );
          if (plDetails && plDetails.tracks.length > 0) {
            const results: SearchResult[] = plDetails.tracks.map((t) => ({
              ...t,
              source: 'YT' as const,
              sourceLabel: 'YouTube Music',
            }));
            const playlistCard: SearchPlaylistResult = {
              id: detected.playlistId,
              title: plDetails.title,
              creator: plDetails.author || 'YouTube Music',
              songCount: results.length,
              artworkUrl: plDetails.artworkUrl || results[0]?.artworkUrl,
              source: 'YT',
              sourceLabel: 'YouTube Music',
            };
            const resp: UnifiedSearchResponse = {
              artistCard: undefined,
              playlistCard,
              resolvedType: 'playlist',
              results,
            };
            searchServiceCache.set(cacheKey, resp);
            return resp;
          }
        }
      } catch (err) {
        console.warn('[searchService] Direct YT playlist resolution failed:', err);
      }
      return { artistCard: undefined, resolvedType: 'playlist', results: [] };
    }

    // 0c. YouTube Track / Video (DO NOT run text search)
    if (detected.type === 'yt_track') {
      try {
        const yt = await innertubeService.getInnertube();
        let info: any = await withTimeout(yt.getBasicInfo(detected.videoId), Math.max(URL_RESOLVE_TIMEOUT_MS, 6000), null);
        if (!info?.basic_info) {
          info = await withTimeout(yt.getInfo(detected.videoId), Math.max(URL_RESOLVE_TIMEOUT_MS, 6000), null);
        }
        if (info && info.basic_info) {
          const b = info.basic_info;
          const durSec = b.duration || 0;
          const mins = Math.floor(durSec / 60);
          const secs = durSec % 60;
          const durStr = `${mins}:${secs.toString().padStart(2, '0')}`;
          const rawArt = b.thumbnail?.[0]?.url || `https://i.ytimg.com/vi/${detected.videoId}/hqdefault.jpg`;
          const rawArtist = (b.author || '').replace(/\s*-\s*Topic$/i, '').trim();
          const { title, artist } = cleanArtistAndTitle(b.title || 'Untitled', rawArtist);

          const trackResult: SearchResult = {
            id: detected.videoId,
            title,
            artist: artist || rawArtist || 'YouTube',
            album: `${artist || rawArtist || 'YouTube'} Single`,
            duration: durStr,
            durationSec: durSec,
            source: 'YT',
            sourceLabel: 'YouTube Music',
            artworkUrl: rawArt,
            sourceId: detected.videoId,
            externalUrl: `https://music.youtube.com/watch?v=${detected.videoId}`,
            artistBrowseId: b.channel_id,
            artistUrl: b.channel_id ? `https://music.youtube.com/channel/${b.channel_id}` : undefined,
            views: typeof b.view_count === 'number' ? b.view_count : undefined,
          };
          const resp: UnifiedSearchResponse = {
            artistCard: undefined,
            resolvedType: 'track',
            results: [trackResult],
          };
          searchServiceCache.set(cacheKey, resp);
          return resp;
        }
      } catch (err) {
        console.warn('[searchService] Direct YT track resolution failed:', err);
      }

      // Fast oEmbed fallback so direct YouTube links still resolve cleanly when InnerTube getBasicInfo times out
      try {
        const oembedRes = await withTimeout(
          fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${detected.videoId}`)}&format=json`),
          4000,
          null
        );
        if (oembedRes && oembedRes.ok) {
          const oembed: any = await oembedRes.json();
          const rawArtist = String(oembed?.author_name || '').replace(/\s*-\s*Topic$/i, '').trim();
          const { title, artist } = cleanArtistAndTitle(String(oembed?.title || 'Untitled'), rawArtist);
          const trackResult: SearchResult = {
            id: detected.videoId,
            title,
            artist: artist || rawArtist || 'YouTube',
            album: `${artist || rawArtist || 'YouTube'} Single`,
            duration: '0:00',
            durationSec: 0,
            source: 'YT',
            sourceLabel: 'YouTube Music',
            artworkUrl: oembed?.thumbnail_url || `https://i.ytimg.com/vi/${detected.videoId}/hqdefault.jpg`,
            sourceId: detected.videoId,
            externalUrl: `https://music.youtube.com/watch?v=${detected.videoId}`,
          };
          const resp: UnifiedSearchResponse = {
            artistCard: undefined,
            resolvedType: 'track',
            results: [trackResult],
          };
          searchServiceCache.set(cacheKey, resp);
          return resp;
        }
      } catch {}

      return { artistCard: undefined, resolvedType: 'track', results: [] };
    }

    // 0d. SoundCloud URL (User, Playlist, or Track - DO NOT run text search)
    if (detected.type === 'sc_url') {
      try {
        let targetScUrl = detected.scUrl;
        if (/^https?:\/\/on\.soundcloud\.com\//i.test(targetScUrl)) {
          try {
            const redirectRes = await withTimeout(fetch(targetScUrl, { redirect: 'follow' }), 3000, null);
            if (redirectRes?.url && redirectRes.url.includes('soundcloud.com')) {
              targetScUrl = redirectRes.url;
            }
          } catch {}
        }

        const resolved = await withTimeout(scResolver.resolveUrl(targetScUrl), URL_RESOLVE_TIMEOUT_MS, null);
        if (resolved) {
          // User / Artist
          if (resolved.kind === 'user' || (resolved.username && !resolved.title)) {
            const userDetails = await withTimeout(scResolver.getArtistDetails(String(resolved.id)), URL_RESOLVE_TIMEOUT_MS, null);
            if (userDetails) {
              const artistCard: UnifiedSearchResponse['artistCard'] = {
                name: userDetails.artist,
                avatarUrl: userDetails.avatarUrl,
                subtitle: userDetails.subscribers || 'SoundCloud Artist',
                browseId: userDetails.browseId,
                externalUrl: userDetails.externalUrl || targetScUrl,
                source: 'SC',
              };
              const results: SearchResult[] = userDetails.topTracks.map((t) => ({
                ...t,
                source: 'SC' as const,
                sourceLabel: 'SoundCloud',
              }));
              const resp: UnifiedSearchResponse = { artistCard, resolvedType: 'artist', results };
              searchServiceCache.set(cacheKey, resp);
              return resp;
            }
          }

          // Playlist / Album
          if (resolved.kind === 'playlist' || Array.isArray(resolved.tracks)) {
            const albumData = await withTimeout(scResolver.getAlbum(String(resolved.id)), URL_RESOLVE_TIMEOUT_MS, null);
            if (albumData) {
              const results: SearchResult[] = albumData.tracks.map((t) => ({
                ...t,
                source: 'SC' as const,
                sourceLabel: 'SoundCloud',
              }));
              const playlistCard: SearchPlaylistResult = {
                id: String(resolved.id),
                title: albumData.title,
                creator: albumData.artist,
                songCount: results.length,
                artworkUrl: albumData.artworkUrl,
                source: 'SC',
                sourceLabel: 'SoundCloud',
              };
              const resp: UnifiedSearchResponse = {
                artistCard: undefined,
                playlistCard,
                resolvedType: 'playlist',
                results,
              };
              searchServiceCache.set(cacheKey, resp);
              return resp;
            }
          }

          // Track
          if (resolved.kind === 'track' || (resolved.id && (resolved.duration || resolved.title))) {
            const durSec = Math.round((resolved.duration || 0) / 1000);
            const rawArt = resolved.artwork_url || resolved.user?.avatar_url || '';
            const rawArtist =
              resolved.publisher_metadata?.artist ||
              resolved.publisher_metadata?.album_artist ||
              resolved.user?.username ||
              '';
            const { title, artist } = cleanArtistAndTitle(resolved.title || 'Untitled', rawArtist);

            const singleTrack: SearchResult = {
              id: String(resolved.id),
              title,
              artist,
              album: resolved.publisher_metadata?.album_title || '',
              duration: scResolver.formatDuration(durSec),
              durationSec: durSec,
              source: 'SC',
              sourceLabel: 'SoundCloud',
              artworkUrl: rawArt ? rawArt.replace('-large.', '-t500x500.') : undefined,
              sourceId: String(resolved.id),
              releaseDate: resolved.release_date || resolved.created_at,
              releaseYear: resolved.release_date ? new Date(resolved.release_date).getFullYear().toString() : undefined,
              artistBrowseId: resolved.user?.id ? String(resolved.user.id) : undefined,
              artistUrl: resolved.user?.permalink_url,
              externalUrl: resolved.permalink_url || targetScUrl,
              playbackCount: typeof resolved.playback_count === 'number' ? resolved.playback_count : undefined,
            };
            const resp: UnifiedSearchResponse = {
              artistCard: undefined,
              resolvedType: 'track',
              results: [singleTrack],
            };
            searchServiceCache.set(cacheKey, resp);
            return resp;
          }
        }
      } catch (err) {
        console.warn('[searchService] Direct SC URL resolution failed:', err);
      }
      return { artistCard: undefined, resolvedType: 'search', results: [] };
    }

    // 0e. Spotify Link
    if (detected.type === 'spotify_entity') {
      try {
        const oembedRes = await withTimeout(
          fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(detected.rawUrl)}`),
          SOURCE_TIMEOUT_MS,
          null
        );
        if (oembedRes && oembedRes.ok) {
          const oembedData: any = await oembedRes.json();
          const entityTitle = oembedData.title || '';
          if (entityTitle) {
            const queryClean = entityTitle.replace(/\s*-\s*song and lyrics by.*$/i, '').trim();
            if (queryClean) {
              return await searchAll(queryClean, sourceFilter, filterMode);
            }
          }
        }
      } catch (err) {
        console.warn('[searchService] Spotify oembed resolution failed:', err);
      }
      return { artistCard: undefined, resolvedType: 'search', results: [] };
    }
  }

  const shouldSearchYT = sourceFilter === 'ALL' || sourceFilter === 'YT';
  const shouldSearchSC = sourceFilter === 'ALL' || sourceFilter === 'SC';

  // Run YT, optional RAW general YT video search, SC, and SC artist fallback in parallel with hard 2800ms per-source timeout
  const [ytRes, ytRawRes, scRes, scArtistRes] = await Promise.allSettled([
    shouldSearchYT
      ? withTimeout(innertubeService.search(query), SOURCE_TIMEOUT_MS, null)
      : Promise.resolve(null),
    shouldSearchYT && filterMode === 'raw'
      ? withTimeout(searchGeneralYouTubeVideos(query), SOURCE_TIMEOUT_MS, [])
      : Promise.resolve([]),
    shouldSearchSC
      ? withTimeout(scResolver.search(query), SOURCE_TIMEOUT_MS, [])
      : Promise.resolve([]),
    sourceFilter === 'SC' && query.trim().length >= 2
      ? withTimeout(scResolver.getArtistDetails(query), SOURCE_TIMEOUT_MS, null)
      : Promise.resolve(null),
  ]);

  const results: SearchResult[] = [];
  const seenYtIds = new Set<string>();
  let artistCard: UnifiedSearchResponse['artistCard'] | undefined;

  if (ytRes.status === 'fulfilled' && ytRes.value) {
    if (ytRes.value.artistCard) {
      const bId = ytRes.value.artistCard.browseId;
      const candidateCard: UnifiedSearchResponse['artistCard'] = {
        ...ytRes.value.artistCard,
        source: 'YT',
        externalUrl:
          bId && bId.startsWith('UC')
            ? `https://music.youtube.com/channel/${bId}`
            : ytRes.value.artistCard.externalUrl,
      };
      if (shouldReplaceArtistCard(artistCard, candidateCard, query)) {
        artistCard = candidateCard;
      }
    }
    for (const s of ytRes.value.songs) {
      seenYtIds.add(s.sourceId || s.id);
      results.push(s);
    }
  }

  if (ytRawRes.status === 'fulfilled' && Array.isArray(ytRawRes.value)) {
    for (const v of ytRawRes.value) {
      const vidKey = v.sourceId || v.id;
      if (!seenYtIds.has(vidKey)) {
        seenYtIds.add(vidKey);
        results.push(v);
      }
    }
  }

  if (scRes.status === 'fulfilled' && Array.isArray(scRes.value)) {
    results.push(
      ...(scRes.value as any[]).map((r: any) => ({
        ...r,
        sourceLabel: 'SoundCloud',
      }))
    );
  }

  if (scArtistRes.status === 'fulfilled' && scArtistRes.value && scArtistRes.value.topTracks.length > 0) {
    const scArtist = scArtistRes.value;
    const subs = parseSubscriberCount(scArtist.subscribers);
    const maxViewsInResults = Math.max(...results.map((r) => r.views || r.playbackCount || 0), 0);
    const isObscure = subs < 10_000 && scArtist.topTracks.length < 3;
    if (!isObscure || maxViewsInResults < 100_000) {
      const candidateCard: UnifiedSearchResponse['artistCard'] = {
        name: scArtist.artist,
        avatarUrl: scArtist.avatarUrl,
        subtitle: scArtist.subscribers || 'SoundCloud Artist',
        browseId: scArtist.browseId,
        source: 'SC',
        externalUrl: scArtist.externalUrl,
      };
      if (shouldReplaceArtistCard(artistCard, candidateCard, query)) {
        artistCard = candidateCard;
      }
    }
  }

  const parsedQuery = parseSearchQuery(query);
  const { cleanQ, strippedQ, allQueryTokens } = parsedQuery;

  // In CLEAN mode, if YT Music returned no strong match (>= 0.7), supplement from general YouTube video search
  if (shouldSearchYT && filterMode === 'clean') {
    const ytHasStrongMatch = results.some(
      (r) => r.source === 'YT' && computeTrackRelevance(r, parsedQuery).tokenCoverage >= 0.7
    );
    if (!ytHasStrongMatch) {
      const fallbackVideos = await withTimeout(searchGeneralYouTubeVideos(query), 2000, []);
      for (const v of fallbackVideos) {
        const vidKey = v.sourceId || v.id;
        if (!seenYtIds.has(vidKey)) {
          seenYtIds.add(vidKey);
          results.push(v);
        }
      }
    }
  }

  // Strictly prioritize YouTube Music first, followed by SoundCloud
  const yt = results.filter((r) => r.source === 'YT');
  const sc = results.filter((r) => r.source === 'SC');

  const orderedResults = sourceFilter === 'SC' ? sc : sourceFilter === 'YT' ? yt : [...yt, ...sc];

  const cleanedResults = orderedResults.map((r) => {
    const preservedRawTitle = r.rawTitle || r.title;
    if (r.source === 'YT' && r.artists && r.artists.length > 0) {
      return {
        ...r,
        rawTitle: preservedRawTitle,
      };
    }
    const { title, artist } = cleanArtistAndTitle(r.title, r.artist);
    return {
      ...r,
      rawTitle: preservedRawTitle,
      title,
      artist,
    };
  });

  const requestedModifiers = getRequestedModifiers(cleanQ);
  const queryRequestsLyrics = QUERY_REQUESTS_LYRICS_PATTERN.test(cleanQ);

  // Step 1: Hard Token Relevance Filtering (applied identically to YT and SC)
  type AnnotatedResult = { track: SearchResult; rel: TrackRelevanceMetrics };
  const annotated: AnnotatedResult[] = cleanedResults.map((track) => ({
    track,
    rel: computeTrackRelevance(track, parsedQuery),
  }));

  let relevantResults = annotated;
  if (allQueryTokens.length >= 2) {
    const nonZero = annotated.filter((item) => item.rel.matchedAllCount > 0);
    if (nonZero.length > 0) {
      const hasStrongMatch = nonZero.some((item) => item.rel.tokenCoverage >= 0.7);
      relevantResults = hasStrongMatch
        ? nonZero.filter((item) => item.rel.tokenCoverage >= 0.35)
        : nonZero;
    } else {
      // Last-resort check: 4+ char token prefix/substring match before returning empty (never pass 0%-match slop)
      const longTokens = allQueryTokens.filter((t) => t.length >= 4);
      relevantResults =
        longTokens.length > 0
          ? annotated.filter((item) => longTokens.some((tok) => item.rel.strippedCombined.includes(tok)))
          : [];
    }
  } else if (allQueryTokens.length === 1) {
    const singleMatched = annotated.filter(
      (item) =>
        item.rel.matchedAllCount > 0 ||
        (strippedQ.length >= 3 && item.rel.strippedCombined.includes(strippedQ))
    );
    if (singleMatched.length > 0) {
      relevantResults = singleMatched;
    }
  }

  // Step 2: Clean-mode filtering of derivative/reupload spam (Smart Auto-Bypass respects requestedModifiers)
  let workingResults = relevantResults;
  if (filterMode === 'clean') {
    const queryHasSpam = REUPLOAD_SPAM_PATTERN.test(cleanQ);
    const cleanOnly = relevantResults.filter(({ track }) => {
      const trackText = `${track.rawTitle || track.title || ''} ${track.album || ''}`.toLowerCase();
      const fullText = `${trackText} ${track.artist || ''}`.toLowerCase();
      if (!queryHasSpam && REUPLOAD_SPAM_PATTERN.test(fullText)) {
        return false;
      }
      for (const mod of BYPASSABLE_MODIFIERS) {
        if (mod.stripInClean && !requestedModifiers.has(mod.key) && mod.pattern.test(trackText)) {
          return false;
        }
      }
      return true;
    });
    if (cleanOnly.length > 0) {
      const hadStrongBefore = relevantResults.some((item) => item.rel.tokenCoverage >= 0.7);
      const hasStrongAfter = cleanOnly.some((item) => item.rel.tokenCoverage >= 0.7);
      if (!hadStrongBefore || hasStrongAfter) {
        workingResults = cleanOnly;
      }
    }
  }

  // If we have an artistCard, check whether an overshadowing viral track exists BEFORE scoring!
  // ONLY obscure artists (< 25k subscribers) can be overshadowed by a viral track with the same name.
  // Established artists (>= 25k subscribers, like BONES or Michael Jackson) must NEVER be suppressed!
  if (artistCard) {
    const artistSubs = parseSubscriberCount(artistCard.subtitle);
    const isObscureArtist = artistSubs < 25_000;
    const cardNorm = (artistCard.name || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (isObscureArtist) {
      const viralTrack = workingResults.find(({ track: t }) => {
        const tArtistNorm = (t.artist || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        if (cardNorm && tArtistNorm && (tArtistNorm === cardNorm || tArtistNorm.includes(cardNorm))) {
          return false;
        }
        const tTitle = (t.title || '').toLowerCase().trim();
        const tViews = t.views || t.playbackCount || 0;
        const matches = tTitle === cleanQ || tTitle.startsWith(cleanQ);
        return matches && tViews >= 1_000_000 && (artistSubs < 10_000 || tViews > artistSubs * 20);
      });
      if (viralTrack) {
        artistCard = undefined;
      }
    }
  }

  const cardName = artistCard?.name?.toLowerCase().trim() || '';
  const cardNameStripped = cardName.replace(/[^\p{L}\p{N}]/gu, '');

  // Only treat artistCard as an artist-intent query when the query is NOT an "artist - track" search
  // and the card name actually matches the query.
  const hasConfirmedArtist = Boolean(
    !parsedQuery.hasSeparator &&
      artistCard &&
      (cardName === cleanQ ||
        (cardNameStripped.length > 0 && cardNameStripped === strippedQ) ||
        (allQueryTokens.length <= 2 &&
          cardName.length > 0 &&
          allQueryTokens.every((t) => cardName.includes(t)) &&
          parseSubscriberCount(artistCard.subtitle) >= 10_000))
  );

  // Weighted scoring for each track in search results
  const maxViewsAcrossWorking = Math.max(
    ...workingResults.map(({ track }) => track.views || track.playbackCount || 0),
    0
  );

  const scoredResults = workingResults.map(({ track, rel }, originalIndex) => {
    let score = 0;
    const tTitle = (track.title || '').toLowerCase().trim();
    const tArtist = rel.realArtist.toLowerCase();
    const rawClutterText = `${track.rawTitle || track.title || ''} ${track.album || ''}`.toLowerCase();
    const views = track.views || track.playbackCount || 0;
    const artistTokens = rel.validArtistsList.map((a) => a.toLowerCase().trim());

    const isCardArtistMatch = Boolean(
      cardName &&
        tArtist &&
        (tArtist === cardName ||
          artistTokens.includes(cardName) ||
          (cardNameStripped.length > 2 && tArtist.replace(/[^\p{L}\p{N}]/gu, '') === cardNameStripped) ||
          (cardNameStripped.length > 2 && artistTokens.some((a) => a.replace(/[^\p{L}\p{N}]/gu, '') === cardNameStripped)))
    );
    const isQueryArtistMatch = Boolean(
      tArtist &&
        (tArtist === cleanQ ||
          artistTokens.includes(cleanQ) ||
          (strippedQ.length > 2 && tArtist.replace(/[^\p{L}\p{N}]/gu, '') === strippedQ) ||
          (strippedQ.length > 2 && artistTokens.some((a) => a.replace(/[^\p{L}\p{N}]/gu, '') === strippedQ)))
    );

    // 1. Confirmed artist-intent dominance (only for non-track artist queries)
    if (hasConfirmedArtist && (filterMode === 'clean' || requestedModifiers.size === 0)) {
      if (isCardArtistMatch || isQueryArtistMatch) {
        score += 2_000_000_000;
      } else if (tArtist && (tArtist.startsWith(cleanQ) || (cardName && tArtist.startsWith(cardName)))) {
        score += 800_000_000;
      } else if (tArtist && (tArtist.includes(cleanQ) || (cardName && tArtist.includes(cardName)))) {
        score += 400_000_000;
      }
    }

    // 2. Dominant textual relevance: token coverage across (title + realArtist) + title-only coverage
    score += Math.round(rel.tokenCoverage * 500_000_000);
    if (allQueryTokens.length >= 2 && rel.matchedAllCount === allQueryTokens.length) {
      score += 200_000_000;
    }
    score += Math.round(rel.titleCoverage * 100_000_000);

    // Separator-aware matching ("artist - track"), works even when YT videos put everything in title
    if (parsedQuery.hasSeparator) {
      if (rel.trackPartCoverage === 1) {
        score += 250_000_000;
        if (rel.trackPartInTitle === 1) {
          score += 100_000_000;
        }
      } else if (rel.trackPartCoverage > 0) {
        score += Math.round(rel.trackPartCoverage * 150_000_000);
      }

      if (rel.artistPartCoverage === 1) {
        score += 150_000_000;
        if (rel.artistPartInArtist === 1) {
          score += 30_000_000;
        }
      } else if (rel.artistPartCoverage > 0) {
        score += Math.round(rel.artistPartCoverage * 80_000_000);
      }
    }

    // Exact / prefix / substring title match
    if (
      tTitle === cleanQ ||
      (parsedQuery.hasSeparator && tTitle === parsedQuery.trackPartClean && rel.artistPartCoverage === 1)
    ) {
      score += 600_000_000;
    } else if (tTitle.startsWith(cleanQ)) {
      score += 300_000_000;
    } else if (tTitle.includes(cleanQ)) {
      score += 100_000_000;
    }

    // Word boundary match for single-token queries
    if (allQueryTokens.length === 1 && cleanQ.length >= 2) {
      const escapedQ = cleanQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordBoundary = new RegExp(`(^|\\s|[-_\\[(])${escapedQ}($|\\s|[-_\\])])`, 'i');
      if (wordBoundary.test(tTitle)) {
        score += 80_000_000;
      }
    }

    // General artist match (when not already boosted by hasConfirmedArtist)
    if (tArtist && (!hasConfirmedArtist || (filterMode === 'raw' && requestedModifiers.size > 0))) {
      if (tArtist === cleanQ) {
        score += 200_000_000;
      } else if (tArtist.startsWith(cleanQ)) {
        score += 50_000_000;
      } else if (tArtist.includes(cleanQ)) {
        score += 20_000_000;
      }
    }

    // 3. Moderate tie-breaker for official YT Music songs (NEVER overrides textual relevance)
    if (track.source === 'YT' && track.ytContentType === 'song' && rel.realArtist) {
      score += filterMode === 'clean' ? 35_000_000 : 25_000_000;
    }

    // 4. CLEAN mode: penalize unrequested variants, fan lyric videos, karaoke, reactions, and reupload clutter
    if (filterMode === 'clean') {
      for (const mod of BYPASSABLE_MODIFIERS) {
        if (!requestedModifiers.has(mod.key) && mod.pattern.test(rawClutterText)) {
          score -= mod.stripInClean ? 500_000_000 : 300_000_000;
        }
      }
      if (!queryRequestsLyrics && LYRIC_VIDEO_PATTERN.test(rawClutterText)) {
        score -= 220_000_000;
      }
      if (!REUPLOAD_SPAM_PATTERN.test(cleanQ) && REUPLOAD_SPAM_PATTERN.test(`${rawClutterText} ${tArtist}`)) {
        score -= 400_000_000;
      }
      if (track.source === 'SC' && /\b(reupload|lyrics|fan|archive|vault)\b/i.test(tArtist)) {
        score -= 200_000_000;
      }
    } else {
      // In RAW mode, still nudge obvious lyric-video clutter slightly below original uploads at equal relevance
      if (!queryRequestsLyrics && LYRIC_VIDEO_PATTERN.test(rawClutterText)) {
        score -= 30_000_000;
      }
    }

    // Conciseness tie-breaker: among equal token coverage, closer-length clean titles outrank padded/reaction titles even in RAW
    if (rel.tokenCoverage >= 0.7) {
      const titleTokens = tokenizeWords(tTitle);
      const unmatchedExtra = Math.max(0, titleTokens.length - rel.matchedAllCount);
      score -= Math.min(80_000_000, unmatchedExtra * 12_000_000);
    }

    // 5. Bounded popularity scaling gated by tokenCoverage so views never override relevance
    if (views > 0) {
      score += Math.round(Math.log10(views + 1) * 6_000_000 * rel.tokenCoverage);
      // Guard against tiny-view (e.g. 29-200 views) accidental exact-title noise outranking viral artist tracks
      if (!isCardArtistMatch && !isQueryArtistMatch && views < 1_000 && maxViewsAcrossWorking >= 100_000) {
        score -= 450_000_000;
      }
    }

    // 6. Source weighting: slight tie-breaker to YT when scores are close
    if (track.source === 'YT') {
      score += 5_000_000;
    }

    // Preserve relative order for identical scores
    score -= originalIndex * 10;

    return { track, score };
  });

  scoredResults.sort((a, b) => b.score - a.score);
  // Deduplicate identical uploads returned under different video IDs (same source + title + artist + ~same duration)
  const seenSignature = new Set<string>();
  const finalResults: SearchResult[] = [];
  for (const { track } of scoredResults) {
    const normTitle = normalizeForTokenize(track.title || '').replace(/[^\p{L}\p{N}]/gu, '');
    const normArtist = normalizeForTokenize(track.artist || '').replace(/[^\p{L}\p{N}]/gu, '');
    const durBucket = Math.round((track.durationSec || 0) / 3);
    const sig = `${track.source}|${normTitle}|${normArtist}|${durBucket}`;
    if (normTitle && normArtist && seenSignature.has(sig)) {
      continue;
    }
    if (normTitle && normArtist) {
      seenSignature.add(sig);
    }
    const { rawTitle: _rawTitle, ytContentType: _ytContentType, ...publicTrack } = track;
    finalResults.push(publicTrack);
  }

  const finalResponse: UnifiedSearchResponse = {
    artistCard,
    resolvedType: artistCard ? 'artist' : 'search',
    results: finalResults,
  };

  const sourcesHealthy =
    (!shouldSearchYT || ytRes.status === 'fulfilled') &&
    (!shouldSearchSC || scRes.status === 'fulfilled');
  if (finalResults.length > 0 || sourcesHealthy) {
    searchServiceCache.set(cacheKey, finalResponse);
  }

  return finalResponse;
}

async function searchPlaylists(
  query: string,
  sourceFilter: 'ALL' | 'YT' | 'SC' = 'ALL'
): Promise<SearchPlaylistResult[]> {
  const shouldSearchYT = sourceFilter === 'ALL' || sourceFilter === 'YT';
  const shouldSearchSC = sourceFilter === 'ALL' || sourceFilter === 'SC';

  const [ytRes, scRes] = await Promise.allSettled([
    shouldSearchYT
      ? withTimeout(innertubeService.searchPlaylists(query), SOURCE_TIMEOUT_MS, [])
      : Promise.resolve([]),
    shouldSearchSC
      ? withTimeout(scResolver.searchPlaylists(query), SOURCE_TIMEOUT_MS, [])
      : Promise.resolve([]),
  ]);

  const yt = ytRes.status === 'fulfilled' ? ytRes.value : [];
  const sc = scRes.status === 'fulfilled' ? scRes.value : [];

  if (sourceFilter === 'SC') return sc;
  if (sourceFilter === 'YT') return yt;
  return [...yt, ...sc];
}

export default { searchAll, searchPlaylists };
