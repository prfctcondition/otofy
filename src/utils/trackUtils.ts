// Universal track title and artist parser for frontend components and stores.

export const KNOWN_ARTISTS_WITH_COMMA = [
  'Tyler, The Creator',
  'Earth, Wind & Fire',
  'Crosby, Stills, Nash & Young',
  'Emerson, Lake & Palmer',
  'Blood, Sweat & Tears',
  'Tony, Toni, Toné!',
  'Король и Шут',
  'Время и Стекло',
  'Потап и Настя',
  'Miyagi & Andy Panda',
  'Miyagi & Эндшпиль',
  'HammAli & Navai',
  'Artik & Asti',
  'K/DA',
  'AC/DC',
];

export const KNOWN_TRANSLITERATED_ARTISTS: Record<string, string> = {
  'мейсон': 'Mason',
  'скриллекс': 'Skrillex',
  'дипло': 'Diplo',
  'эминем': 'Eminem',
  'дрейк': 'Drake',
  'кендрик ламар': 'Kendrick Lamar',
  'тейлор свифт': 'Taylor Swift',
  'канье уэст': 'Kanye West',
  'билли айлиш': 'Billie Eilish',
  'зе викенд': 'The Weeknd',
  'дафт панк': 'Daft Punk',
  'продиджи': 'The Prodigy',
  'нирвана': 'Nirvana',
  'металлика': 'Metallica',
  'рамштайн': 'Rammstein',
  'линкин парк': 'Linkin Park',
};

export function normalizeLocalizedArtistName(name: string): string {
  const trimmed = (name || '').trim();
  const mapped = KNOWN_TRANSLITERATED_ARTISTS[trimmed.toLowerCase()];
  return mapped || trimmed;
}

const COMMA_PLACEHOLDER = '___COMMA_PLACEHOLDER___';
const AMP_PLACEHOLDER = '___AMP_PLACEHOLDER___';
const RU_AND_PLACEHOLDER = '___RU_AND_PLACEHOLDER___';

export function escapeRegexLiteral(str: string): string {
  return str.replace(/[.\x2a+?^${}()|[\]\\-]/g, '\\$&');
}

// Pre-compiled module-level RegExps (compiled ONCE instead of per-track)
const RE_TOPIC_SUFFIX = /\s{0,}-\s{0,}topic$/i;
const RE_VEVO_SUFFIX = /vevo$/i;
const RE_OFFICIAL_SUFFIX = /\s{0,}official$/i;
const RE_MIX_SUFFIX = /\s{0,}mix$/i;
const RE_BRACKET_TAGS =
  /\[\s{0,}(copyright\s{0,}free|no\s{0,}copyright|ncs(\s{0,}release)?|free(\s{0,}download)?|official\s{0,}(music\s{0,})?video|official\s{0,}audio|lyrics?\s{0,}(video)?|lyric\s{0,}(music\s{0,})?video|hd|4k|hq|audio|visualizer)\s{0,}\]/gi;
const RE_PAREN_TAGS =
  /\(\s{0,}(copyright\s{0,}free|no\s{0,}copyright|ncs(\s{0,}release)?|free(\s{0,}download)?|official\s{0,}(music\s{0,})?video|official\s{0,}audio|lyrics?\s{0,}(video)?|lyric\s{0,}(music\s{0,})?video|hd|4k|hq|audio|visualizer)\s{0,}\)/gi;
const RE_MULTI_SPACE = /\s+/g;
const RE_LEADING_DASH_SEP = /^\s{0,}[-–—]\s{0,}/;
const RE_PIPE_TRAILER = /\s{0,}\|\s{0,}[^|]+$/;
const RE_SURROUND_QUOTES = /^["'«]([\s\S]{0,})["'»]$/;
const RE_BEAT_PREFIX = /^\[\s{0,}(free|prod\.?)\s{0,}\]\s{0,}/i;
const RE_TYPE_BEAT_SUFFIX = /\s{0,}type\s{0,}beat$/i;

const RE_COMMA_GLOBAL = /,/g;
const RE_AMP_GLOBAL = /&/g;
const RE_RU_AND_GLOBAL = /\s+и\s+/gi;
const RE_COMMA_PLACEHOLDER = new RegExp(COMMA_PLACEHOLDER, 'g');
const RE_AMP_PLACEHOLDER = new RegExp(AMP_PLACEHOLDER, 'g');
const RE_RU_AND_PLACEHOLDER = new RegExp(RU_AND_PLACEHOLDER, 'g');
const RE_ARTIST_SPLIT = /(?:,|\s+\/\s+|;|&|\s+и\s+|\s+and\s+|\b(?:feat\.?|ft\.?|featuring)\b)/i;
const RE_KNOWN_ARTISTS_WITH_COMMA = new RegExp(
  [...KNOWN_ARTISTS_WITH_COMMA]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegexLiteral)
    .join('|'),
  'gi'
);

