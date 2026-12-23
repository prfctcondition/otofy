import { cleanArtistAndTitle } from './trackParser.js';
import { LRUCache } from './lruCache.js';
import { resolverLogger } from './resolverLogger.js';

const SC_STREAM_CACHE_MAX_TTL_MS = 10 * 60 * 1000; // 10 minutes max
const SC_CLIENT_ID_TIMEOUT_MS = 5000;
const SC_API_TIMEOUT_MS = 8000;
const SC_MAX_SCRIPT_SCAN = 6;

const scStreamCache = new LRUCache<SCResolveResult>({
  maxEntries: 200,
  defaultTtlMs: SC_STREAM_CACHE_MAX_TTL_MS,
});

export interface SCResolveResult {
  url: string;
  format: string;
  duration: number;
}

export interface SCSearchResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: string;
  durationSec: number;
  source: 'SC';
  sourceLabel?: string;
  artworkUrl?: string;
  sourceId: string;
  releaseDate?: string;
  releaseYear?: string;
  artistBrowseId?: string;
  artistUrl?: string;
  albumBrowseId?: string;
  externalUrl?: string;
  views?: number;
  playbackCount?: number;
}

let cachedClientId: string | null = null;
let clientIdExpiresAt = 0;
let clientIdInFlight: Promise<string> | null = null;

// Fallback client ID in case live extraction fails
const FALLBACK_CLIENT_ID = 'V7f0p2q7JD4voO1Esqg6bwwtNYcYAtLC';

function resetClientId(): void {
  cachedClientId = null;
  clientIdExpiresAt = 0;
  clientIdInFlight = null;
}

function cleanScTrackId(trackId: string): string {
  const raw = (trackId || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return raw;

  const urnMatch = raw.match(/soundcloud:tracks:(\d+)/i);
  if (urnMatch?.[1]) return urnMatch[1];

  const apiTrackMatch = raw.match(/api(?:-v2)?\.soundcloud\.com\/tracks\/(\d+)/i);
  if (apiTrackMatch?.[1]) return apiTrackMatch[1];

  const prefixedMatch =
    raw.match(/(?:^|[-_:])sc[-_:](\d+)$/i) ||
    raw.match(/^(?:subgenre|dm|artist|album)-.+?-(\d+)$/i);
  if (prefixedMatch?.[1]) return prefixedMatch[1];

  if (/^(?:sc-|dm-sc-|subgenre-|artist-sc-|album-sc-)/i.test(raw)) {
    const trailingDigits = raw.match(/(\d+)$/);
    if (trailingDigits?.[1]) return trailingDigits[1];
  }

  return raw;
}

function getScUrlExpireTtl(url: string): number {
  const computeRemaining = (rawExp: string | null): number | null => {
    if (!rawExp || !/^\d+$/.test(rawExp)) return null;
    const num = parseInt(rawExp, 10);
    const expMs = num > 1e12 ? num : num * 1000;
    // Leave a 60s safety margin before actual CDN link expiration
    const remaining = expMs - Date.now() - 60_000;
    if (remaining <= 0) return 0;
    return Math.min(SC_STREAM_CACHE_MAX_TTL_MS, remaining);
  };

  try {
    const parsed = new URL(url);
    const rawExp =
      parsed.searchParams.get('Expires') ??
      parsed.searchParams.get('expires') ??
      parsed.searchParams.get('exp');
    const ttl = computeRemaining(rawExp);
    if (ttl !== null) return ttl;
  } catch {
    const m = url.match(/[?&](?:Expires|expires|exp)=(\d+)/);
    const ttl = computeRemaining(m?.[1] ?? null);
    if (ttl !== null) return ttl;
  }

  return SC_STREAM_CACHE_MAX_TTL_MS;
}

function isValidPlayableUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.trim().length > 0 &&
    !url.includes('/cbcs/') &&
    !url.includes('/ctrs/') &&
    !url.includes('/preview/') &&
    !url.includes('preview-media')
  );
}

function cacheResolvedStream(key: string, resolved: SCResolveResult): void {
  if (!key || !isValidPlayableUrl(resolved.url)) return;
  const ttl = getScUrlExpireTtl(resolved.url);
  if (ttl > 0) {
    scStreamCache.set(key, resolved, ttl);
  }
}

export function invalidateStreamCache(trackId: string): boolean {
  const raw = (trackId || '').trim();
  const cleanId = cleanScTrackId(raw);
  const keys = new Set<string>();
  for (const id of [raw, cleanId]) {
    if (!id) continue;
    keys.add(id);
    keys.add(`${id}:progressive`);
    keys.add(`${id}:hls`);
  }
  let removed = false;
  for (const key of keys) {
    if (scStreamCache.delete(key)) {
      removed = true;
    }
  }
  return removed;
}

