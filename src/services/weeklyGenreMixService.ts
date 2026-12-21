import { apiGetGenreTracks, apiSearchArtists } from './musicApiService';
import { getSubgenreById, getLocalizedSubgenre } from '../data/subgenresCatalog';
import { pickWeeklyMixTitle, AND_MORE_BY_LANG } from '../data/weeklyMixTitles';
import type { Track } from '../types';
import type { SupportedLanguage } from '../store/settingsStore';

export const WEEKLY_GENRE_STORAGE_KEY = 'otofy_weekly_genre_mixes_v2';
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface WeeklyGenreMix {
  genreId: string;
  title: string;
  genreLabel: string;
  subtitle: string;
  generatedAt: number; // PC timestamp (Date.now())
  weekSeed: number;
  coverArtworks: string[]; // Top popular artist/track artworks from the playlist
  topArtists: string[];
  tracks: Track[];
}

function getCreativeTitle(genreId: string, genreName: string, language: SupportedLanguage, weekSeed: number): string {
  return pickWeeklyMixTitle(genreId, genreName, language, weekSeed);
}

function getCurrentWeekSeed(nowMs = Date.now()): number {
  return Math.floor(nowMs / SEVEN_DAYS_MS);
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const copy = [...arr];
  let s = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function loadWeeklyGenreMixes(): Record<string, WeeklyGenreMix> {
  try {
    const raw = localStorage.getItem(WEEKLY_GENRE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, WeeklyGenreMix>;
  } catch {}
  return {};
}

function saveWeeklyGenreMixes(map: Record<string, WeeklyGenreMix>): void {
  try {
    localStorage.setItem(WEEKLY_GENRE_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function isMixExpired(mix: WeeklyGenreMix | undefined, nowMs = Date.now()): boolean {
  if (!mix || !mix.generatedAt || !Array.isArray(mix.tracks) || mix.tracks.length === 0) return true;
  return nowMs - mix.generatedAt >= SEVEN_DAYS_MS;
}

const AGGREGATOR_CHANNEL_PATTERNS = [
  /\btrap\s*nation\b/i,
  /\bbass\s*nation\b/i,
  /\bchill\s*nation\b/i,
  /\bhouse\s*nation\b/i,
  /\brap\s*nation\b/i,
  /\bncs\b/i,
  /nocopyrightsounds/i,
  /\bukf\b/i,
  /mrsuicidesheep/i,
  /\bproximity\b/i,
  /\bmonstercat\b/i,
  /\bliquicity\b/i,
  /\bcloudkid\b/i,
  /\bdubstepgutter\b/i,
  /\bselected\.?\b/i,
  /\bxkito\b/i,
  /spinnin['’]?\s*records?/i,
  /majestic\s*casual/i,
  /\blofi\s*girl\b/i,
  /\bchilledcow\b/i,
  /\bvarious\s*artists?\b/i,
  /\btrap\s*city\b/i,
  /\bnightblue\b/i,
  /\belectro\s*pos[eé]\b/i,
  /\bhospital\s*records\b/i,
  /\bdisciple\b/i,
  /\bnever\s*say\s*die\b/i,
  /\bophelia\b/i,
  /\bbitbird\b/i,
  /\bdeadbeats\b/i,
  /\bvision\s*recordings\b/i,
  /\bradio\b/i,
  /\bmusic\s*channel\b/i,
  /\bofficial\s*audio\b/i,
  /\bvisualizer\b/i,
  /\brecords?\b$/i,
  /\brecordings?\b$/i,
  /\bmusic\b$/i,
];

function isAggregatorOrLabel(name: string): boolean {
  const clean = (name || '').trim();
  if (!clean || clean.length < 2) return true;
  return AGGREGATOR_CHANNEL_PATTERNS.some((re) => re.test(clean));
}

function upgradeArtistAvatarUrl(url: string): string {
  if (!url) return '';
  // Upgrade Google/YT Music artist portrait thumbnails to crisp high-res square/banner
  if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
    return url
      .replace(/=w\d+-h\d+[^&?\s]*/i, '=w720-h720-l90-rj')
      .replace(/=s\d+-c[^&?\s]*/i, '=s720-c');
  }
  return url;
}

async function fetchRealArtistAvatars(artistNames: string[]): Promise<string[]> {
  if (artistNames.length === 0) return [];
  const results = await Promise.all(
    artistNames.slice(0, 4).map(async (artistName) => {
      try {
        const hits = await apiSearchArtists(artistName);
        if (!Array.isArray(hits) || hits.length === 0) return '';
        const lowerTarget = artistName.toLowerCase().trim();
        const best =
          hits.find((h) => (h.name || '').toLowerCase().trim() === lowerTarget) ||
          hits.find((h) => !isAggregatorOrLabel(h.name || '')) ||
          hits[0];
        const rawUrl = best?.avatarUrl || best?.thumbnailUrl || '';
        return upgradeArtistAvatarUrl(rawUrl);
      } catch {
        return '';
      }
    })
  );
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of results) {
    if (url && !seen.has(url)) {
      seen.add(url);
      unique.push(url);
      if (unique.length >= 3) break;
    }
  }
  return unique;
}

function parsePopularityScore(track: Track): number {
  if (typeof track.playbackCount === 'number' && track.playbackCount > 0) return track.playbackCount;
  if (track.views) {
    const m = String(track.views).replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
    if (m) {
      const n = parseFloat(m[1]) || 0;
      const mult = m[2]?.toUpperCase() === 'B' ? 1e9 : m[2]?.toUpperCase() === 'M' ? 1e6 : m[2]?.toUpperCase() === 'K' ? 1e3 : 1;
      return n * mult;
    }
  }
  return 0;
}

const inflightByGenre = new Map<string, Promise<WeeklyGenreMix | null>>();

export async function generateWeeklyGenreMix(
  genreId: string,
  language: SupportedLanguage
): Promise<WeeklyGenreMix | null> {
  const existingInflight = inflightByGenre.get(genreId);
  if (existingInflight) return existingInflight;

  const task = (async (): Promise<WeeklyGenreMix | null> => {
    const sub = getSubgenreById(genreId);
    if (!sub) return null;

    const localized = getLocalizedSubgenre(sub, language);
    const nowMs = Date.now();
    const weekSeed = getCurrentWeekSeed(nowMs);
    const queryIdx = Math.abs(weekSeed) % Math.max(1, sub.searchQueries.length);
    const primaryQuery = sub.searchQueries[queryIdx] || sub.name;
    const secondaryQuery = sub.searchQueries[(queryIdx + 1) % Math.max(1, sub.searchQueries.length)];

    try {
      const [primaryTracks, secondaryTracks] = await Promise.all([
        apiGetGenreTracks(primaryQuery).catch(() => []),
        secondaryQuery && secondaryQuery !== primaryQuery
          ? apiGetGenreTracks(secondaryQuery).catch(() => [])
          : Promise.resolve([]),
      ]);

      // Deduplicate by sourceId / normalized title+artist
      const seen = new Set<string>();
      const merged: Track[] = [];
      for (const tr of [...primaryTracks, ...secondaryTracks]) {
        const key = (tr.sourceId || `${tr.title}-${tr.artist}`).toLowerCase().trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push(tr);
      }

      if (merged.length === 0) return null;

      // Rank tracks by popularity & filter out promo/visualizer channels (Trap Nation, NCS, UKF, etc.)
      const rankedByPopularity = [...merged].sort((a, b) => parsePopularityScore(b) - parsePopularityScore(a));
      const topArtists: string[] = [];
      const fallbackArtworks: string[] = [];
      const seenArt = new Set<string>();
      const seenArtists = new Set<string>();

      for (const tr of rankedByPopularity) {
        const candidates =
          Array.isArray(tr.artists) && tr.artists.length > 0
            ? tr.artists
            : (tr.artist || '').split(/,|&|feat\.|ft\./i);
        const mainArtist = candidates
          .map((s) => s.trim())
          .find((s) => s && !isAggregatorOrLabel(s));

        if (mainArtist && !seenArtists.has(mainArtist.toLowerCase())) {
          seenArtists.add(mainArtist.toLowerCase());
          if (topArtists.length < 4) topArtists.push(mainArtist);
          const art = tr.artworkUrl || tr.thumbnail || '';
          // Only keep non-YouTube-16:9-visualizer track covers as fallback
          const isLikelyVisualizerThumb = art.includes('ytimg.com') && isAggregatorOrLabel(tr.artist || '');
          if (art && !isLikelyVisualizerThumb && !seenArt.has(art) && fallbackArtworks.length < 3) {
            seenArt.add(art);
            fallbackArtworks.push(art);
          }
        }
        if (topArtists.length >= 4 && fallbackArtworks.length >= 3) break;
      }

      // Fetch real official artist portraits from YouTube Music so cards show actual artists, never Trap Nation / NCS logos
      const artistAvatars = await fetchRealArtistAvatars(topArtists);
      const coverArtworks: string[] = [...artistAvatars];
      for (const fb of fallbackArtworks) {
        if (coverArtworks.length >= 3) break;
        if (!coverArtworks.includes(fb)) coverArtworks.push(fb);
      }

      const displayArtists = topArtists.slice(0, 3);

      // Mix tracks cleanly with deterministic weekly shuffle, capping at 28 tracks
      const curated = seededShuffle(merged, weekSeed + genreId.length).slice(0, 28).map((tr, i) => ({
        ...tr,
        number: i + 1,
      }));

      const title = getCreativeTitle(genreId, localized.name, language, weekSeed);
      const moreSuffix = AND_MORE_BY_LANG[language] || '& more';
      const subtitle =
        displayArtists.length > 0
          ? `${displayArtists.join(', ')} ${moreSuffix}`
          : localized.tagline;

      const mix: WeeklyGenreMix = {
        genreId,
        title,
        genreLabel: localized.name,
        subtitle,
        generatedAt: nowMs,
        weekSeed,
        coverArtworks,
        topArtists: displayArtists,
        tracks: curated,
      };

      const all = loadWeeklyGenreMixes();
      all[genreId] = mix;
      saveWeeklyGenreMixes(all);
      return mix;
    } catch (err) {
      console.warn(`[WeeklyGenreMix] Failed for ${genreId}:`, err);
      return null;
    }
  })();

  inflightByGenre.set(genreId, task);
  try {
    return await task;
  } finally {
    inflightByGenre.delete(genreId);
  }
}

export function refreshMixTitlesForLanguage(
  mixes: Record<string, WeeklyGenreMix>,
  language: SupportedLanguage
): Record<string, WeeklyGenreMix> {
  const moreSuffix = AND_MORE_BY_LANG[language] || '& more';
  const next: Record<string, WeeklyGenreMix> = {};
  for (const [id, mix] of Object.entries(mixes)) {
    const sub = getSubgenreById(id);
    const localized = sub ? getLocalizedSubgenre(sub, language) : null;
    const genreLabel = localized?.name || mix.genreLabel;
    next[id] = {
      ...mix,
      genreLabel,
      title: getCreativeTitle(id, genreLabel, language, mix.weekSeed),
      subtitle:
        mix.topArtists.length > 0
          ? `${mix.topArtists.join(', ')} ${moreSuffix}`
          : localized?.tagline || mix.subtitle,
    };
  }
  return next;
}
