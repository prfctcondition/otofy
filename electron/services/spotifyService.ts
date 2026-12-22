import innertubeService, {
  extractStructuredArtists,
  extractThumbnailUrl,
  parseDurationToSec,
} from './innertubeService.js';
import scResolver from './scResolver.js';
import { cleanArtistAndTitle, splitArtists } from './trackParser.js';

export interface SpotifyTrackItem {
  title: string;
  artist: string;
  artists?: string[];
  durationMs: number;
  durationSec: number;
  previewUrl?: string;
  uri?: string;
  excludeSourceIds?: string[];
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
  source: 'YT' | 'SC';
  sourceLabel: string;
  sourceId: string;
  externalUrl?: string;
  artworkUrl?: string;
  thumbnail?: string;
  iconName: string;
  gradientFrom: string;
  gradientTo: string;
  confidence?: number;
  matchedTitle?: string;
  matchedArtist?: string;
}

export interface SpotifyMatchSummary {
  tracks: MatchedTrackResult[];
  total: number;
  matchedCount: number;
  skippedCount: number;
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

interface InternalMatchCandidate {
  id: string;
  title: string;
  rawTitle: string;
  artist: string;
  artists: string[];
  channelName: string;
  duration: string;
  durationSec: number;
  source: 'YT' | 'SC';
  sourceLabel: string;
  sourceKind: 'yt_song' | 'yt_music_video' | 'yt_video' | 'sc';
  sourceId: string;
  externalUrl: string;
  artworkUrl?: string;
  thumbnail?: string;
  isOfficialChannel?: boolean;
  views?: number;
}

interface ScoredMatchCandidate extends InternalMatchCandidate {
  passesTitleGate: boolean;
  isAutoEligible: boolean;
  artistMatched: boolean;
  hasDisallowedModifier: boolean;
  hasSoftPenalty: boolean;
  confidence: number;
  durationDiff: number;
}

const INVALID_CANDIDATE_ARTISTS = new Set([
  '',
  'unknown artist',
  'unknown',
  'various artists',
  'youtube',
  'youtube music',
  'soundcloud',
  'untitled',
]);

const TITLE_NOISE_STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'ft',
  'feat',
  'featuring',
  'official',
  'audio',
  'video',
  'visualizer',
  'lyrics',
  'lyric',
  'hd',
  'hq',
  'explicit',
  'clean',
  'prod',
  'by',
  'bonus',
  'track',
  'remaster',
  'remastered',
  'version',
]);

const DISALLOWED_VERSION_PATTERNS: Array<{ key: string; pattern: RegExp }> = [
  { key: 'slowed', pattern: /\bslowed\b/i },
  { key: 'reverb', pattern: /\breverb\b/i },
  { key: 'sped_up', pattern: /\bsped[\s-]*up\b|\bspeed[\s-]*up\b/i },
  { key: 'nightcore', pattern: /\bnightcore\b/i },
  { key: '8d', pattern: /\b8d(?:\s+audio)?\b/i },
  { key: 'bass_boosted', pattern: /\bbass[\s-]*boost(?:ed)?\b/i },
  { key: 'karaoke', pattern: /\bkaraoke\b/i },
  { key: 'reaction', pattern: /\breaction\b|\bfirst\s+time\s+hearing\b/i },
  { key: 'instrumental', pattern: /\binstrumental\b/i },
  { key: 'cover', pattern: /\bcover\b/i },
  { key: 'remix', pattern: /\bremix\b/i },
  { key: 'mashup', pattern: /\bmashup\b/i },
  { key: 'bootleg', pattern: /\bbootleg\b/i },
  { key: 'type_beat', pattern: /\btype[\s-]*beat\b|\bfree[\s-]*beat\b/i },
  { key: 'pitched', pattern: /\bpitched\s*(?:up|down)\b/i },
  { key: 'hour_loop', pattern: /\b(?:1|10)\s*hours?\b|\bhour\s*loop\b|\bfull\s*album\b|\bmegamix\b/i },
  { key: 'tribute', pattern: /\btribute\b/i },
  { key: 'live', pattern: /\blive\s+(?:at|from|in|session|performance|version)\b|\(\s*live\s*\)|\[\s*live\s*\]/i },
];

const SOFT_REUPLOAD_OR_LYRICS_PATTERN =
  /\blyrics?\s*(?:video|on\s*screen)?\b|\bwith\s*lyrics\b|\breupload\b|\bre-upload\b|\bfan[\s-]*upload\b/i;

// Arabic, Hebrew, Devanagari, Bengali, Gurmukhi-Malayalam, Thai, Lao, Myanmar, Khmer scripts
const UNEXPECTED_FOREIGN_SCRIPT_REGEX =
  /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0D7F\u0E00-\u0E7F\u0E80-\u0EFF\u1000-\u109F\u1780-\u17FF]/;

function extractLatinArtistAlias(name: string): string | null {
  if (!name) return null;
  // Handle underground artist names with decorative CJK/symbol prefixes glued to Latin (e.g. "綺jakelaurent" -> "jakelaurent")
  const hasNonAscii = /[^\x00-\x7F]/.test(name);
  if (!hasNonAscii) return null;
  const latinParts = name.match(/[A-Za-z][A-Za-z0-9._-]{2,}/g);
  if (!latinParts || latinParts.length === 0) return null;
  const joined = latinParts.join(' ').trim();
  return joined.length >= 3 && joined.toLowerCase() !== name.trim().toLowerCase() ? joined : null;
}