export function formatDuration(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export async function getClientId(): Promise<string> {
  const now = Date.now();
  if (cachedClientId && now < clientIdExpiresAt) {
    return cachedClientId;
  }

  if (clientIdInFlight) {
    return clientIdInFlight;
  }

  const extractionPromise = (async () => {
    try {
      const htmlRes = await fetch('https://soundcloud.com', {
        signal: AbortSignal.timeout(SC_CLIENT_ID_TIMEOUT_MS),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      });

      if (htmlRes.ok) {
        const html = await htmlRes.text();
        const scriptUrls: string[] = [];
        const scriptRegex = /<script[^>]+src="([^">]+\.js)"[^>]*>/gi;
        let match: RegExpExecArray | null;

        while ((match = scriptRegex.exec(html)) !== null) {
          if (match[1].includes('sndcdn.com/assets/')) {
            scriptUrls.push(match[1]);
          }
        }

        // Check up to 6 scripts backwards as vendor/client scripts are typically near the bottom
        const candidateScripts = scriptUrls.slice(-SC_MAX_SCRIPT_SCAN);
        for (let i = candidateScripts.length - 1; i >= 0; i--) {
          const scriptUrl = candidateScripts[i];
          try {
            const scriptRes = await fetch(scriptUrl, {
              signal: AbortSignal.timeout(SC_CLIENT_ID_TIMEOUT_MS),
            });
            if (!scriptRes.ok) continue;
            const scriptText = await scriptRes.text();
            const idMatch =
              scriptText.match(/client_id[:=]["']([a-zA-Z0-9]{32})["']/) ||
              scriptText.match(/client_id=([a-zA-Z0-9]{32})/);
            if (idMatch && idMatch[1]) {
              cachedClientId = idMatch[1];
              clientIdExpiresAt = Date.now() + 3600 * 1000; // 1-hour TTL
              return cachedClientId;
            }
          } catch {
            // Continue scanning next script
          }
        }
      }
    } catch (err) {
      console.warn('Could not extract SoundCloud client_id from soundcloud.com:', err);
    }

    if (cachedClientId) {
      return cachedClientId;
    }

    return FALLBACK_CLIENT_ID;
  })().finally(() => {
    if (clientIdInFlight === extractionPromise) {
      clientIdInFlight = null;
    }
  });

  clientIdInFlight = extractionPromise;
  return extractionPromise;
}

export async function fetchSC(urlPath: string, params: Record<string, string | number> = {}): Promise<Response> {
  let clientId = await getClientId();
  const buildUrl = (cid: string) => {
    const sp = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      client_id: cid,
    });
    const sep = urlPath.includes('?') ? '&' : '?';
    return `${urlPath}${sep}${sp.toString()}`;
  };

  let res = await fetch(buildUrl(clientId), {
    signal: AbortSignal.timeout(SC_API_TIMEOUT_MS),
  });
  if (!res.ok && (res.status === 401 || res.status === 403 || res.status === 410 || res.status === 500)) {
    resolverLogger.log('WARN', 'SC', 'CLIENT_ID_RETRY', `HTTP ${res.status} on ${urlPath.split('?')[0]}, refreshing client_id`);
    resetClientId();
    clientId = await getClientId();
    res = await fetch(buildUrl(clientId), {
      signal: AbortSignal.timeout(SC_API_TIMEOUT_MS),
    });
    if (!res.ok && (res.status === 401 || res.status === 403 || res.status === 410)) {
      resolverLogger.log('ERROR', 'SC', 'API_HTTP_ERR', `HTTP ${res.status} after client_id refresh on ${urlPath.split('?')[0]}`);
      resetClientId();
    }
  }
  return res;
}

export interface SCResolveFallbackContext {
  title?: string;
  artist?: string;
  excludeIds?: string[];
}

