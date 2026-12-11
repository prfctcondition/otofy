import { LRUCache } from './lruCache.js';
import innertubeService, { type InnertubeTrack, type SearchPlaylistResult } from './innertubeService.js';
import scResolver, { type SCSearchResult } from './scResolver.js';

export interface SubgenreContentResult {
  tracks: Array<InnertubeTrack | SCSearchResult>;
  playlists: SearchPlaylistResult[];
}

const SUBGENRE_CACHE_TTL_MS = 25 * 60 * 1000;
const CALL_TIMEOUT_MS = 4000;
const MIN_TRACK_DURATION_SEC = 45;
const MAX_TRACKS = 60;
const MAX_PLAYLISTS = 20;

const subgenreCache = new LRUCache<SubgenreContentResult>({
  maxEntries: 60,
  defaultTtlMs: SUBGENRE_CACHE_TTL_MS,
});

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
  });

  return Promise.race([
    promise.catch(() => fallback),
    timeoutPromise,
  ]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

function normalizeMetaText(value: string | undefined): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
    .replace(/\b(feat|ft|prod|official|audio|video|lyrics?|remix|edit)\b\.?/gi, ' ')
    .replace(/[^a-z0-9\u0400-\u04ff]+/gi, ' ')
    .trim();
}

function deduplicateTracks<T extends { id?: string; sourceId?: string; source?: string; title?: string; artist?: string; durationSec?: number }>(
  items: T[]
): T[] {
  const seenSourceKeys = new Set<string>();
  const seenMetaKeys = new Set<string>();
  const result: T[] = [];

  for (const item of items) {
    if (!item || !item.title) continue;
    const durationSec = typeof item.durationSec === 'number' ? item.durationSec : 0;
    if (durationSec <= MIN_TRACK_DURATION_SEC) continue;

    const src = item.source || 'YT';
    const srcId = String(item.sourceId || item.id || '').trim();
    const sourceKey = `${src}:${srcId}`;
    if (srcId && seenSourceKeys.has(sourceKey)) continue;

    const normTitle = normalizeMetaText(item.title);
    const normArtist = normalizeMetaText(item.artist);
    const metaKey = normTitle ? `${normArtist}::${normTitle}` : '';
    if (metaKey && seenMetaKeys.has(metaKey)) continue;

    if (srcId) seenSourceKeys.add(sourceKey);
    if (metaKey) seenMetaKeys.add(metaKey);
    result.push(item);
  }

  return result;
}

function deduplicatePlaylists(items: SearchPlaylistResult[]): SearchPlaylistResult[] {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const result: SearchPlaylistResult[] = [];

  for (const pl of items) {
    if (!pl || !pl.id || !pl.title) continue;
    if (typeof pl.songCount === 'number' && pl.songCount === 0) continue;

    const idKey = `${pl.source}:${pl.id}`;
    const titleKey = pl.title.trim().toLowerCase();
    if (seenIds.has(idKey) || seenTitles.has(titleKey)) continue;

    seenIds.add(idKey);
    seenTitles.add(titleKey);
    result.push(pl);
  }

  return result;
}

function interleaveTwoLists<A, B>(first: A[], second: B[], maxItems: number): Array<A | B> {
  const mixed: Array<A | B> = [];
  const maxLen = Math.max(first.length, second.length);

  for (let i = 0; i < maxLen && mixed.length < maxItems; i++) {
    if (i < first.length && mixed.length < maxItems) {
      mixed.push(first[i]);
    }
    if (i < second.length && mixed.length < maxItems) {
      mixed.push(second[i]);
    }
  }

  return mixed;
}

function buildCacheKey(title: string, queries: string[]): string {
  const normTitle = title.trim().toLowerCase();
  const normQueries = queries.map((q) => q.trim().toLowerCase()).filter(Boolean).join('|');
  return `${normTitle}::${normQueries}`;
}