function normalizeMatchText(text: string): string {
  return (text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’`]/g, '');
}

function stripCoreTitleNoise(rawTitle: string): string {
  let out = (rawTitle || '').normalize('NFKC').trim();
  out = out
    .replace(/[\(\[]\s*(?:ft\.?|feat\.?|featuring|with)\s+[^\)\]]+[\)\]]/gi, '')
    .replace(
      /[\(\[]\s*(?:bonus\s*track|deluxe(?:\s*edition)?|explicit|clean|single\s*version|album\s*version|radio\s*edit|(?:\d{4}\s*)?remaster(?:ed)?|official\s*(?:music\s*)?(?:video|audio)|music\s*video|lyrics?\s*(?:video)?|audio|visualizer|hd|hq|prod\.?\s+[^\)\]]*)\s*[\)\]]/gi,
      ''
    )
    .replace(/\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?$/i, '')
    .replace(/\s+(?:ft\.?|feat\.?|featuring)\s+.+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return out || (rawTitle || '').trim();
}

function tokenizeTitle(text: string, dropStopwords: boolean): string[] {
  const raw = normalizeMatchText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!dropStopwords) {
    return Array.from(new Set(raw));
  }
  const filtered = raw.filter(
    (tok) => !TITLE_NOISE_STOPWORDS.has(tok) && (tok.length >= 2 || /^\d+$/.test(tok) || raw.length <= 2)
  );
  if (filtered.length > 0) return Array.from(new Set(filtered));
  const nonEmpty = raw.filter((tok) => tok.length >= 1);
  return Array.from(new Set(nonEmpty));
}

function tokenizeSimple(text: string): string[] {
  return Array.from(
    new Set(
      normalizeMatchText(text)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((tok) => tok.length >= 2 || /^\d+$/.test(tok))
    )
  );
}

function collectSpotifyArtists(spTrack: SpotifyTrackItem): string[] {
  const rawNames: string[] = [];
  if (Array.isArray(spTrack.artists)) {
    rawNames.push(...spTrack.artists);
  }
  if (spTrack.artist) {
    rawNames.push(...splitArtists(spTrack.artist));
  }
  const featMatch = spTrack.title?.match(/[\(\[]\s*(?:ft\.?|feat\.?|featuring|with)\s+([^\)\]]+)[\)\]]/i);
  if (featMatch && featMatch[1]) {
    rawNames.push(...splitArtists(featMatch[1]));
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of rawNames) {
    const clean = (name || '').trim();
    const low = clean.toLowerCase();
    if (!clean || INVALID_CANDIDATE_ARTISTS.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push(clean);

    const latinAlias = extractLatinArtistAlias(clean);
    if (latinAlias) {
      const aliasLow = latinAlias.toLowerCase();
      if (!INVALID_CANDIDATE_ARTISTS.has(aliasLow) && !seen.has(aliasLow)) {
        seen.add(aliasLow);
        out.push(latinAlias);
      }
    }
  }
  return out;
}

function getRequestedVersionModifiers(spTrack: SpotifyTrackItem): Set<string> {
  const combined = `${spTrack.title || ''} ${spTrack.artist || ''}`;
  const requested = new Set<string>();
  for (const mod of DISALLOWED_VERSION_PATTERNS) {
    if (mod.pattern.test(combined)) {
      requested.add(mod.key);
    }
  }
  if (requested.has('slowed')) requested.add('reverb');
  if (requested.has('reverb')) requested.add('slowed');
  return requested;
}

function scoreSpotifyCandidate(
  spTrack: SpotifyTrackItem,
  spCoreTitle: string,
  spTitleTokens: string[],
  spArtists: string[],
  requestedModifiers: Set<string>,
  cand: InternalMatchCandidate
): ScoredMatchCandidate {
  // Reject candidates in completely unrelated foreign scripts (e.g. Arabic/Hindi/Thai)
  // when neither the Spotify title nor artist contains that script.
  const spCombinedText = `${spTrack.title || ''} ${spTrack.artist || ''} ${(spTrack.artists || []).join(' ')}`;
  const spHasForeignScript = UNEXPECTED_FOREIGN_SCRIPT_REGEX.test(spCombinedText);
  if (
    !spHasForeignScript &&
    (UNEXPECTED_FOREIGN_SCRIPT_REGEX.test(cand.rawTitle || '') ||
      UNEXPECTED_FOREIGN_SCRIPT_REGEX.test(cand.title || '') ||
      UNEXPECTED_FOREIGN_SCRIPT_REGEX.test(cand.artist || '') ||
      UNEXPECTED_FOREIGN_SCRIPT_REGEX.test(cand.channelName || ''))
  ) {
    return {
      ...cand,
      passesTitleGate: false,
      isAutoEligible: false,
      artistMatched: false,
      hasDisallowedModifier: false,
      hasSoftPenalty: false,
      confidence: 0,
      durationDiff: 999,
    };
  }

  const candCoreTitle = stripCoreTitleNoise(cand.title);
  const candRawCoreTitle = stripCoreTitleNoise(cand.rawTitle);

  const candTitleTokenSet = new Set([
    ...tokenizeTitle(candCoreTitle, false),
    ...tokenizeTitle(candRawCoreTitle, false),
  ]);
  const candCoreTokenCount = Math.max(tokenizeTitle(candCoreTitle, true).length, 1);

  const strippedSpTitle = normalizeMatchText(spCoreTitle).replace(/[^\p{L}\p{N}]/gu, '');
  const strippedCandTitle = normalizeMatchText(candCoreTitle).replace(/[^\p{L}\p{N}]/gu, '');
  const strippedCandRawTitle = normalizeMatchText(candRawCoreTitle).replace(/[^\p{L}\p{N}]/gu, '');

  const isExactTitleMatch =
    strippedSpTitle.length >= 2 &&
    (strippedCandTitle === strippedSpTitle || strippedCandRawTitle.endsWith(strippedSpTitle));
  const isSubstringTitleMatch =
    strippedSpTitle.length >= 4 &&
    (strippedCandTitle.includes(strippedSpTitle) || strippedCandRawTitle.includes(strippedSpTitle));

  const matchedTitleTokens = spTitleTokens.filter((tok) => candTitleTokenSet.has(tok)).length;
  const titleCoverage = spTitleTokens.length > 0 ? matchedTitleTokens / spTitleTokens.length : 0;

  // Check artist match against real extracted metadata/channel first, then raw title (for "ARTIST - TRACK" uploads)
  const cleanMetaArtist = INVALID_CANDIDATE_ARTISTS.has((cand.artist || '').trim().toLowerCase())
    ? ''
    : cand.artist.trim();
  const cleanMetaArtists = (cand.artists || []).filter(
    (a) => a && !INVALID_CANDIDATE_ARTISTS.has(a.trim().toLowerCase())
  );
  const cleanChannel = INVALID_CANDIDATE_ARTISTS.has((cand.channelName || '').trim().toLowerCase())
    ? ''
    : cand.channelName.trim();

  const metaArtistTokens = new Set(
    tokenizeSimple([cleanMetaArtist, ...cleanMetaArtists, cleanChannel].filter(Boolean).join(' '))
  );
  const titleAndRawTokens = new Set(
    tokenizeSimple(`${cand.rawTitle || ''} ${cand.title || ''}`)
  );

  let artistMatchStrength: 'none' | 'partial' | 'title' | 'meta' = 'none';
  if (spArtists.length === 0) {
    artistMatchStrength = 'partial';
  } else {
    for (let i = 0; i < spArtists.length; i++) {
      const aTokens = tokenizeSimple(spArtists[i]);
      if (aTokens.length === 0) continue;
      const inMetaCount = aTokens.filter((t) => metaArtistTokens.has(t)).length;
      const inTitleCount = aTokens.filter((t) => titleAndRawTokens.has(t)).length;

      if (inMetaCount === aTokens.length) {
        artistMatchStrength = 'meta';
        break;
      }
      if (inTitleCount === aTokens.length) {
        artistMatchStrength = 'title';
      } else if (i === 0 && (inMetaCount > 0 || inTitleCount > 0) && aTokens.length >= 2) {
        if (artistMatchStrength === 'none') artistMatchStrength = 'partial';
      }
    }
  }
  const artistMatched = artistMatchStrength === 'meta' || artistMatchStrength === 'title';

  // Zero-Garbage Title Gate: duration & source bonuses NEVER bypass missing title match
  let passesTitleGate = false;
  if (spTitleTokens.length === 0) {
    passesTitleGate = false;
  } else if (spTitleTokens.length <= 2) {
    passesTitleGate = titleCoverage >= 0.99 || isSubstringTitleMatch;
  } else {
    passesTitleGate =
      titleCoverage >= 0.7 ||
      isSubstringTitleMatch ||
      (artistMatched && titleCoverage >= 0.6);
  }

  const durationDiff =
    spTrack.durationSec > 0 && cand.durationSec > 0
      ? Math.abs(cand.durationSec - spTrack.durationSec)
      : spTrack.durationSec > 0
      ? 999
      : 0;

  if (!passesTitleGate) {
    return {
      ...cand,
      passesTitleGate: false,
      isAutoEligible: false,
      artistMatched,
      hasDisallowedModifier: false,
      hasSoftPenalty: false,
      confidence: 0,
      durationDiff,
    };
  }

  // Check unrequested version modifiers (slowed, reverb, nightcore, remix, cover, karaoke, live, reaction...)
  const candTextForMods = `${cand.rawTitle || ''} ${cand.title || ''}`;
  let hasDisallowedModifier = false;
  for (const mod of DISALLOWED_VERSION_PATTERNS) {
    if (mod.pattern.test(candTextForMods) && !requestedModifiers.has(mod.key)) {
      hasDisallowedModifier = true;
      break;
    }
  }
  const hasSoftPenalty =
    !hasDisallowedModifier &&
    SOFT_REUPLOAD_OR_LYRICS_PATTERN.test(candTextForMods) &&
    !/\blyrics?\b/i.test(spTrack.title || '');

  // Hard duration tolerance when Spotify provides duration: candidate MUST be within <= 5s
  const hasKnownDuration = spTrack.durationSec > 0;
  const durationWithinTolerance = hasKnownDuration
    ? cand.durationSec > 0 && durationDiff <= 5
    : true;

  // Priority ranking score among passing candidates:
  // 1. Artist match (strong bonus when Spotify artist matches)
  // 2. Minimal duration difference (0s > 1s > ... > 5s)
  // 3. Cleanliness (absence of unrequested modifiers / lyric video / reuploads)
  // 4. Official releases / verified or topic channels above fan reuploads
  let score = 0;
  if (isExactTitleMatch) score += 0.08;
  else if (titleCoverage >= 0.99) score += 0.06;
  else score += 0.03 * titleCoverage;

  const titlePrecision = Math.min(1, matchedTitleTokens / candCoreTokenCount);
  score += 0.02 * titlePrecision;

  // 1. Artist match weight (0 .. 0.40)
  if (artistMatchStrength === 'meta') score += 0.4;
  else if (artistMatchStrength === 'title') score += 0.36;
  else if (artistMatchStrength === 'partial') score += 0.14;

  // 2. Duration difference weight (0s = 0.24 down to 5s = 0.09)
  if (hasKnownDuration && durationWithinTolerance) {
    score += Math.max(0.05, 0.24 - durationDiff * 0.03);
  } else if (!hasKnownDuration) {
    score += 0.12;
  }

  // 3. Cleanliness (absence of unrequested modifiers)
  if (hasDisallowedModifier) {
    score -= 0.28;
  } else if (hasSoftPenalty) {
    score += 0.06;
  } else {
    score += 0.18;
  }

  // 4. Official release / verified / artist-uploaded channel above fan reuploads
  const lowChan = cleanChannel.toLowerCase();
  const looksLikeFanReupload = /\b(archive|reupload|re-upload|reposts?|lyrics?|backup)\b/i.test(lowChan);
  const channelMatchesTitleTokens =
    !looksLikeFanReupload &&
    cleanChannel.length >= 3 &&
    tokenizeSimple(cleanChannel).some((t) => titleAndRawTokens.has(t));

  if (cand.sourceKind === 'yt_song') {
    score += 0.09;
  } else if (cand.isOfficialChannel || channelMatchesTitleTokens) {
    score += 0.07;
  } else if (cand.sourceKind === 'sc' || cand.sourceKind === 'yt_music_video') {
    score += looksLikeFanReupload ? 0.02 : 0.05;
  } else {
    score += looksLikeFanReupload ? 0.01 : 0.03;
  }

  if (typeof cand.views === 'number' && cand.views >= 25_000) {
    score += 0.015;
  }

  const confidence = Math.max(0, Math.min(1, Number(score.toFixed(3))));
  // Short or purely numeric titles (e.g. "<888", "999", "Now") collide heavily with unrelated tracks;
  // NEVER auto-match them without an artist match.
  const isShortOrNumericTitle =
    strippedSpTitle.length <= 4 ||
    /^\d+$/.test(strippedSpTitle) ||
    (spTitleTokens.length <= 1 && strippedSpTitle.length <= 5);

  const hasArtistSignal = artistMatched || artistMatchStrength === 'partial';

  // Auto-eligible rules:
  // - If Spotify duration is known:
  //   * Short/numeric titles MUST match artist + duration <= 5s
  //   * Longer titles without artist match require strict duration (<= 2s), high title precision (>= 0.72), and no disallowed modifiers
  // - If Spotify duration is unknown: require strong title + artist match without modifiers
  const isAutoEligible = hasKnownDuration
    ? passesTitleGate &&
      durationWithinTolerance &&
      (spArtists.length === 0 ||
        hasArtistSignal ||
        (!isShortOrNumericTitle &&
          durationDiff <= 2 &&
          titlePrecision >= 0.72 &&
          !hasDisallowedModifier))
    : passesTitleGate && artistMatched && !hasDisallowedModifier && confidence >= 0.72;

  return {
    ...cand,
    passesTitleGate,
    isAutoEligible,
    artistMatched,
    hasDisallowedModifier,
    hasSoftPenalty,
    confidence,
    durationDiff,
  };
}

function mapYtMusicSearchItem(
  item: any,
  sourceKind: 'yt_song' | 'yt_music_video'
): InternalMatchCandidate | null {
  const vId = item?.id || item?.video_id;
  if (!vId || typeof vId !== 'string') return null;

  const rawTitle =
    (typeof item.title === 'string' ? item.title : item.title?.text) ||
    item.flex_columns?.[0]?.title?.text ||
    item.flex_columns?.[0]?.title?.runs?.map((r: any) => r.text).join('') ||
    'Untitled';

  // Extract REAL artist/channel only - NEVER substitute the Spotify artist or search query
  const meta = extractStructuredArtists(item, '', undefined);
  let candTitle = rawTitle.trim() || 'Untitled';
  let candArtist = meta.artist;
  let candArtists = meta.artists;
  const channelName = INVALID_CANDIDATE_ARTISTS.has(meta.artist.toLowerCase()) ? '' : meta.artist;

  if (!meta.isOfficialSong) {
    const cleaned = cleanArtistAndTitle(
      rawTitle,
      INVALID_CANDIDATE_ARTISTS.has(meta.artist.toLowerCase()) ? '' : meta.artist,
      channelName
    );
    candTitle = cleaned.title || candTitle;
    if (cleaned.artist && !INVALID_CANDIDATE_ARTISTS.has(cleaned.artist.toLowerCase())) {
      candArtist = cleaned.artist;
      candArtists = splitArtists(cleaned.artist);
    }
  }

  let durStr = item.duration?.text || '';
  if (!durStr && item.fixed_columns?.[0]?.title) {
    durStr = item.fixed_columns[0].title?.text || item.fixed_columns[0].title?.toString() || '';
  }
  if (!durStr && typeof item.duration?.seconds === 'number' && item.duration.seconds > 0) {
    durStr = formatDuration(item.duration.seconds);
  }
  if (!durStr || durStr === '0:00') {
    const allCols = [...(item.flex_columns || []), ...(item.fixed_columns || [])];
    for (const col of allCols) {
      const colText =
        col?.title?.text ||
        (col?.title?.runs ? col.title.runs.map((r: any) => r.text).join('') : '');
      const match = colText.match(/\b\d{1,2}:\d{2}\b/);
      if (match) {
        durStr = match[0];
        break;
      }
    }
  }
  if (!durStr) durStr = '0:00';

  const durSec =
    typeof item.duration?.seconds === 'number' && item.duration.seconds > 0
      ? item.duration.seconds
      : parseDurationToSec(durStr);
  const artwork = extractThumbnailUrl(item.thumbnails || item.thumbnail);

  const rawAuthorName = (item?.author?.name || item?.authors?.[0]?.name || '').trim();
  const isOfficialChannel =
    sourceKind === 'yt_song' ||
    /\s*-\s*topic$/i.test(rawAuthorName) ||
    /\b(vevo|official)\b/i.test(rawAuthorName);

  return {
    id: `yt-${vId}`,
    title: candTitle,
    rawTitle: rawTitle.trim() || candTitle,
    artist: candArtist || 'Unknown Artist',
    artists: candArtists,
    channelName,
    duration: durStr,
    durationSec: durSec,
    source: 'YT',
    sourceLabel: sourceKind === 'yt_song' ? 'YouTube Music' : 'YouTube Video',
    sourceKind,
    sourceId: vId,
    externalUrl:
      sourceKind === 'yt_song'
        ? `https://music.youtube.com/watch?v=${vId}`
        : `https://www.youtube.com/watch?v=${vId}`,
    artworkUrl: artwork || `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
    thumbnail: artwork || `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
    isOfficialChannel,
  };
}