export async function resolve(
  trackId: string,
  skipSnippetFallback = false,
  forceRefresh = false,
  fallbackContext?: SCResolveFallbackContext
): Promise<SCResolveResult> {
  const cleanId = cleanScTrackId(trackId);
  if (!cleanId) {
    throw new Error(`Invalid SoundCloud trackId: ${trackId}`);
  }

  const excludeSet = new Set(
    (fallbackContext?.excludeIds || []).map((id) => cleanScTrackId(id) || id).filter(Boolean)
  );
  if (excludeSet.has(cleanId) && fallbackContext?.title) {
    const searchAlt = await resolveBySearch(
      fallbackContext.title,
      fallbackContext.artist,
      fallbackContext.excludeIds
    );
    if (searchAlt && isValidPlayableUrl(searchAlt.url)) {
      return searchAlt;
    }
    throw new Error(`No alternative SoundCloud stream found for excluded track: ${cleanId}`);
  }

  if (forceRefresh) {
    invalidateStreamCache(trackId);
    resetClientId();
  } else {
    const cached = scStreamCache.get(cleanId);
    if (cached && isValidPlayableUrl(cached.url) && getScUrlExpireTtl(cached.url) > 0) {
      resolverLogger.log('OK', 'CACHE', 'SC_CACHE_HIT', `fmt=${cached.format} ${resolverLogger.sanitizeStreamUrlForLog(cached.url)}`, {
        track: `SC:${cleanId}`,
      });
      return cached;
    }
    if (cached) {
      invalidateStreamCache(cleanId);
    }
  }

  let targetId = cleanId;
  let trackData: any = null;

  // Support SoundCloud web URLs or permalink paths via /resolve
  if (/^https?:\/\/(?:www\.|m\.)?soundcloud\.com\//i.test(targetId)) {
    const resolvedObj = await resolveUrl(targetId);
    if (resolvedObj && resolvedObj.id) {
      trackData = resolvedObj;
      targetId = String(resolvedObj.id);
    }
  } else if (!/^\d+$/.test(targetId) && targetId.includes('/')) {
    const resolvedObj = await resolveUrl(`https://soundcloud.com/${targetId.replace(/^\/+/, '')}`);
    if (resolvedObj && resolvedObj.id) {
      trackData = resolvedObj;
      targetId = String(resolvedObj.id);
    }
  }

  if (targetId !== cleanId && !forceRefresh) {
    const cachedTarget = scStreamCache.get(targetId);
    if (cachedTarget && isValidPlayableUrl(cachedTarget.url) && getScUrlExpireTtl(cachedTarget.url) > 0) {
      cacheResolvedStream(cleanId, cachedTarget);
      return cachedTarget;
    }
  }

  if ((!trackData || !Array.isArray(trackData?.media?.transcodings) || trackData.media.transcodings.length === 0) && /^\d+$/.test(targetId)) {
    const trackRes = await fetchSC(`https://api-v2.soundcloud.com/tracks/${encodeURIComponent(targetId)}`);

    if (!trackRes.ok) {
      if (trackRes.status === 401 || trackRes.status === 403 || trackRes.status === 410) {
        invalidateStreamCache(cleanId);
        if (targetId !== cleanId) invalidateStreamCache(targetId);
        resetClientId();
      }
      throw new Error(`SoundCloud track API failed: ${trackRes.status} ${trackRes.statusText}`);
    }

    trackData = await trackRes.json();
  }

  if (!trackData && !/^\d+$/.test(targetId)) {
    const searchQuery = targetId.replace(/[-_]+/g, ' ').trim();
    const fallbackRes = !skipSnippetFallback && searchQuery ? await resolveBySearch(searchQuery) : null;
    if (fallbackRes && isValidPlayableUrl(fallbackRes.url)) {
      cacheResolvedStream(cleanId, fallbackRes);
      return fallbackRes;
    }
    invalidateStreamCache(cleanId);
    throw new Error(`No accessible SoundCloud track found for: ${trackId}`);
  }

  // Check if track is a SoundCloud Go+ 30s preview snippet
  const isSnippet =
    trackData?.policy === 'SNIP' ||
    trackData?.snipped === true ||
    (trackData?.duration <= 35000 && (trackData?.full_duration > 60000 || !trackData?.full_duration));

  if (isSnippet && !skipSnippetFallback) {
    resolverLogger.log('WARN', 'SC', 'SNIPPET_DETECTED', `Go+ 30s snippet detected (dur=${Math.round((trackData?.duration || 0) / 1000)}s), searching full upload`, {
      track: `SC:${targetId}`,
    });
    try {
      const q = `${trackData.title || ''} ${trackData.user?.username || ''}`.trim();
      if (q) {
        const hits = await search(q);
        const fullCandidates = hits.filter((h) => h.durationSec > 45 && h.id !== String(targetId));
        for (const candidate of fullCandidates.slice(0, 5)) {
          try {
            const fullRes = await resolve(candidate.sourceId, true);
            if (fullRes && isValidPlayableUrl(fullRes.url) && fullRes.duration > 35) {
              cacheResolvedStream(cleanId, fullRes);
              return fullRes;
            }
          } catch {
            // Try next candidate
          }
        }
      }
    } catch (err) {
      console.warn('[scResolver] Snippet auto-fallback failed:', err);
    }
  }

  const transcodings: any[] = trackData?.media?.transcodings || [];

  if (!transcodings.length) {
    invalidateStreamCache(cleanId);
    if (targetId !== cleanId) invalidateStreamCache(targetId);
    throw new Error(`No transcodings found for SoundCloud track: ${targetId}`);
  }

  // Never feed encrypted/DRM transcodings (cbcs/ctrs/encrypted-hls) to hls.js -> triggers keyLoadError
  const playableTranscodings = transcodings.filter((t) => {
    const proto = String(t?.format?.protocol || '').toLowerCase();
    const urlStr = String(t?.url || '').toLowerCase();
    if (proto.includes('encrypted')) return false;
    if (urlStr.includes('/cbcs/') || urlStr.includes('/ctrs/') || urlStr.includes('/preview/')) return false;
    return Boolean(t?.url);
  });

  // Sort transcodings: progressive first if available, then high-bitrate AAC HLS (aac_160k), then standard HLS
  const sortedTranscodings = [...playableTranscodings].sort((a, b) => {
    const scoreTranscoding = (t: any) => {
      let score = 0;
      if (t.format?.protocol === 'progressive') score += 10;
      if (t.preset === 'aac_160k' || t.format?.mime_type?.includes('mp4a.40.2')) score += 8;
      else if (t.preset === 'abr_sq' || t.format?.protocol === 'hls') score += 5;
      else if (t.preset === 'aac_96k') score += 3;
      if (t.url?.includes('preview-media')) score -= 50;
      return score;
    };
    return scoreTranscoding(b) - scoreTranscoding(a);
  });

  for (const transcoding of sortedTranscodings) {
    if (!transcoding.url) continue;
    try {
      const streamRes = await fetchSC(transcoding.url);
      if (!streamRes.ok) {
        if (streamRes.status === 401 || streamRes.status === 403 || streamRes.status === 410) {
          invalidateStreamCache(cleanId);
          if (targetId !== cleanId) invalidateStreamCache(targetId);
          resetClientId();
        }
        continue;
      }

      const streamData: any = await streamRes.json();
      if (!isValidPlayableUrl(streamData?.url)) continue;

      const resolvedUrl = streamData.url.trim();
      // On forceRefresh retry, verify HLS manifests don't embed EXT-X-KEY (encrypted/unreachable key -> keyLoadError)
      if (forceRefresh && (resolvedUrl.includes('.m3u8') || resolvedUrl.includes('/stream/hls'))) {
        try {
          const manifestRes = await fetch(resolvedUrl, { signal: AbortSignal.timeout(4000) });
          if (!manifestRes.ok) continue;
          const manifestText = await manifestRes.text();
          if (manifestText.includes('#EXT-X-KEY')) {
            continue;
          }
        } catch {
          continue;
        }
      }

      const format =
        transcoding.preset?.includes('opus') || transcoding.format?.mime_type?.includes('opus')
          ? 'opus'
          : 'mp3';

      const durationSec = Math.round((trackData.duration || transcoding.duration || 0) / 1000);

      const resolved: SCResolveResult = {
        url: resolvedUrl,
        format,
        duration: durationSec,
      };
      cacheResolvedStream(cleanId, resolved);
      if (targetId !== cleanId) {
        cacheResolvedStream(targetId, resolved);
      }
      return resolved;
    } catch {
      continue;
    }
  }

  // Last-resort recovery via search if all transcodings failed/blocked and fallback is allowed
  if (!skipSnippetFallback && (trackData?.title || fallbackContext?.title)) {
    const searchTitle = trackData?.title || fallbackContext?.title || '';
    const searchArtist = trackData?.user?.username || fallbackContext?.artist;
    const searchFallback = await resolveBySearch(
      searchTitle,
      searchArtist,
      [...(fallbackContext?.excludeIds || []), cleanId, targetId]
    );
    if (searchFallback && isValidPlayableUrl(searchFallback.url)) {
      cacheResolvedStream(cleanId, searchFallback);
      return searchFallback;
    }
  }

  invalidateStreamCache(cleanId);
  if (targetId !== cleanId) invalidateStreamCache(targetId);
  resetClientId();
  throw new Error(`No accessible stream URL found for SoundCloud track: ${targetId}`);
}