export async function getSubgenreContent(
  title: string,
  queries: string[]
): Promise<{ tracks: any[]; playlists: any[] }> {
  const cleanTitle = (title || '').trim();
  const cleanQueries = (Array.isArray(queries) ? queries : [])
    .map((q) => (typeof q === 'string' ? q.trim() : ''))
    .filter(Boolean);

  const primaryQuery = cleanQueries[0] || cleanTitle;
  const secondaryQuery = cleanQueries[1] || '';

  if (!primaryQuery) {
    return { tracks: [], playlists: [] };
  }

  const cacheKey = buildCacheKey(cleanTitle || primaryQuery, cleanQueries);
  const cached = subgenreCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const hasSecondaryQuery = Boolean(
    secondaryQuery && secondaryQuery.toLowerCase() !== primaryQuery.toLowerCase()
  );

  const [ytTracksRaw, scTracksPrimary, scTracksSecondary, ytPlaylistsRaw, scPlaylistsRaw] =
    await Promise.all([
      withTimeout(innertubeService.getGenreTracks(primaryQuery), CALL_TIMEOUT_MS, [] as InnertubeTrack[]),
      withTimeout(scResolver.getGenreTracks(primaryQuery), CALL_TIMEOUT_MS, [] as SCSearchResult[]),
      hasSecondaryQuery
        ? withTimeout(scResolver.getGenreTracks(secondaryQuery), CALL_TIMEOUT_MS, [] as SCSearchResult[])
        : Promise.resolve([] as SCSearchResult[]),
      withTimeout(
        innertubeService.searchPlaylists(primaryQuery),
        CALL_TIMEOUT_MS,
        [] as SearchPlaylistResult[]
      ),
      withTimeout<SearchPlaylistResult[]>(
        scResolver.searchPlaylists(primaryQuery) as Promise<SearchPlaylistResult[]>,
        CALL_TIMEOUT_MS,
        []
      ),
    ]);

  const normalizedYtTracks = (ytTracksRaw || []).map((t) => ({
    ...t,
    source: 'YT' as const,
    sourceLabel: t.sourceLabel || 'YouTube Music',
  }));

  const normalizedScTracks = [...(scTracksPrimary || []), ...(scTracksSecondary || [])].map((t) => ({
    ...t,
    source: 'SC' as const,
    sourceLabel: t.sourceLabel || 'SoundCloud',
  }));

  const ytTracks = deduplicateTracks(normalizedYtTracks);
  const scTracks = deduplicateTracks(normalizedScTracks);

  // Deduplicate cross-platform (if YT and SC have the exact same artist + title)
  const ytMetaSeen = new Set(
    ytTracks
      .map((t) => {
        const nt = normalizeMetaText(t.title);
        const na = normalizeMetaText(t.artist);
        return nt ? `${na}::${nt}` : '';
      })
      .filter(Boolean)
  );
  const uniqueScTracks = scTracks.filter((t) => {
    const nt = normalizeMetaText(t.title);
    const na = normalizeMetaText(t.artist);
    const key = nt ? `${na}::${nt}` : '';
    return !key || !ytMetaSeen.has(key);
  });

  const tracks = interleaveTwoLists(ytTracks, uniqueScTracks, MAX_TRACKS);

  const ytPlaylists = deduplicatePlaylists(
    (ytPlaylistsRaw || []).map((p) => ({
      ...p,
      source: 'YT' as const,
      sourceLabel: p.sourceLabel || 'YouTube Music',
    }))
  );
  const scPlaylists = deduplicatePlaylists(
    (scPlaylistsRaw || []).map((p) => ({
      ...p,
      source: 'SC' as const,
      sourceLabel: p.sourceLabel || 'SoundCloud',
    }))
  );

  const playlists = interleaveTwoLists(ytPlaylists, scPlaylists, MAX_PLAYLISTS);

  const result: SubgenreContentResult = { tracks, playlists };

  if (tracks.length > 0 || playlists.length > 0) {
    subgenreCache.set(cacheKey, result);
  }

  return result;
}

export default {
  getSubgenreContent,
};