function mapRegularYouTubeVideoItem(item: any): InternalMatchCandidate | null {
  const vId = item?.id || item?.video_id;
  if (!vId || typeof vId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(vId)) return null;

  const durSec =
    typeof item?.duration?.seconds === 'number'
      ? item.duration.seconds
      : parseDurationToSec(item?.duration?.text);
  if (durSec <= 15 || durSec > 3600) return null;

  const rawTitle = (typeof item.title === 'string' ? item.title : item.title?.text) || 'Untitled';
  const rawAuthorRaw = (item.author?.name || item.author?.text || '').trim();
  const isOfficialChannel =
    Boolean(item?.author?.is_verified || item?.author?.is_verified_artist) ||
    /\s*-\s*topic$/i.test(rawAuthorRaw) ||
    /\b(vevo|official)\b/i.test(rawAuthorRaw);
  const rawChannel = rawAuthorRaw
    .replace(/\s*-\s*topic$/i, '')
    .trim();
  const cleaned = cleanArtistAndTitle(rawTitle, rawChannel, rawChannel);
  const candTitle = cleaned.title || rawTitle.trim() || 'Untitled';
  const candArtist =
    cleaned.artist && !INVALID_CANDIDATE_ARTISTS.has(cleaned.artist.toLowerCase())
      ? cleaned.artist
      : rawChannel || 'Unknown Artist';
  const candArtists =
    candArtist && !INVALID_CANDIDATE_ARTISTS.has(candArtist.toLowerCase())
      ? splitArtists(candArtist)
      : [];

  const artwork =
    item.best_thumbnail?.url ||
    item.thumbnails?.[0]?.url ||
    `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`;

  return {
    id: `yt-${vId}`,
    title: candTitle,
    rawTitle: rawTitle.trim() || candTitle,
    artist: candArtist,
    artists: candArtists,
    channelName: rawChannel,
    duration: item?.duration?.text || formatDuration(durSec),
    durationSec: durSec,
    source: 'YT',
    sourceLabel: 'YouTube',
    sourceKind: 'yt_video',
    sourceId: vId,
    externalUrl: `https://www.youtube.com/watch?v=${vId}`,
    artworkUrl: artwork,
    thumbnail: artwork,
    isOfficialChannel,
  };
}