export async function search(query: string): Promise<SCSearchResult[]> {
  const response = await fetchSC('https://api-v2.soundcloud.com/search/tracks', {
    q: query,
    limit: 25,
  });

  if (!response.ok) {
    console.warn(`[scResolver] SoundCloud search failed with status: ${response.status}`);
    return [];
  }

  const data: any = await response.json();
  const collection: any[] = data?.collection || [];

  // Filter out Go+ 30s preview snippets
  const validCollection = collection.filter((item: any) => {
    if (item.policy === 'SNIP' || item.snipped === true) return false;
    const durSec = Math.round((item.duration || 0) / 1000);
    if (durSec <= 35 && (item.full_duration > 60000 || !item.full_duration)) return false;
    return true;
  });

  // Score and rank tracks: prioritize verified creators, high followers, high playbacks, and exact matches
  const cleanQ = query.trim().toLowerCase();
  const sortedCollection = [...validCollection].sort((a: any, b: any) => {
    const scoreTrack = (item: any) => {
      let score = 0;
      const uName = (item.user?.username || '').toLowerCase();
      const title = (item.title || '').toLowerCase();
      const followers = typeof item.user?.followers_count === 'number' ? item.user.followers_count : 0;
      const playbacks = typeof item.playback_count === 'number' ? item.playback_count : 0;
      const likes = typeof item.likes_count === 'number' ? item.likes_count : 0;

      if (item.user?.verified) score += 1_000_000;
      if (uName === cleanQ) score += 500_000;
      else if (uName.startsWith(cleanQ)) score += 100_000;
      else if (uName.includes(cleanQ)) score += 30_000;

      if (title === cleanQ) score += 100_000;
      else if (title.startsWith(cleanQ)) score += 40_000;
      else if (title.includes(cleanQ)) score += 20_000;

      score += Math.min(followers / 10, 500_000);
      score += Math.min(playbacks / 1000, 300_000);
      score += Math.min(likes / 100, 200_000);

      return score;
    };
    return scoreTrack(b) - scoreTrack(a);
  });

  return sortedCollection.map((item: any) => {
    const durationSec = Math.round((item.duration || 0) / 1000);
    const rawArtwork: string = item.artwork_url || item.user?.avatar_url || '';
    const artworkUrl = rawArtwork ? rawArtwork.replace('-large.', '-t500x500.') : undefined;

    const hasPublisher = Boolean(item.publisher_metadata?.artist);
    let title = item.title || 'Untitled';
    let artist =
      item.publisher_metadata?.artist ||
      item.publisher_metadata?.album_artist ||
      item.user?.username ||
      '';
    if (!hasPublisher) {
      const cleaned = cleanArtistAndTitle(title, artist);
      title = cleaned.title;
      artist = cleaned.artist;
    }

    const relDate = item.release_date || item.created_at || undefined;
    const relYear = item.release_date
      ? new Date(item.release_date).getFullYear().toString()
      : item.created_at
      ? new Date(item.created_at).getFullYear().toString()
      : undefined;

    return {
      id: String(item.id),
      title,
      artist,
      album: item.publisher_metadata?.album_title || '',
      duration: formatDuration(durationSec),
      durationSec,
      source: 'SC' as const,
      artworkUrl,
      sourceId: String(item.id),
      releaseDate: relDate,
      releaseYear: relYear,
      artistBrowseId: item.user?.id ? String(item.user.id) : undefined,
      artistUrl: item.user?.permalink_url || (item.user?.permalink ? `https://soundcloud.com/${item.user.permalink}` : undefined),
      externalUrl: item.permalink_url || undefined,
      views: typeof item.playback_count === 'number' ? item.playback_count : undefined,
      playbackCount: typeof item.playback_count === 'number' ? item.playback_count : undefined,
    };
  });
}

export async function resolveBySearch(
  title: string,
  artist?: string,
  excludeIds: string[] = []
): Promise<SCResolveResult | null> {
  try {
    const query = `${title || ''} ${artist || ''}`.trim();
    if (!query) return null;
    const excludeSet = new Set(excludeIds.map((id) => cleanScTrackId(id) || id).filter(Boolean));
    const hits = await search(query);
    if (!hits.length) return null;

    const filteredHits = hits.filter((h) => !excludeSet.has(cleanScTrackId(h.sourceId) || h.id));
    const validHits = filteredHits.filter((h) => h.durationSec > 45);
    const candidates = validHits.length > 0 ? validHits : filteredHits;

    for (const cand of candidates.slice(0, 6)) {
      try {
        const res = await resolve(cand.sourceId, true);
        if (res && res.url && !res.url.includes('/preview/') && !res.url.includes('preview-media')) {
          return res;
        }
      } catch {
        continue;
      }
    }
  } catch (err) {
    console.warn('[scResolver] resolveBySearch error:', err);
  }
  return null;
}

// Classify SoundCloud releases cleanly (SoundCloud often labels 2-track singles/EPs as set_type='album')
function classifySoundCloudRelease(item: any, trackCountOverride?: number): 'Album' | 'EP' | 'Single' {
  const setType = String(item?.set_type || '').toLowerCase().trim();
  if (setType === 'single') return 'Single';
  if (setType === 'ep') return 'EP';

  const title = String(item?.title || '');
  if (/\bep\b/i.test(title)) return 'EP';
  if (/\b(single|сингл)\b/i.test(title)) return 'Single';

  const trackCount =
    typeof trackCountOverride === 'number' && trackCountOverride >= 0
      ? trackCountOverride
      : typeof item?.track_count === 'number'
      ? item.track_count
      : Array.isArray(item?.tracks)
      ? item.tracks.length
      : 0;

  // Apply track-count filter when SoundCloud marks a short release as generic 'album'
  if (trackCount > 0 && trackCount <= 2) return 'Single';
  if (trackCount >= 3 && trackCount <= 6) return 'EP';
  if (/\b(lp|album|mixtape|альбом)\b/i.test(title)) return 'Album';
  return 'Album';
}

function isOfficialSoundCloudRelease(item: any, fromAlbumsEndpoint: boolean): boolean {
  if (fromAlbumsEndpoint) return true;
  if (item?.is_album === true) return true;
  const setType = String(item?.set_type || '').toLowerCase().trim();
  return setType === 'album' || setType === 'ep' || setType === 'single';
}