const RE_SC_TRAILING_DIGITS = /(\d+)$/;
const RE_YT_TRAILING_ID = /([a-zA-Z0-9_-]{11})$/;
const RE_PREFIX_DM_MULTI = /^dm-(?:yt-|sc-)?\d+-\d+-/;
const RE_PREFIX_DM_SINGLE = /^dm-(?:yt-|sc-)?\d+-/;
const RE_PREFIX_ARTIST = /^artist-(?:yt|sc)-[^-]+-\d+-/;
const RE_PREFIX_ALBUM = /^album-(?:yt|sc)-\d+-/;
const RE_PREFIX_SOURCE = /^(?:sc-|yt-|dm-)/;

const RE_NON_ALNUM_UNICODE = /[^\p{L}\p{N}]/gu;
const RE_NON_ALNUM_SPACE_UNICODE = /[^\p{L}\p{N}]+/gu;
const RE_CANONICAL_TITLE_TAGS =
  /\s{0,}[\(\[]\s{0,}(remaster(ed)?(\s{0,}\d{4})?|digital\s{0,}remaster|\d{4}\s{0,}remaster|deluxe(\s{0,}edition)?|bonus\s{0,}track|official\s{0,}(video|audio)|visualizer)\s{0,}[\)\]]/gi;

const INVALID_ARTISTS = new Set([
  'unknown artist',
  'unknown',
  'song',
  'video',
  'single',
  'ep',
  'album',
  'various artists',
  'track',
  'audio',
  'undefined',
  'null',
]);

const SPLIT_SEPARATORS = [' - ', ' – ', ' — ', ' // '];

const isGenericChannel = (name: string): boolean => {
  const l = name.toLowerCase();
  return (
    l.includes('records') ||
    l.includes('nation') ||
    l.includes('city') ||
    l.includes('trap') ||
    l.includes('chill') ||
    l.includes('upload') ||
    l.includes('leak')
  );
};

export function cleanArtistAndTitle(
  rawTitle: string,
  rawArtist?: string,
  channelTitle?: string
): { title: string; artist: string } {
  let title = (rawTitle || '').trim();
  let artist = (rawArtist || '').trim();
  const channel = (channelTitle || '')
    .trim()
    .replace(RE_TOPIC_SUFFIX, '')
    .replace(RE_VEVO_SUFFIX, '')
    .replace(RE_OFFICIAL_SUFFIX, '')
    .replace(RE_MIX_SUFFIX, '')
    .trim();

  // Strip useless video upload tags, but KEEP music mix versions (slowed, sped up, remix, reverb, instrumental)
  title = title
    .replace(RE_BRACKET_TAGS, '')
    .replace(RE_PAREN_TAGS, '')
    .replace(RE_MULTI_SPACE, ' ')
    .trim();

  // Clean channel/reposter clutter from artist
  artist = artist
    .replace(RE_TOPIC_SUFFIX, '')
    .replace(RE_VEVO_SUFFIX, '')
    .replace(RE_OFFICIAL_SUFFIX, '')
    .trim();

  if (INVALID_ARTISTS.has(artist.toLowerCase())) {
    artist = '';
  }

  // If artist is already valid and not a generic channel:
  if (artist && !isGenericChannel(artist)) {
    if (title.length > artist.length && title.slice(0, artist.length).toLowerCase() === artist.toLowerCase()) {
      const rest = title.slice(artist.length);
      const sepMatch = RE_LEADING_DASH_SEP.exec(rest);
      if (sepMatch) {
        title = rest.slice(sepMatch[0].length).trim();
      }
    }
  } else {
    // Artist is missing or generic channel: attempt to extract "Artist - Title" from video title
    for (const sep of SPLIT_SEPARATORS) {
      if (title.includes(sep)) {
        const parts = title.split(sep);
        if (parts.length >= 2) {
          const potentialArtist = parts[0].trim();
          const potentialTitle = parts.slice(1).join(sep).trim();
          if (potentialArtist.length > 0 && potentialTitle.length > 0 && potentialArtist.length < 50) {
            artist = potentialArtist;
            title = potentialTitle;
            break;
          }
        }
      }
    }
  }

  // Final cleanup of surrounding quotes and YouTube trailer pipe tags
  title = title
    .replace(RE_PIPE_TRAILER, '')
    .replace(RE_SURROUND_QUOTES, '$1')
    .trim();

  // Clean common beat/freestyle tags from artist
  artist = artist
    .replace(RE_BEAT_PREFIX, '')
    .replace(RE_TYPE_BEAT_SUFFIX, '')
    .replace(RE_SURROUND_QUOTES, '$1')
    .replace(RE_OFFICIAL_SUFFIX, '')
    .trim();

  // If artist is still unknown/empty, fallback to channel title
  if (!artist || INVALID_ARTISTS.has(artist.toLowerCase())) {
    if (channel && !INVALID_ARTISTS.has(channel.toLowerCase()) && !isGenericChannel(channel)) {
      artist = channel;
    }
  }

  if (!artist || INVALID_ARTISTS.has(artist.toLowerCase())) {
    artist = channel || 'Unknown Artist';
  }
  if (!title) {
    title = 'Untitled';
  }

  const normalizedParts = splitArtists(artist);
  if (normalizedParts.length > 0) {
    artist = normalizedParts.join(', ');
  }

  return { title, artist };
}