function compareEligibleCandidates(a: ScoredMatchCandidate, b: ScoredMatchCandidate): number {
  return (
    b.confidence - a.confidence ||
    Number(b.artistMatched) - Number(a.artistMatched) ||
    a.durationDiff - b.durationDiff ||
    Number(!b.hasDisallowedModifier) - Number(!a.hasDisallowedModifier) ||
    Number(Boolean(b.isOfficialChannel)) - Number(Boolean(a.isOfficialChannel))
  );
}

type SingleMatchOutcome =
  | { matched: true; trackItem: MatchedTrackResult }
  | { matched: false; skipped: true; spTrack: SpotifyTrackItem };

async function matchSingleSpotifyTrack(
  yt: Awaited<ReturnType<typeof innertubeService.getInnertube>>,
  spTrack: SpotifyTrackItem,
  globalIndex: number,
  playlistTitle: string
): Promise<SingleMatchOutcome> {
  const spCoreTitle = stripCoreTitleNoise(spTrack.title || 'Untitled');
  const spTitleTokens = tokenizeTitle(spCoreTitle, true);
  const spArtists = collectSpotifyArtists(spTrack);
  const requestedModifiers = getRequestedVersionModifiers(spTrack);

  const primaryArtistsForQuery =
    spArtists.length > 0 ? spArtists.slice(0, 2).join(' ') : spTrack.artist;
  const searchQuery = `${primaryArtistsForQuery} ${spCoreTitle}`.trim();

  const excludeSet = new Set(
    (spTrack.excludeSourceIds || []).map((id) => String(id).trim()).filter(Boolean)
  );

  const candidateMap = new Map<string, InternalMatchCandidate>();
  const addCandidate = (cand: InternalMatchCandidate | null) => {
    if (!cand || !cand.sourceId) return;
    if (excludeSet.has(cand.sourceId) || excludeSet.has(cand.id)) return;
    const key = `${cand.source}:${cand.sourceId}`;
    const existing = candidateMap.get(key);
    if (!existing) {
      candidateMap.set(key, cand);
      return;
    }
    const rank = { yt_song: 3, yt_music_video: 2, yt_video: 1, sc: 2 } as const;
    if (rank[cand.sourceKind] > rank[existing.sourceKind]) {
      candidateMap.set(key, cand);
    }
  };

  const evaluateEligible = (): ScoredMatchCandidate[] =>
    Array.from(candidateMap.values())
      .map((c) =>
        scoreSpotifyCandidate(spTrack, spCoreTitle, spTitleTokens, spArtists, requestedModifiers, c)
      )
      .filter((c) => c.passesTitleGate && c.isAutoEligible)
      .sort(compareEligibleCandidates);

  // Stage 1: YT Music official songs search
  try {
    const songRes = await withTimeout(
      yt.music.search(searchQuery, { type: 'song' }),
      SEARCH_TIMEOUT_MS,
      `YT Music song search "${searchQuery}"`
    );
    for (const shelf of (songRes?.contents || []) as any[]) {
      const items: any[] = shelf && 'contents' in shelf ? (shelf.contents as any[]) : [];
      for (const item of items.slice(0, 8)) {
        addCandidate(mapYtMusicSearchItem(item, 'yt_song'));
      }
    }
  } catch (err) {
    console.warn(`[SpotifyService] YT Music song search failed for "${searchQuery}":`, err);
  }

  let eligibleCandidates = evaluateEligible();

  // Only short-circuit Stage 1 when an exact, clean, artist-verified official hit is already found
  const stage1StrongHit = eligibleCandidates.find(
    (c) =>
      c.artistMatched &&
      !c.hasDisallowedModifier &&
      !c.hasSoftPenalty &&
      (spTrack.durationSec <= 0 || c.durationDiff <= 3)
  );

  // Stage 2: Mandatory fallback to YT Music Videos, Regular YouTube Videos & SoundCloud
  if (!stage1StrongHit) {
    const [ytMusicVideoRes, ytVideoRes, scRes] = await Promise.allSettled([
      withTimeout(
        yt.music.search(searchQuery, { type: 'video' }),
        SEARCH_TIMEOUT_MS,
        `YT Music video search "${searchQuery}"`
      ),
      withTimeout(
        yt.search(searchQuery, { type: 'video' }),
        SEARCH_TIMEOUT_MS,
        `YouTube video search "${searchQuery}"`
      ),
      withTimeout(
        scResolver.search(searchQuery),
        SEARCH_TIMEOUT_MS,
        `SoundCloud search "${searchQuery}"`
      ),
    ]);

    if (ytMusicVideoRes.status === 'fulfilled' && ytMusicVideoRes.value?.contents) {
      for (const shelf of ytMusicVideoRes.value.contents as any[]) {
        const items: any[] = shelf && 'contents' in shelf ? (shelf.contents as any[]) : [];
        for (const item of items.slice(0, 8)) {
          addCandidate(mapYtMusicSearchItem(item, 'yt_music_video'));
        }
      }
    }

    if (ytVideoRes.status === 'fulfilled' && ytVideoRes.value) {
      const rawYtItems: any[] =
        (ytVideoRes.value as any)?.videos || (ytVideoRes.value as any)?.results || [];
      for (const item of rawYtItems.slice(0, 10)) {
        addCandidate(mapRegularYouTubeVideoItem(item));
      }
    }

    if (scRes.status === 'fulfilled' && Array.isArray(scRes.value)) {
      for (const item of scRes.value.slice(0, 10)) {
        if (!item?.sourceId) continue;
        addCandidate({
          id: `sc-${item.sourceId}`,
          title: item.title || 'Untitled',
          rawTitle: item.title || 'Untitled',
          artist: item.artist || 'Unknown Artist',
          artists: item.artist ? splitArtists(item.artist) : [],
          channelName: item.artist || '',
          duration: item.duration || formatDuration(item.durationSec || 0),
          durationSec: item.durationSec || 0,
          source: 'SC',
          sourceLabel: 'SoundCloud',
          sourceKind: 'sc',
          sourceId: String(item.sourceId),
          externalUrl: item.externalUrl || `https://soundcloud.com/tracks/${item.sourceId}`,
          artworkUrl: item.artworkUrl,
          thumbnail: item.artworkUrl,
          views: item.views ?? item.playbackCount,
        });
      }
    }

    eligibleCandidates = evaluateEligible();

    // Stage 2a: Cleaned ASCII/symbol query rescue for underground artists with decorative symbols/CJK (e.g. "綺jakelaurent <888" -> "jakelaurent 888")
    const cleanedTitleForSearch = spCoreTitle.replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const cleanedArtistsForSearch = spArtists
      .map((a) => extractLatinArtistAlias(a) || a)
      .filter((v, idx, arr) => v && arr.indexOf(v) === idx)
      .slice(0, 2)
      .join(' ');
    const cleanedSearchQuery = `${cleanedArtistsForSearch} ${cleanedTitleForSearch}`.trim();
    if (
      eligibleCandidates.length === 0 &&
      cleanedSearchQuery.length >= 3 &&
      cleanedSearchQuery.toLowerCase() !== searchQuery.toLowerCase()
    ) {
      const [cleanSongRes, cleanVideoRes, cleanScRes] = await Promise.allSettled([
        withTimeout(
          yt.music.search(cleanedSearchQuery, { type: 'song' }),
          SEARCH_TIMEOUT_MS,
          `YT Music clean search "${cleanedSearchQuery}"`
        ),
        withTimeout(
          yt.search(cleanedSearchQuery, { type: 'video' }),
          SEARCH_TIMEOUT_MS,
          `YouTube clean search "${cleanedSearchQuery}"`
        ),
        withTimeout(
          scResolver.search(cleanedSearchQuery),
          SEARCH_TIMEOUT_MS,
          `SoundCloud clean search "${cleanedSearchQuery}"`
        ),
      ]);

      if (cleanSongRes.status === 'fulfilled' && cleanSongRes.value?.contents) {
        for (const shelf of cleanSongRes.value.contents as any[]) {
          const items: any[] = shelf && 'contents' in shelf ? (shelf.contents as any[]) : [];
          for (const item of items.slice(0, 8)) {
            addCandidate(mapYtMusicSearchItem(item, 'yt_song'));
          }
        }
      }
      if (cleanVideoRes.status === 'fulfilled' && cleanVideoRes.value) {
        const rawYtItems: any[] =
          (cleanVideoRes.value as any)?.videos || (cleanVideoRes.value as any)?.results || [];
        for (const item of rawYtItems.slice(0, 10)) {
          addCandidate(mapRegularYouTubeVideoItem(item));
        }
      }
      if (cleanScRes.status === 'fulfilled' && Array.isArray(cleanScRes.value)) {
        for (const item of cleanScRes.value.slice(0, 10)) {
          if (!item?.sourceId) continue;
          addCandidate({
            id: `sc-${item.sourceId}`,
            title: item.title || 'Untitled',
            rawTitle: item.title || 'Untitled',
            artist: item.artist || 'Unknown Artist',
            artists: item.artist ? splitArtists(item.artist) : [],
            channelName: item.artist || '',
            duration: item.duration || formatDuration(item.durationSec || 0),
            durationSec: item.durationSec || 0,
            source: 'SC',
            sourceLabel: 'SoundCloud',
            sourceKind: 'sc',
            sourceId: String(item.sourceId),
            externalUrl: item.externalUrl || `https://soundcloud.com/tracks/${item.sourceId}`,
            artworkUrl: item.artworkUrl,
            thumbnail: item.artworkUrl,
            views: item.views ?? item.playbackCount,
          });
        }
      }
      eligibleCandidates = evaluateEligible();
    }

    // Stage 2b: Title-only rescue when Spotify track is reuploaded under an alias (e.g. "stack$" instead of "Sematary")
    // Never run title-only rescue for short or purely numeric titles (e.g. "<888") where collisions are rampant.
    const strippedCoreTitle = normalizeMatchText(spCoreTitle).replace(/[^\p{L}\p{N}]/gu, '');
    const allowTitleOnlyRescue =
      strippedCoreTitle.length >= 5 && !/^\d+$/.test(strippedCoreTitle);
    if (
      eligibleCandidates.length === 0 &&
      allowTitleOnlyRescue &&
      spTrack.durationSec > 0 &&
      spCoreTitle.length >= 3 &&
      spTitleTokens.length > 0 &&
      searchQuery.toLowerCase() !== spCoreTitle.toLowerCase()
    ) {
      const [titleSongRes, titleVideoRes, titleScRes] = await Promise.allSettled([
        withTimeout(
          yt.music.search(spCoreTitle, { type: 'song' }),
          SEARCH_TIMEOUT_MS,
          `YT Music title search "${spCoreTitle}"`
        ),
        withTimeout(
          yt.search(spCoreTitle, { type: 'video' }),
          SEARCH_TIMEOUT_MS,
          `YouTube title search "${spCoreTitle}"`
        ),
        withTimeout(
          scResolver.search(spCoreTitle),
          SEARCH_TIMEOUT_MS,
          `SoundCloud title search "${spCoreTitle}"`
        ),
      ]);

      if (titleSongRes.status === 'fulfilled' && titleSongRes.value?.contents) {
        for (const shelf of titleSongRes.value.contents as any[]) {
          const items: any[] = shelf && 'contents' in shelf ? (shelf.contents as any[]) : [];
          for (const item of items.slice(0, 8)) {
            addCandidate(mapYtMusicSearchItem(item, 'yt_song'));
          }
        }
      }

      if (titleVideoRes.status === 'fulfilled' && titleVideoRes.value) {
        const rawYtItems: any[] =
          (titleVideoRes.value as any)?.videos || (titleVideoRes.value as any)?.results || [];
        for (const item of rawYtItems.slice(0, 12)) {
          addCandidate(mapRegularYouTubeVideoItem(item));
        }
      }

      if (titleScRes.status === 'fulfilled' && Array.isArray(titleScRes.value)) {
        for (const item of titleScRes.value.slice(0, 12)) {
          if (!item?.sourceId) continue;
          addCandidate({
            id: `sc-${item.sourceId}`,
            title: item.title || 'Untitled',
            rawTitle: item.title || 'Untitled',
            artist: item.artist || 'Unknown Artist',
            artists: item.artist ? splitArtists(item.artist) : [],
            channelName: item.artist || '',
            duration: item.duration || formatDuration(item.durationSec || 0),
            durationSec: item.durationSec || 0,
            source: 'SC',
            sourceLabel: 'SoundCloud',
            sourceKind: 'sc',
            sourceId: String(item.sourceId),
            externalUrl: item.externalUrl || `https://soundcloud.com/tracks/${item.sourceId}`,
            artworkUrl: item.artworkUrl,
            thumbnail: item.artworkUrl,
            views: item.views ?? item.playbackCount,
          });
        }
      }

      eligibleCandidates = evaluateEligible();
    }
  }

  const bestCandidate = eligibleCandidates[0];
  if (!bestCandidate) {
    return {
      matched: false,
      skipped: true,
      spTrack,
    };
  }

  const winSource: 'YT' | 'SC' = bestCandidate.source;
  const trackItem: MatchedTrackResult = {
    id: `${winSource === 'SC' ? 'sc' : 'yt'}-${bestCandidate.sourceId}`,
    number: globalIndex + 1,
    title: spTrack.title,
    artist: spTrack.artist,
    artists: spTrack.artists || [spTrack.artist],
    album: playlistTitle || 'Spotify Import',
    duration: bestCandidate.duration,
    durationSec: bestCandidate.durationSec,
    dateAdded: new Date().toISOString(),
    source: winSource,
    sourceLabel: bestCandidate.sourceLabel,
    sourceId: bestCandidate.sourceId,
    externalUrl: bestCandidate.externalUrl,
    artworkUrl: bestCandidate.artworkUrl,
    thumbnail: bestCandidate.thumbnail || bestCandidate.artworkUrl,
    iconName: 'music',
    gradientFrom: '#1E293B',
    gradientTo: '#142347',
    confidence: bestCandidate.confidence,
    matchedTitle: bestCandidate.rawTitle,
    matchedArtist: bestCandidate.artist,
  };

  return { matched: true, trackItem };
}