export async function getArtistDetails(artistNameOrId: string) {
  let user: any = null;
  const cleanTarget = (artistNameOrId || '').trim();

  // Check if artistNameOrId is a direct SoundCloud profile URL
  if (/^https?:\/\/(www\.|m\.|on\.)?soundcloud\.com\//i.test(cleanTarget)) {
    try {
      const resolved = await resolveUrl(cleanTarget);
      if (resolved && resolved.id && (resolved.kind === 'user' || (resolved.username && !resolved.title))) {
        user = resolved;
      }
    } catch {}
  }

  // Check if artistNameOrId is numeric user ID
  if (!user && /^\d+$/.test(cleanTarget)) {
    try {
      const uRes = await fetchSC(`https://api-v2.soundcloud.com/users/${cleanTarget}`);
      if (uRes.ok) user = await uRes.json();
    } catch {}
  }

  // Search users and score profiles by popularity, verified badge, followers, and catalog size
  if (!user) {
    try {
      const uSearch = await fetchSC('https://api-v2.soundcloud.com/search/users', {
        q: artistNameOrId,
        limit: 15,
      });
      if (uSearch.ok) {
        const uData = await uSearch.json();
        const collection = (uData.collection || []) as any[];
        if (collection.length > 0) {
          const cleanQ = artistNameOrId.trim().toLowerCase();
          const strippedQ = cleanQ.replace(/[^a-z0-9]/g, '');
          const scored = collection
            .map((u: any) => {
              const uname = (u.username || '').trim().toLowerCase();
              const permalink = (u.permalink || '').trim().toLowerCase();
              const strippedUname = uname.replace(/[^a-z0-9]/g, '');
              const desc = (u.description || '').toLowerCase();
              const fullName = (u.full_name || '').toLowerCase();

              // 1. Engagement Score:
              // > 1M -> +50, > 100K -> +35, > 10K -> +20, > 5K -> +10, < 1K -> -10
              let engagementScore = 0;
              const followers = typeof u.followers_count === 'number' ? u.followers_count : 0;
              if (followers >= 1_000_000) engagementScore += 50;
              else if (followers >= 100_000) engagementScore += 35;
              else if (followers >= 10_000) engagementScore += 20;
              else if (followers >= 5_000) engagementScore += 10;
              else if (followers < 1_000) engagementScore -= 10;

              if (u.verified) engagementScore += 30;

              // 2. Catalog Depth Score:
              // >= 10 releases -> +30, >= 3 releases -> +15, <= 2 releases -> -20 penalty
              let catalogScore = 0;
              const tracks = typeof u.track_count === 'number' ? u.track_count : 0;
              if (tracks >= 10) catalogScore += 30;
              else if (tracks >= 3) catalogScore += 15;
              else if (tracks <= 2) catalogScore -= 20;

              // 3. Metadata Relevance Score:
              let metadataScore = 0;
              const isExactName =
                uname === cleanQ ||
                permalink === cleanQ ||
                (strippedUname.length > 0 && strippedUname === strippedQ);
              if (isExactName) {
                metadataScore += 35;
              } else if (
                uname.startsWith(cleanQ) ||
                permalink.startsWith(cleanQ) ||
                (strippedQ.length > 2 && strippedUname.startsWith(strippedQ))
              ) {
                metadataScore += 20;
              } else if (
                uname.includes(cleanQ) ||
                permalink.includes(cleanQ) ||
                (strippedQ.length > 2 && strippedUname.includes(strippedQ))
              ) {
                metadataScore += 10;
              }

              // Content / bio linkage:
              if (
                desc.includes(cleanQ) ||
                fullName.includes(cleanQ) ||
                (strippedQ.length > 2 &&
                  (desc.replace(/[^a-z0-9]/g, '').includes(strippedQ) ||
                    fullName.replace(/[^a-z0-9]/g, '').includes(strippedQ)))
              ) {
                metadataScore += 40;
              }

              const score = engagementScore + catalogScore + metadataScore;
              return { u, score, followers, tracks, verified: Boolean(u.verified) };
            })
            .sort((a: any, b: any) => b.score - a.score);

          const topCandidate = scored[0];
          // Low-Quality Gatekeeper for SoundCloud users:
          if (topCandidate && topCandidate.score > 0) {
            const isLowQuality =
              !topCandidate.verified &&
              topCandidate.followers < 10_000 &&
              topCandidate.tracks < 3;
            if (!isLowQuality) {
              user = topCandidate.u;
            }
          }
        }
      }
    } catch {}
  }

  // Fallback: search tracks to extract best user profile
  if (!user) {
    try {
      const tSearch = await fetchSC('https://api-v2.soundcloud.com/search/tracks', {
        q: artistNameOrId,
        limit: 15,
      });
      if (tSearch.ok) {
        const tData = await tSearch.json();
        const candidates = (tData.collection || [])
          .map((t: any) => t.user)
          .filter((u: any) => Boolean(u && u.id));
        if (candidates.length > 0) {
          const cleanQ = artistNameOrId.trim().toLowerCase();
          const strippedQ = cleanQ.replace(/[^\p{L}\p{N}]/gu, '');
          const scored = candidates
            .map((u: any) => {
              const uname = (u.username || '').trim().toLowerCase();
              const permalink = (u.permalink || '').trim().toLowerCase();
              const strippedUname = uname.replace(/[^\p{L}\p{N}]/gu, '');
              const desc = (u.description || '').toLowerCase();
              const fullName = (u.full_name || '').toLowerCase();

              let engagementScore = 0;
              const followers = typeof u.followers_count === 'number' ? u.followers_count : 0;
              if (followers >= 1_000_000) engagementScore += 50;
              else if (followers >= 100_000) engagementScore += 35;
              else if (followers >= 10_000) engagementScore += 20;
              else if (followers >= 5_000) engagementScore += 10;
              else if (followers < 1_000) engagementScore -= 10;

              if (u.verified) engagementScore += 30;

              let catalogScore = 0;
              const tracks = typeof u.track_count === 'number' ? u.track_count : 0;
              if (tracks >= 10) catalogScore += 30;
              else if (tracks >= 3) catalogScore += 15;
              else if (tracks <= 2) catalogScore -= 20;

              let metadataScore = 0;
              const isExactName =
                uname === cleanQ ||
                permalink === cleanQ ||
                (strippedUname.length > 0 && strippedUname === strippedQ);
              if (isExactName) {
                metadataScore += 35;
              } else if (
                uname.startsWith(cleanQ) ||
                permalink.startsWith(cleanQ) ||
                (strippedQ.length > 2 && strippedUname.startsWith(strippedQ))
              ) {
                metadataScore += 20;
              } else if (
                uname.includes(cleanQ) ||
                permalink.includes(cleanQ) ||
                (strippedQ.length > 2 && strippedUname.includes(strippedQ))
              ) {
                metadataScore += 10;
              }

              if (
                desc.includes(cleanQ) ||
                fullName.includes(cleanQ) ||
                (strippedQ.length > 2 &&
                  (desc.replace(/[^\p{L}\p{N}]/gu, '').includes(strippedQ) ||
                    fullName.replace(/[^\p{L}\p{N}]/gu, '').includes(strippedQ)))
              ) {
                metadataScore += 40;
              }

              const score = engagementScore + catalogScore + metadataScore;
              return { u, score, followers, tracks, verified: Boolean(u.verified) };
            })
            .sort((a: any, b: any) => b.score - a.score);

          const topCandidate = scored[0];
          if (topCandidate && topCandidate.score > 0) {
            const isLowQuality =
              !topCandidate.verified &&
              topCandidate.followers < 10_000 &&
              topCandidate.tracks < 3;
            if (!isLowQuality) {
              user = topCandidate.u;
            }
          }
        }
      }
    } catch {}
  }

  if (!user) {
    return {
      artist: artistNameOrId,
      topTracks: [],
      albums: [],
      singles: [],
    };
  }

  const artistName = user.username || artistNameOrId;
  let avatarUrl: string | undefined = (user.avatar_url || '').replace('-large.', '-t500x500.');
  if (avatarUrl && avatarUrl.includes('default_avatar')) {
    avatarUrl = undefined;
  }
  const bio = user.description;
  const subscribers = user.followers_count ? `${user.followers_count.toLocaleString()} followers` : undefined;

  const [tracksRes, albumsRes, playlistsRes] = await Promise.allSettled([
    fetchSC(`https://api-v2.soundcloud.com/users/${user.id}/tracks`, { limit: 100 }),
    fetchSC(`https://api-v2.soundcloud.com/users/${user.id}/albums`, { limit: 50 }),
    fetchSC(`https://api-v2.soundcloud.com/users/${user.id}/playlists`, { limit: 50 }),
  ]);

  const topTracks: SCSearchResult[] = [];
  let trackCollection: any[] = [];

  if (tracksRes.status === 'fulfilled' && tracksRes.value.ok) {
    const tData: any = await tracksRes.value.json();
    if (tData.collection && Array.isArray(tData.collection)) {
      trackCollection.push(...tData.collection);
    }

    // Follow continuation / pagination up to 10 pages (up to 1,000 tracks)
    let nextUrl = tData.next_href;
    let pages = 0;
    while (nextUrl && pages < 9) {
      try {
        const nextRes = await fetchSC(nextUrl);
        if (!nextRes.ok) break;
        const nextData: any = await nextRes.json();
        if (nextData.collection && Array.isArray(nextData.collection)) {
          trackCollection.push(...nextData.collection);
        }
        nextUrl = nextData.next_href;
        pages++;
      } catch {
        break;
      }
    }
  }

  for (const item of trackCollection) {
    if (!item || !item.id) continue;
    if (item.policy === 'SNIP' || item.snipped === true) continue;
    const durSec = Math.round((item.duration || 0) / 1000);
    if (durSec <= 35 && item.full_duration > 60000) continue;

    const rawArt = item.artwork_url || item.user?.avatar_url || '';
    const hasPublisher = Boolean(item.publisher_metadata?.artist);
    let title = item.title || 'Untitled';
    let artist =
      item.publisher_metadata?.artist ||
      item.publisher_metadata?.album_artist ||
      item.user?.username ||
      artistName;
    if (!hasPublisher) {
      const cleaned = cleanArtistAndTitle(title, artist);
      title = cleaned.title;
      artist = cleaned.artist;
    }

    const relDate = item.release_date || item.created_at || undefined;
    const relYear = item.release_date
      ? new Date(item.release_date).getFullYear().toString()
      : item.created_at
      ? new Date(item.created_at).getFullYear().toString()
      : undefined;

    topTracks.push({
      id: String(item.id),
      title,
      artist,
      album: item.publisher_metadata?.album_title || `${artistName} Top Tracks`,
      duration: formatDuration(durSec),
      durationSec: durSec,
      source: 'SC',
      sourceLabel: 'SoundCloud',
      artworkUrl: rawArt ? rawArt.replace('-large.', '-t500x500.') : avatarUrl,
      sourceId: String(item.id),
      releaseDate: relDate,
      releaseYear: relYear,
      artistBrowseId: String(user.id),
      artistUrl: user.permalink_url || (user.permalink ? `https://soundcloud.com/${user.permalink}` : undefined),
      externalUrl: item.permalink_url || undefined,
      views: item.playback_count,
      playbackCount: item.playback_count,
    });
  }

  if (!avatarUrl && topTracks.length > 0 && topTracks[0].artworkUrl) {
    avatarUrl = topTracks[0].artworkUrl;
  }

  const albums: Array<{ title: string; year?: string; releaseDate?: string; artworkUrl?: string; browseId?: string; type?: string; source?: 'SC'; externalUrl?: string }> = [];
  const singles: Array<{ title: string; year?: string; releaseDate?: string; artworkUrl?: string; browseId?: string; type?: string; source?: 'SC'; externalUrl?: string }> = [];
  const seenAlbumIds = new Set<string>();

  const processAlbumItems = (collection: any[], fromAlbumsEndpoint: boolean) => {
    for (const item of collection || []) {
      if (!item || !item.id) continue;
      // Do not mix ordinary user-created SoundCloud playlists into official releases
      if (!isOfficialSoundCloudRelease(item, fromAlbumsEndpoint)) continue;
      const idStr = String(item.id);
      if (seenAlbumIds.has(idStr)) continue;
      seenAlbumIds.add(idStr);

      const rawArt = item.artwork_url || (item.tracks?.[0]?.artwork_url) || avatarUrl || topTracks[0]?.artworkUrl || '';
      const relDate = item.release_date || item.created_at || undefined;
      const relYear = item.release_date
        ? new Date(item.release_date).getFullYear().toString()
        : item.created_at
        ? new Date(item.created_at).getFullYear().toString()
        : '';

      const releaseType = classifySoundCloudRelease(item);
      const entry = {
        title: item.title || releaseType,
        year: relYear,
        releaseDate: relDate,
        artworkUrl: rawArt ? rawArt.replace('-large.', '-t500x500.') : (avatarUrl || topTracks[0]?.artworkUrl),
        browseId: idStr,
        type: releaseType,
        source: 'SC' as const,
        externalUrl: item.permalink_url || undefined,
      };

      if (releaseType === 'Album') {
        albums.push(entry);
      } else {
        singles.push(entry);
      }
    }
  };

  if (albumsRes.status === 'fulfilled' && albumsRes.value.ok) {
    const aData: any = await albumsRes.value.json();
    processAlbumItems(aData.collection || [], true);
  }

  if (playlistsRes.status === 'fulfilled' && playlistsRes.value.ok) {
    const pData: any = await playlistsRes.value.json();
    processAlbumItems(pData.collection || [], false);
  }

  // Fallback: If no releases from user/albums or official playlists, check track metadata
  if (albums.length === 0 && singles.length === 0 && topTracks.length > 0) {
    const seenAlbums = new Set<string>();
    for (const t of topTracks) {
      if (t.album && !t.album.includes('Top Track') && !seenAlbums.has(t.album.toLowerCase())) {
        seenAlbums.add(t.album.toLowerCase());
        albums.push({
          title: t.album,
          year: t.releaseYear || '',
          releaseDate: t.releaseDate,
          artworkUrl: t.artworkUrl || avatarUrl,
          browseId: t.album,
          type: 'Album',
          source: 'SC',
          externalUrl: t.externalUrl,
        });
      }
    }
  }

  const artistExternalUrl = user.permalink_url || (user.permalink ? `https://soundcloud.com/${user.permalink}` : undefined);

  return {
    artist: artistName,
    avatarUrl,
    bio,
    browseId: String(user.id),
    channelId: String(user.id),
    userId: String(user.id),
    externalUrl: artistExternalUrl,
    subscribers,
    topTracks,
    albums,
    singles,
    source: 'SC' as const,
  };
}