export function splitArtists(artistString?: string, explicitArtists?: string[]): string[] {
  if (Array.isArray(explicitArtists) && explicitArtists.length > 0) {
    const cleaned = explicitArtists
      .flatMap((a) => {
        const trimmed = (a || '').trim();
        if (!trimmed) return [];
        // Preserve structured artist names containing stylized slashes (e.g. K/DA, AC/DC)
        if (/^[^\s,;&]+\/[^\s,;&]+$/.test(trimmed)) {
          return [trimmed];
        }
        return splitArtists(trimmed);
      })
      .map((s) => normalizeLocalizedArtistName(s))
      .filter(Boolean);
    const seenExplicit = new Set<string>();
    const deduped: string[] = [];
    for (const item of cleaned) {
      const low = item.toLowerCase();
      if (!seenExplicit.has(low)) {
        seenExplicit.add(low);
        deduped.push(item);
      }
    }
    if (deduped.length > 0) return deduped;
  }
  if (!artistString || typeof artistString !== 'string') return [];

  // Fast path: no split delimiters at all
  if (!RE_ARTIST_SPLIT.test(artistString)) {
    const single = normalizeLocalizedArtistName(artistString);
    return [single];
  }

  let escaped = artistString;
  if (escaped.includes(',') || escaped.includes('&') || escaped.includes(' и ') || escaped.includes(' И ')) {
    escaped = escaped.replace(RE_KNOWN_ARTISTS_WITH_COMMA, (match) =>
      match
        .replace(RE_COMMA_GLOBAL, COMMA_PLACEHOLDER)
        .replace(RE_AMP_GLOBAL, AMP_PLACEHOLDER)
        .replace(RE_RU_AND_GLOBAL, RU_AND_PLACEHOLDER)
    );
  }

  const rawParts = escaped
    .split(RE_ARTIST_SPLIT)
    .map((s) =>
      normalizeLocalizedArtistName(
        s
          .replace(RE_COMMA_PLACEHOLDER, ',')
          .replace(RE_AMP_PLACEHOLDER, '&')
          .replace(RE_RU_AND_PLACEHOLDER, ' и ')
          .trim()
      )
    )
    .filter((s) => s.length > 0);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of rawParts) {
    const lower = part.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(part);
    }
  }

  return result.length > 0 ? result : [normalizeLocalizedArtistName(artistString)];
}

export function extractCanonicalTrackId(id: string | undefined | null): string {
  if (!id) return '';
  if (id.startsWith('sc-') || id.startsWith('dm-sc-') || id.includes('-sc-')) {
    const scMatch = id.match(RE_SC_TRAILING_DIGITS);
    if (scMatch) return scMatch[1];
  }
  const ytMatch = id.match(RE_YT_TRAILING_ID);
  if (ytMatch) return ytMatch[1];

  return id
    .replace(RE_PREFIX_DM_MULTI, '')
    .replace(RE_PREFIX_DM_SINGLE, '')
    .replace(RE_PREFIX_ARTIST, '')
    .replace(RE_PREFIX_ALBUM, '')
    .replace(RE_PREFIX_SOURCE, '')
    .trim();
}

export interface MinimalTrackInfo {
  id?: string;
  title?: string;
  artist?: string;
  sourceId?: string;
  durationSec?: number;
}

const normalizeAlphaNum = (s: string): string =>
  (s || '').toLowerCase().replace(RE_NON_ALNUM_UNICODE, '');

export function getNormalizedTrackKey(track: MinimalTrackInfo): string | null {
  const { title, artist } = cleanArtistAndTitle(track.title || '', track.artist || '');
  const normT = normalizeAlphaNum(title);
  const normA = normalizeAlphaNum(artist);
  return normT.length >= 2 && normA.length >= 2 ? `${normT}\0${normA}` : null;
}