export async function matchSpotifyTracks(
  tracks: SpotifyTrackItem[],
  playlistTitle: string,
  onProgress?: (data: {
    current: number;
    total: number;
    matched: number;
    skipped: number;
    currentTrackTitle: string;
  }) => void
): Promise<SpotifyMatchSummary> {
  const total = tracks.length;
  if (total === 0) {
    onProgress?.({
      current: 0,
      total: 0,
      matched: 0,
      skipped: 0,
      currentTrackTitle: '',
    });
    return { tracks: [], total: 0, matchedCount: 0, skippedCount: 0 };
  }

  const yt = await innertubeService.getInnertube();
  const slotOutcomes = new Array<MatchedTrackResult | null>(total).fill(null);
  let matched = 0;
  let skipped = 0;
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
      let outcome: SingleMatchOutcome;
      try {
        outcome = await matchSingleSpotifyTrack(yt, spTrack, idx, playlistTitle);
      } catch (err) {
        console.warn(`[SpotifyService] Unexpected match error at index ${idx}:`, err);
        outcome = { matched: false, skipped: true, spTrack };
      }

      if (outcome.matched) {
        slotOutcomes[idx] = outcome.trackItem;
        matched++;
        lastTrackTitle = outcome.trackItem.title;
      } else {
        slotOutcomes[idx] = null;
        skipped++;
        lastTrackTitle = spTrack.title;
      }

      completed++;

      if (onProgress && completed < total) {
        const now = Date.now();
        if (now - lastProgressEmitAt >= 180) {
          lastProgressEmitAt = now;
          onProgress({
            current: completed,
            total,
            matched,
            skipped,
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
      skipped,
      currentTrackTitle: lastTrackTitle || tracks[total - 1]?.title || '',
    });
  }

  const matchedTracks: MatchedTrackResult[] = [];
  let seqNumber = 1;
  for (const item of slotOutcomes) {
    if (item && item.sourceId) {
      matchedTracks.push({
        ...item,
        number: seqNumber++,
      });
    }
  }

  return {
    tracks: matchedTracks,
    total,
    matchedCount: matchedTracks.length,
    skippedCount: total - matchedTracks.length,
  };
}

export async function reResolveTrack(
  spTrack: SpotifyTrackItem,
  playlistTitle = 'Re-resolve'
): Promise<MatchedTrackResult | null> {
  const yt = await innertubeService.getInnertube();
  const outcome = await matchSingleSpotifyTrack(yt, spTrack, 0, playlistTitle);
  return outcome.matched ? outcome.trackItem : null;
}

export default {
  parseSpotifyPlaylistId,
  inspectSpotifyPlaylist,
  matchSpotifyTracks,
  reResolveTrack,
};