export async function getAlbum(playlistId: string) {
  let resolvedId = playlistId.trim();

  if (!/^\d+$/.test(resolvedId)) {
    try {
      const pSearch = await fetchSC('https://api-v2.soundcloud.com/search/albums', {
        q: resolvedId,
        limit: 1,
      });
      if (pSearch.ok) {
        const pData = await pSearch.json();
        const first = pData.collection?.[0];
        if (first?.id) {
          resolvedId = String(first.id);
        }
      }
    } catch (e) {
      console.warn('[scResolver] Album search error:', e);
    }
  }

  const res = await fetchSC(`https://api-v2.soundcloud.com/playlists/${resolvedId}`);
  if (!res.ok) throw new Error(`SoundCloud playlist failed: ${res.statusText}`);
  const data: any = await res.json();

  const title = data.title || 'Playlist';
  const artist = data.user?.username || 'Unknown Artist';
  const rawArt = data.artwork_url || (data.tracks?.[0]?.artwork_url) || '';
  const artworkUrl = rawArt ? rawArt.replace('-large.', '-t500x500.') : undefined;

  let rawTracks: any[] = data.tracks || [];

  // Batch resolve stub tracks (SoundCloud returns full track objects only for first 5 tracks)
  const stubIds = rawTracks
    .filter((t: any) => t && t.id && (!t.title || !t.duration))
    .map((t: any) => String(t.id));

  if (stubIds.length > 0) {
    try {
      const resolvedTrackMap = new Map<string, any>();
      for (let i = 0; i < stubIds.length; i += 50) {
        const chunk = stubIds.slice(i, i + 50);
        const tracksRes = await fetchSC('https://api-v2.soundcloud.com/tracks', {
          ids: chunk.join(','),
        });
        if (tracksRes.ok) {
          const resolvedTracks: any[] = await tracksRes.json();
          for (const rt of resolvedTracks) {
            if (rt && rt.id) {
              resolvedTrackMap.set(String(rt.id), rt);
            }
          }
        }
      }

      rawTracks = rawTracks.map((t: any) => {
        if (t && t.id && resolvedTrackMap.has(String(t.id))) {
          return { ...t, ...resolvedTrackMap.get(String(t.id)) };
        }
        return t;
      });
    } catch (err) {
      console.warn('[scResolver] Failed to resolve stub tracks in playlist:', err);
    }
  }

  const validTracks = rawTracks.filter((t: any) => {
    if (!t || !t.id) return false;
    if (t.policy === 'SNIP' || t.snipped === true) return false;
    const durSec = Math.round((t.duration || 0) / 1000);
    if (durSec <= 35 && t.full_duration > 60000) return false;
    return true;
  });

  const tracks: SCSearchResult[] = validTracks.map((t: any) => {
    const durSec = Math.round((t.duration || 0) / 1000);
    const tArt = t.artwork_url || t.user?.avatar_url || '';
    const hasPublisher = Boolean(t.publisher_metadata?.artist);
    let title = t.title || 'Untitled';
    let trackArtist =
      t.publisher_metadata?.artist ||
      t.publisher_metadata?.album_artist ||
      t.user?.username ||
      artist;
    if (!hasPublisher) {
      const cleaned = cleanArtistAndTitle(title, trackArtist);
      title = cleaned.title;
      trackArtist = cleaned.artist;
    }

    const relDate = t.release_date || t.created_at || undefined;
    const relYear = t.release_date
      ? new Date(t.release_date).getFullYear().toString()
      : t.created_at
      ? new Date(t.created_at).getFullYear().toString()
      : undefined;

    return {
      id: String(t.id),
      title,
      artist: trackArtist,
      album: title,
      duration: formatDuration(durSec),
      durationSec: durSec,
      source: 'SC' as const,
      sourceLabel: 'SoundCloud',
      artworkUrl: tArt ? tArt.replace('-large.', '-t500x500.') : artworkUrl,
      sourceId: String(t.id),
      releaseDate: relDate,
      releaseYear: relYear,
      artistBrowseId: t.user?.id ? String(t.user.id) : undefined,
      artistUrl: t.user?.permalink_url,
      albumBrowseId: resolvedId,
      externalUrl: t.permalink_url || undefined,
    };
  });

  const albumRelDate = data.release_date || data.created_at || undefined;
  const albumRelYear = data.release_date
    ? new Date(data.release_date).getFullYear().toString()
    : data.created_at
    ? new Date(data.created_at).getFullYear().toString()
    : undefined;

  return {
    title,
    artist,
    year: albumRelYear,
    releaseDate: albumRelDate,
    releaseType: isOfficialSoundCloudRelease(data, false)
      ? classifySoundCloudRelease(data, tracks.length || data.track_count)
      : undefined,
    artworkUrl,
    browseId: playlistId,
    externalUrl: data.permalink_url || undefined,
    source: 'SC' as const,
    tracks,
  };
}