export interface TrackDedupeIndex {
  has: (track: MinimalTrackInfo) => boolean;
  add: (track: MinimalTrackInfo) => void;
  hasOrAdd: (track: MinimalTrackInfo) => boolean;
}

/**
 * O(N) track deduplication index matching exact `areTracksDuplicate` semantics.
 * Uses Set<string> for id, sourceId, canonicalId, and Map<string, number[]> buckets for title+artist+duration tolerance.
 */
export function createTrackDedupeIndex(initialTracks?: MinimalTrackInfo[]): TrackDedupeIndex {
  const seenIds = new Set<string>();
  const seenSourceIds = new Set<string>();
  const seenCanonicalIds = new Set<string>();
  const metaBuckets = new Map<string, number[]>();

  const has = (track: MinimalTrackInfo): boolean => {
    if (!track) return false;
    if (track.id && seenIds.has(track.id)) return true;
    if (track.sourceId && seenSourceIds.has(track.sourceId)) return true;

    const cid = extractCanonicalTrackId(track.sourceId || track.id);
    if (cid && seenCanonicalIds.has(cid)) return true;

    const mk = getNormalizedTrackKey(track);
    if (mk) {
      const durations = metaBuckets.get(mk);
      if (durations && durations.length > 0) {
        const dur = typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : -1;
        if (dur < 0) return true;
        for (let i = 0; i < durations.length; i++) {
          const d = durations[i];
          if (d < 0 || Math.abs(d - dur) <= 6) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const add = (track: MinimalTrackInfo): void => {
    if (!track) return;
    if (track.id) seenIds.add(track.id);
    if (track.sourceId) seenSourceIds.add(track.sourceId);
    const cid = extractCanonicalTrackId(track.sourceId || track.id);
    if (cid) seenCanonicalIds.add(cid);

    const mk = getNormalizedTrackKey(track);
    if (mk) {
      const dur = typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : -1;
      const bucket = metaBuckets.get(mk);
      if (bucket) {
        bucket.push(dur);
      } else {
        metaBuckets.set(mk, [dur]);
      }
    }
  };

  const hasOrAdd = (track: MinimalTrackInfo): boolean => {
    if (has(track)) return true;
    add(track);
    return false;
  };

  if (initialTracks && initialTracks.length > 0) {
    for (let i = 0; i < initialTracks.length; i++) {
      add(initialTracks[i]);
    }
  }

  return { has, add, hasOrAdd };
}

export function areTracksDuplicate(a: Record<string, any>, b: Record<string, any>): boolean {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;

  if (a.sourceId && b.sourceId && a.sourceId === b.sourceId) return true;

  const cidA = extractCanonicalTrackId(a.sourceId || a.id);
  const cidB = extractCanonicalTrackId(b.sourceId || b.id);
  if (cidA && cidB && cidA === cidB) return true;

  const { title: tA, artist: aA } = cleanArtistAndTitle(a.title || '', a.artist || '');
  const { title: tB, artist: aB } = cleanArtistAndTitle(b.title || '', b.artist || '');

  const normTA = normalizeAlphaNum(tA);
  const normTB = normalizeAlphaNum(tB);
  const normAA = normalizeAlphaNum(aA);
  const normAB = normalizeAlphaNum(aB);

  if (normTA.length >= 2 && normTA === normTB && normAA.length >= 2 && normAA === normAB) {
    if (
      typeof a.durationSec === 'number' &&
      a.durationSec > 0 &&
      typeof b.durationSec === 'number' &&
      b.durationSec > 0
    ) {
      return Math.abs(a.durationSec - b.durationSec) <= 6;
    }
    return true;
  }

  return false;
}

export function filterUniqueTracks<T extends Record<string, any>>(tracks: T[]): T[] {
  if (!tracks || tracks.length <= 1) return tracks ? [...tracks] : [];
  const index = createTrackDedupeIndex();
  const result: T[] = [];
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (!index.hasOrAdd(track)) {
      result.push(track);
    }
  }
  return result;
}

export function getTrackCanonicalKey(rawTitle: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .toLowerCase()
    .replace(RE_CANONICAL_TITLE_TAGS, '')
    .replace(RE_NON_ALNUM_SPACE_UNICODE, ' ')
    .trim();
}

export default {
  cleanArtistAndTitle,
  splitArtists,
  normalizeLocalizedArtistName,
  KNOWN_ARTISTS_WITH_COMMA,
  extractCanonicalTrackId,
  areTracksDuplicate,
  filterUniqueTracks,
  escapeRegexLiteral,
  getTrackCanonicalKey,
  getNormalizedTrackKey,
  createTrackDedupeIndex,
};