export async function getGenreTracks(genre: string): Promise<SCSearchResult[]> {
  const res = await fetchSC('https://api-v2.soundcloud.com/search/tracks', {
    q: genre,
    limit: 50,
  });
  if (!res.ok) return [];
  const data: any = await res.json();

  const collection: any[] = data.collection || [];
  const valid = collection.filter((item: any) => {
    if (item.policy === 'SNIP' || item.snipped === true) return false;
    const durSec = Math.round((item.duration || 0) / 1000);
    if (durSec <= 35 && (item.full_duration > 60000 || !item.full_duration)) return false;
    return true;
  });

  const stopWords = ['type beat', 'free beat', 'instrumental prod', '1 hour', 'full album', 'megamix', 'continuous mix', 'hour loop', '10 hours'];

  return valid
    .map((item: any) => {
      const durSec = Math.round((item.duration || 0) / 1000);
      const rawArtwork: string = item.artwork_url || item.user?.avatar_url || '';
      const artworkUrl = rawArtwork ? rawArtwork.replace('-large.', '-t500x500.') : undefined;

      const rawArtist =
        item.publisher_metadata?.artist ||
        item.publisher_metadata?.album_artist ||
        item.user?.username;
      const { title, artist } = cleanArtistAndTitle(item.title || 'Untitled', rawArtist);

      return {
        id: String(item.id),
        title,
        artist,
        album: item.publisher_metadata?.album_title || genre,
        duration: formatDuration(durSec),
        durationSec: durSec,
        source: 'SC' as const,
        artworkUrl,
        sourceId: String(item.id),
      };
    })
    .filter((track) => {
      if (track.durationSec < 30 || track.durationSec > 600) return false;
      const text = `${track.title} ${track.artist}`.toLowerCase();
      return !stopWords.some((sw) => text.includes(sw));
    });
}

export async function getRelatedTracks(trackId: string): Promise<SCSearchResult[]> {
  const cleanId = cleanScTrackId(trackId);
  try {
    const response = await fetchSC(`https://api-v2.soundcloud.com/tracks/${encodeURIComponent(cleanId)}/related`, {
      limit: 25,
    });

    if (!response.ok) {
      console.warn(`[scResolver] SoundCloud related failed with status: ${response.status}`);
      return [];
    }

    const data: any = await response.json();
    const collection: any[] = data?.collection || [];

    const validCollection = collection.filter((item: any) => {
      if (item.policy === 'SNIP' || item.snipped === true) return false;
      const durSec = Math.round((item.duration || 0) / 1000);
      if (durSec <= 35 && (item.full_duration > 60000 || !item.full_duration)) return false;
      return true;
    });

    return validCollection.map((item: any) => {
      const durationSec = Math.round((item.duration || 0) / 1000);
      const rawArtwork: string = item.artwork_url || item.user?.avatar_url || '';
      const artworkUrl = rawArtwork ? rawArtwork.replace('-large.', '-t500x500.') : undefined;

      const rawArtist =
        item.publisher_metadata?.artist ||
        item.publisher_metadata?.album_artist ||
        item.user?.username;
      const { title, artist } = cleanArtistAndTitle(item.title || 'Untitled', rawArtist);

      return {
        id: String(item.id),
        title,
        artist,
        album: item.publisher_metadata?.album_title || '',
        duration: formatDuration(durationSec),
        durationSec,
        source: 'SC' as const,
        artworkUrl,
        sourceId: String(item.id),
      };
    });
  } catch (err) {
    console.warn(`[scResolver] getRelatedTracks error for ${cleanId}:`, err);
    return [];
  }
}

export async function searchPlaylists(query: string) {
  try {
    const res = await fetchSC('https://api-v2.soundcloud.com/search/playlists_without_albums', {
      q: query,
      limit: 20,
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const collection: any[] = data.collection || [];

    return collection.map((item: any) => {
      const rawArt = item.artwork_url || item.user?.avatar_url || '';
      const artworkUrl = rawArt ? rawArt.replace('-large.', '-t500x500.') : undefined;

      return {
        id: String(item.id),
        title: item.title || 'SoundCloud Playlist',
        creator: item.user?.username || 'SoundCloud User',
        songCount: item.track_count,
        artworkUrl,
        source: 'SC' as const,
        sourceLabel: 'SoundCloud',
      };
    });
  } catch (err) {
    console.warn('[scResolver] searchPlaylists error:', err);
    return [];
  }
}

export async function resolveUrl(scUrl: string): Promise<any | null> {
  try {
    const res = await fetchSC(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(scUrl)}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn('[scResolver] resolveUrl error:', err);
    return null;
  }
}

export async function getTracksPopularity(
  tracks: Array<{ id: string; sourceId?: string }>
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  await Promise.allSettled(
    tracks.map(async (t) => {
      const rawId = t.sourceId || t.id;
      const sId = cleanScTrackId(rawId);
      if (!sId) return;
      try {
        const res = await fetchSC(`https://api-v2.soundcloud.com/tracks/${encodeURIComponent(sId)}`);
        if (res.ok) {
          const data: any = await res.json();
          if (typeof data.playback_count === 'number' && data.playback_count > 0) {
            result[t.id] = data.playback_count;
            result[sId] = data.playback_count;
          }
        }
      } catch {}
    })
  );
  return result;
}

const scPermalinkCache = new LRUCache<string>({
  maxEntries: 500,
  defaultTtlMs: 24 * 60 * 60 * 1000,
});

export async function getTrackPermalink(trackId: string): Promise<string | null> {
  const cleanId = cleanScTrackId(trackId);
  if (!cleanId || !/^\d+$/.test(cleanId)) return null;

  const cached = scPermalinkCache.get(cleanId);
  if (cached) return cached;

  try {
    const res = await fetchSC(`https://api-v2.soundcloud.com/tracks/${encodeURIComponent(cleanId)}`);
    if (!res.ok) return null;
    const data: any = await res.json();
    const url = typeof data?.permalink_url === 'string' ? data.permalink_url.trim() : '';
    if (url && url.startsWith('http')) {
      scPermalinkCache.set(cleanId, url);
      return url;
    }
  } catch {}
  return null;
}

export default {
  resolve,
  resolveBySearch,
  search,
  searchPlaylists,
  getArtistDetails,
  getAlbum,
  getGenreTracks,
  getRelatedTracks,
  getClientId,
  formatDuration,
  fetchSC,
  resolveUrl,
  getTrackPermalink,
  getTracksPopularity,
  invalidateStreamCache,
};
