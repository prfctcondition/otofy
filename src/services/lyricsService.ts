import repo from '../db/repository';

export interface LrcWord {
  text: string;
  begin: number; // in seconds
  end: number;   // in seconds
}

export interface LrcLine {
  time: number;      // in seconds
  endTime?: number;  // in seconds
  text: string;
  words?: LrcWord[];
}

export interface LyricsResult {
  id?: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  instrumental: boolean;
  plainLyrics?: string;
  syncedLyrics?: string;
  parsedLines?: LrcLine[];
  hasWordSync?: boolean;
  isCustom?: boolean;
  source?: 'lrclib' | 'lrcred';
  isrc?: string;
}

interface CacheEntry {
  value: LyricsResult | null;
  expiresAt: number;
}

// TTL-aware in-memory cache: positive hits persist for session; negative misses expire quickly (15s) and are never cached on network timeout/error.
const lyricsCache = new Map<string, CacheEntry>();
const NEGATIVE_CACHE_TTL_MS = 15_000;

function getCachedLyrics(key: string): { hit: boolean; value: LyricsResult | null } {
  const entry = lyricsCache.get(key);
  if (!entry) return { hit: false, value: null };
  if (Date.now() > entry.expiresAt) {
    lyricsCache.delete(key);
    return { hit: false, value: null };
  }
  return { hit: true, value: entry.value };
}

function setCachedLyrics(key: string, value: LyricsResult | null, ttlMs?: number): void {
  const expiresAt =
    value !== null
      ? Number.POSITIVE_INFINITY
      : Date.now() + (ttlMs ?? NEGATIVE_CACHE_TTL_MS);
  lyricsCache.set(key, { value, expiresAt });
}

export function getCustomLyricsKey(title: string, artist: string): string {
  const { title: cleanT, artist: cleanA } = extractArtistAndTitle(title, artist);
  return `${cleanT.toLowerCase().trim()}___${cleanA.toLowerCase().trim()}`;
}

export function getSavedCustomLyricsSync(title: string, artist: string, trackId?: string): LyricsResult | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const key = getCustomLyricsKey(title, artist);
  try {
    const raw =
      localStorage.getItem(`otofy_custom_lyrics_${key}`) ||
      (trackId ? localStorage.getItem(`otofy_custom_lyrics_id_${trackId}`) : null);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.syncedLyrics || parsed.plainLyrics || parsed.instrumental)) {
        const rawLines = parsed.parsedLines || (parsed.syncedLyrics ? parseLrc(parsed.syncedLyrics) : undefined);
        if (rawLines && !hasMeaningfulTimestamps(rawLines)) {
          parsed.plainLyrics = parsed.plainLyrics || rawLines.map((l: LrcLine) => l.text).join('\n');
          parsed.syncedLyrics = undefined;
          parsed.parsedLines = undefined;
          parsed.hasWordSync = false;
        } else if (rawLines) {
          parsed.parsedLines = rawLines;
        }
        parsed.isCustom = true;
        return parsed as LyricsResult;
      }
    }
  } catch {}
  return null;
}

export async function getSavedCustomLyrics(title: string, artist: string, trackId?: string): Promise<LyricsResult | null> {
  const syncHit = getSavedCustomLyricsSync(title, artist, trackId);
  if (syncHit) return syncHit;

  const key = getCustomLyricsKey(title, artist);
  try {
    const dbRaw = await repo.getSetting(`custom_lyrics_${key}`);
    if (dbRaw) {
      const parsed = JSON.parse(dbRaw);
      if (parsed && (parsed.syncedLyrics || parsed.plainLyrics || parsed.instrumental)) {
        const rawLines = parsed.parsedLines || (parsed.syncedLyrics ? parseLrc(parsed.syncedLyrics) : undefined);
        if (rawLines && !hasMeaningfulTimestamps(rawLines)) {
          parsed.plainLyrics = parsed.plainLyrics || rawLines.map((l: LrcLine) => l.text).join('\n');
          parsed.syncedLyrics = undefined;
          parsed.parsedLines = undefined;
          parsed.hasWordSync = false;
        } else if (rawLines) {
          parsed.parsedLines = rawLines;
        }
        parsed.isCustom = true;
        if (typeof window !== 'undefined' && window.localStorage) {
          localStorage.setItem(`otofy_custom_lyrics_${key}`, dbRaw);
          if (trackId) {
            localStorage.setItem(`otofy_custom_lyrics_id_${trackId}`, dbRaw);
          }
        }
        return parsed as LyricsResult;
      }
    }
  } catch {}
  return null;
}

export async function saveCustomLyrics(
  track: { title: string; artist: string; id?: string; sourceId?: string },
  lyrics: LyricsResult
): Promise<void> {
  const key = getCustomLyricsKey(track.title, track.artist);
  const toSave: LyricsResult = {
    ...lyrics,
    isCustom: true,
    trackName: track.title,
    artistName: track.artist,
  };
  if (!toSave.parsedLines && toSave.syncedLyrics) {
    toSave.parsedLines = parseLrc(toSave.syncedLyrics);
  }

  setCachedLyrics(key, toSave);
  const serialized = JSON.stringify(toSave);

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(`otofy_custom_lyrics_${key}`, serialized);
      const targetId = track.sourceId || track.id;
      if (targetId) {
        localStorage.setItem(`otofy_custom_lyrics_id_${targetId}`, serialized);
      }
    } catch {}
  }

  try {
    await repo.setSetting(`custom_lyrics_${key}`, serialized);
  } catch {}
}

export async function removeCustomLyrics(
  track: { title: string; artist: string; id?: string; sourceId?: string }
): Promise<void> {
  const key = getCustomLyricsKey(track.title, track.artist);
  lyricsCache.delete(key);

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.removeItem(`otofy_custom_lyrics_${key}`);
      const targetId = track.sourceId || track.id;
      if (targetId) {
        localStorage.removeItem(`otofy_custom_lyrics_id_${targetId}`);
      }
    } catch {}
  }

  try {
    await repo.setSetting(`custom_lyrics_${key}`, '');
  } catch {}
}

const KNOWN_MULTI_TOKEN_ARTISTS = [
  'Tyler, The Creator',
  'Earth, Wind & Fire',
  'Crosby, Stills, Nash & Young',
  'Emerson, Lake & Palmer',
  'Blood, Sweat & Tears',
  'Simon & Garfunkel',
  'Hall & Oates',
  'Above & Beyond',
  'Chase & Status',
  'Of Monsters and Men',
  'Florence + The Machine',
];

// Clean track artist by removing noise like Topic, VEVO, Official, etc.
export function cleanArtist(artist: string): string {
  if (!artist) return '';
  let cleaned = artist.trim();
  cleaned = cleaned.replace(/\s{0,}[-–—]?\s{0,}Topic$/i, '');
  cleaned = cleaned.replace(/[-_\s]{0,}VEVO$/i, '');
  cleaned = cleaned.replace(/\s{0,}[-–—]?\s{0,}Official(\s{1,}Channel)?$/i, '');
  cleaned = cleaned.replace(/\s{1,}(feat\.?|ft\.?|featuring)\s{1,}.+$/i, '');
  return cleaned.replace(/\s+/g, ' ').trim();
}

// Split multi-artist credit strings ("LONOWN, Asenssia", "Skrillex & Fred again..", "A x B") into individual artists
export function splitArtistList(rawArtist: string): string[] {
  const cleaned = cleanArtist(rawArtist || '');
  if (!cleaned) return [];

  let masked = cleaned;
  const restored = new Map<string, string>();
  KNOWN_MULTI_TOKEN_ARTISTS.forEach((known, i) => {
    const regex = new RegExp(known.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    if (regex.test(masked)) {
      const token = `__ARTIST_${i}__`;
      restored.set(token, known);
      masked = masked.replace(regex, token);
    }
  });

  const parts = masked
    .split(/\s*(?:,|&|\+|\/|\s+x\s+|\s+×\s+|\s+and\s+|\s+with\s+|\s+w\/\s+|\s+feat\.?\s+|\s+ft\.?\s+)\s*/i)
    .map((part) => {
      let out = part.trim();
      restored.forEach((orig, token) => {
        out = out.replace(token, orig);
      });
      return cleanArtist(out);
    })
    .filter((p) => p.length > 0);

  return Array.from(new Set(parts));
}

// Clean track title by removing upload noise and timing-preserving edition tags
export function cleanTitle(title: string): string {
  if (!title) return '';
  let cleaned = title;

  // 1. Remove bracketed noise: [4K Upgrade], [Official Video], [HD], [NCS Release], etc.
  cleaned = cleaned.replace(/\[[^\]]{0,}\]/g, ' ');

  // 2. Remove parenthesized video, audio, and timing-preserving edition tags
  cleaned = cleaned.replace(
    /\(\s{0,}(official(\s{1,}music)?\s{1,}video|official\s{1,}audio|music\s{1,}video|audio|lyrics?(\s{1,}video)?|visualizer|clip(\s{1,}official)?|4k(\s{1,}upgrade)?|hd|hq|uhd|explicit(\s+version)?|clean(\s+version)?|album\s+version|single\s+version|original\s+mix|radio(\s+edit|\s*[-–—]+)?|bonus\s+track|deluxe(\s+edition)?|mono|stereo|(\d{4}\s+)?remaster(ed)?(\s+(version|edition|mix))?|prod\.[^)]{0,})\s{0,}\)/gi,
    ' '
  );

  // 3. Remove parenthesized featuring / collaborations: (feat. ...), (ft. ...), (with ...), (w/ ...)
  cleaned = cleaned.replace(
    /\(\s{0,}(feat\.?|ft\.?|featuring|with|w\/)\s{1,}[^)]{0,}\)/gi,
    ' '
  );

  // 4. Remove unbracketed featuring at the end: ft. Artist, feat. Artist, featuring Artist, w/ Artist
  cleaned = cleaned.replace(
    /\s{1,}(feat\.?|ft\.?|featuring|w\/)\s{1,}[^–—\-|/]{1,}/gi,
    ' '
  );

  // 5. Remove trailing noise phrases: 4K Upgrade, Official Music Video, Official Video, Official Audio
  cleaned = cleaned.replace(
    /\s{0,}[-–—|/]?\s{0,}(4k\s{1,}upgrade|official\s{1,}music\s{1,}video|official\s{1,}video|official\s{1,}audio|music\s{1,}video|video\s{1,}clip)\s{0,}$/gi,
    ''
  );

  // 6. Remove trailing remaster, live, mix, and edition phrases
  cleaned = cleaned.replace(/\s{0,}[-–—|/]?\s{0,}(\d{4}\s+)?remaster(ed)?(\s+(version|edition|mix))?\s{0,}$/gi, '');
  cleaned = cleaned.replace(/\s{0,}[-–—|/]?\s{0,}(radio\s+edit|club\s+mix|extended\s+mix|original\s+mix|single\s+version|album\s+version|acoustic\s+version|deluxe\s+edition|explicit|clean)\s{0,}$/gi, '');
  cleaned = cleaned.replace(/\s{0,}[-–—|/]?\s{0,}live(\s+at\s+[^–—|/]+)?\s{0,}$/gi, '');

  // 7. Remove Topic and Vevo suffixes from title if present
  cleaned = cleaned.replace(/\s{0,}[-–—|/]?\s{0,}(Topic|Vevo)\b/gi, '');

  // 8. Clean broken trailing dashes inside parens like "(Radio -)" or empty parens "()"
  cleaned = cleaned.replace(/\(\s*[-–—]?\s*\)/g, ' ');
  cleaned = cleaned.replace(/\(\s*([^()]+?)\s*[-–—]+\s*\)/g, '($1)');

  return cleaned.replace(/\s+/g, ' ').trim();
}

// Secondary base title cleaner stripping remix/speed tags (used only as fallback with strict duration verification)
function stripSpeedOrRemixTags(title: string): string {
  return cleanTitle(title)
    .replace(/\(\s*[^)]*\b(slowed|sped\s*up|speed\s*up|reverb|nightcore|remix|vip|bootleg|flip|edit|instrumental|karaoke|bass\s*boosted|8d)\b[^)]*\)/gi, ' ')
    .replace(/\s*[-–—|/]\s*(slowed(\s*\+\s*reverb)?|sped\s*up|speed\s*up|reverb|nightcore|remix|vip|bass\s*boosted).*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Smart extraction of artist and title, handling "Artist - Title" strings
// and filtering out placeholder artist names like "Song", "Video", or "Release".
export function extractArtistAndTitle(
  rawTitle: string,
  rawArtist: string
): { title: string; artist: string } {
  let artist = cleanArtist(rawArtist || '');
  let title = cleanTitle(rawTitle || '');

  const invalidArtists = [
    'song',
    'video',
    'single',
    'ep',
    'album',
    'unknown',
    'unknown artist',
    'various artists',
    'various',
    'release',
    'auto-generated',
    'track',
    'audio',
    'undefined',
    'null',
    'topic',
    'vevo',
  ];

  if (invalidArtists.includes(artist.toLowerCase())) {
    artist = '';
  }

  // If title has "Artist - Song Title" or "Song Title - Remaster", handle intelligently
  const separators = [' - ', ' – ', ' — '];
  for (const sep of separators) {
    if (title.includes(sep)) {
      const parts = title.split(sep);
      if (parts.length >= 2) {
        if (!artist) {
          artist = cleanArtist(parts[0]);
          title = cleanTitle(parts.slice(1).join(sep));
          break;
        } else {
          const p0 = cleanArtist(parts[0]).toLowerCase();
          const art = artist.toLowerCase();
          const artistParts = splitArtistList(artist).map((a) => a.toLowerCase());
          const p0MatchesArtist =
            p0 === art ||
            art.includes(p0) ||
            p0.includes(art) ||
            artistParts.some((ap) => ap && (p0 === ap || p0.includes(ap) || ap.includes(p0)));
          if (p0MatchesArtist) {
            title = cleanTitle(parts.slice(1).join(sep));
          } else {
            // Keep full title unless right side is purely an edition/speed suffix
            const rightSide = parts.slice(1).join(sep).trim();
            if (/^(remaster|radio|edit|mix|version|slowed|sped|live|acoustic|bonus|deluxe|remix|vip)/i.test(rightSide)) {
              title = cleanTitle(parts[0]);
            }
          }
          break;
        }
      }
    }
  }

  // If artist is known and title starts with "Artist - ", strip it
  if (artist) {
    const lowerArtist = artist.toLowerCase();
    for (const sep of separators) {
      const prefix = `${lowerArtist}${sep.toLowerCase()}`;
      if (title.toLowerCase().startsWith(prefix)) {
        title = title.slice(prefix.length).trim();
        break;
      }
    }
  }

  return { title: cleanTitle(title), artist: cleanArtist(artist) };
}

export function parseLrc(lrcText: string): LrcLine[] {
  if (!lrcText) return [];

  const lines = lrcText.split('\n');
  const rawLines: LrcLine[] = [];
  const regex = /\[(\d{2}):(\d{2})(?:\.(\d{2,3}))?\]([^\r\n]{0,})/;

  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(regex);
    if (match) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const ms = match[3] ? parseInt(match[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      const timeInSec = (minutes / (1 / 60)) + seconds + (ms / 1000);
      const rawText = match[4].trim();

      if (rawText) {
        const wordRegex = /<(\d{2}):(\d{2})(?:\.(\d{2,3}))?>([^<]+)/g;
        const words: LrcWord[] = [];
        let wordMatch: RegExpExecArray | null;

        while ((wordMatch = wordRegex.exec(rawText)) !== null) {
          const wMin = parseInt(wordMatch[1], 10);
          const wSec = parseInt(wordMatch[2], 10);
          const wMs = wordMatch[3] ? parseInt(wordMatch[3].padEnd(3, '0').slice(0, 3), 10) : 0;
          const wTime = (wMin / (1 / 60)) + wSec + (wMs / 1000);
          const wText = wordMatch[4].trim();
          if (wText) {
            words.push({ text: wText, begin: wTime, end: wTime + 0.35 });
          }
        }

        for (let i = 0; i < words.length; i++) {
          if (i + 1 < words.length) {
            words[i].end = words[i + 1].begin;
          }
        }

        const cleanText = words.length > 0
          ? words.map((w) => w.text).join(' ')
          : rawText.replace(/<[^>]+>/g, '').trim();

        rawLines.push({
          time: timeInSec,
          text: cleanText,
          words: words.length > 0 ? words : undefined,
        });
      }
    }
  }

  const sorted = rawLines.sort((a, b) => a.time - b.time);
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[i + 1];
    sorted[i].endTime = next ? next.time : sorted[i].time + 3.8;
  }
  return sorted;
}

export function hasMeaningfulTimestamps(lines?: LrcLine[]): boolean {
  if (!lines || lines.length === 0) return false;
  if (lines.length === 1) return lines[0].time >= 0;
  let maxTime = 0;
  let distinctCount = 0;
  let prevRounded = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].time;
    if (Number.isFinite(t) && t > maxTime) maxTime = t;
    const rounded = Math.round(t * 10);
    if (rounded !== prevRounded) {
      distinctCount++;
      prevRounded = rounded;
    }
  }
  // Real synced lyrics must actually progress over time (reject all-[00:00.00] / timing:"none" dumps)
  return distinctCount >= 2 && maxTime > 1.0;
}

const parseCandidate = (cand: any): LyricsResult => {
  const rawParsed = cand.syncedLyrics ? parseLrc(cand.syncedLyrics) : undefined;
  const isActuallySynced = hasMeaningfulTimestamps(rawParsed);
  const parsedLines = isActuallySynced ? rawParsed : undefined;
  const hasWordSync = Boolean(
    isActuallySynced &&
      (Boolean(cand.hasWordSync) ||
        Boolean(cand.syncedLyrics && /<\d{2}:\d{2}/.test(cand.syncedLyrics)))
  );
  const fallbackPlain =
    cand.plainLyrics ||
    (rawParsed && rawParsed.length > 0 ? rawParsed.map((l) => l.text).join('\n') : undefined);

  return {
    id: cand.id,
    trackName: cand.trackName,
    artistName: cand.artistName,
    albumName: cand.albumName,
    duration: cand.duration,
    instrumental: Boolean(cand.instrumental),
    plainLyrics: fallbackPlain || undefined,
    syncedLyrics: isActuallySynced ? cand.syncedLyrics || undefined : undefined,
    parsedLines,
    hasWordSync,
    source: cand.source || 'lrclib',
    isrc: cand.isrc,
  };
};

const cyrToLatMap: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};

function transliterate(str: string): string {
  return (str || '').toLowerCase().split('').map((ch) => cyrToLatMap[ch] || ch).join('');
}

function normText(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSmart(str: string): string[] {
  const raw = transliterate(normText(str)).split(' ').filter(Boolean);
  if (raw.length <= 2) return raw;
  const filtered = raw.filter((w) => w.length > 1);
  return filtered.length > 0 ? filtered : raw;
}

interface MatchEvaluation {
  matched: boolean;
  exactTitle: boolean;
  titleScore: number;
  artistMatched: boolean;
}

function evaluateCandidateMatch(
  targetTitle: string,
  targetArtist: string,
  candTitle: string,
  candArtist: string,
  targetDuration?: number,
  candDuration?: number
): MatchEvaluation {
  const tT = normText(cleanTitle(targetTitle));
  const cT = normText(cleanTitle(candTitle));

  if (!tT || !cT) {
    return { matched: false, exactTitle: false, titleScore: 0, artistMatched: false };
  }

  const tTTrans = transliterate(tT);
  const cTTrans = transliterate(cT);
  const exactTitle = tT === cT || tTTrans === cTTrans;

  const tTokens = tokenizeSmart(tT);
  const cTokens = tokenizeSmart(cT);
  const matchedTokens = tTokens.filter((w) => cTokens.includes(w));
  const overlapTarget = tTokens.length > 0 ? matchedTokens.length / tTokens.length : 0;
  const overlapCand = cTokens.length > 0 ? matchedTokens.length / cTokens.length : 0;

  let titleScore = Math.max(overlapTarget, overlapCand);
  if (exactTitle) {
    titleScore = 1.0;
  } else if (cT.includes(tT) || tT.includes(cT) || cTTrans.includes(tTTrans) || tTTrans.includes(cTTrans)) {
    titleScore = Math.max(titleScore, 0.85);
  }

  const isTitleMatch = titleScore >= 0.5;
  if (!isTitleMatch) {
    return { matched: false, exactTitle: false, titleScore, artistMatched: false };
  }

  const targetArtists = splitArtistList(targetArtist);
  const candArtists = splitArtistList(candArtist);
  const tAFull = normText(cleanArtist(targetArtist));
  const cAFull = normText(cleanArtist(candArtist));

  if (!tAFull || !cAFull) {
    return { matched: true, exactTitle, titleScore, artistMatched: false };
  }

  const tAFullTrans = transliterate(tAFull);
  const cAFullTrans = transliterate(cAFull);

  let artistMatched =
    cAFull.includes(tAFull) ||
    tAFull.includes(cAFull) ||
    cAFullTrans.includes(tAFullTrans) ||
    tAFullTrans.includes(cAFullTrans);

  if (!artistMatched) {
    // Check if ANY individual artist in multi-artist collab matches ANY candidate artist
    const tArtistNorms = targetArtists.map((a) => transliterate(normText(a))).filter(Boolean);
    const cArtistNorms = candArtists.map((a) => transliterate(normText(a))).filter(Boolean);
    artistMatched = tArtistNorms.some((ta) =>
      cArtistNorms.some((ca) => ca === ta || ca.includes(ta) || ta.includes(ca))
    );
  }

  if (!artistMatched) {
    const aTokens = tokenizeSmart(tAFull);
    const caTokens = tokenizeSmart(cAFull);
    const overlapA = aTokens.filter((w) => w.length > 2 && caTokens.includes(w));
    if (overlapA.length > 0) {
      artistMatched = true;
    }
  }

  if (artistMatched) {
    return { matched: true, exactTitle, titleScore, artistMatched: true };
  }

  // Duration-verified uploader/channel bypass:
  // If a track on YouTube/SoundCloud was uploaded under a label/reposter/collective channel (e.g. "NCS", "HAUNTED MOUND"),
  // accept when title is an exact/near-exact match AND duration matches within 3.5 seconds!
  const hasExactDurationMatch =
    typeof targetDuration === 'number' &&
    targetDuration > 15 &&
    typeof candDuration === 'number' &&
    candDuration > 15 &&
    Math.abs(candDuration - targetDuration) <= 3.5;

  if (hasExactDurationMatch && (exactTitle || (titleScore >= 0.85 && tTokens.length >= 2))) {
    return { matched: true, exactTitle, titleScore, artistMatched: false };
  }

  return { matched: false, exactTitle, titleScore, artistMatched: false };
}

export function isCandidateMatch(
  targetTitle: string,
  targetArtist: string,
  candTitle: string,
  candArtist: string,
  targetDuration?: number,
  candDuration?: number
): boolean {
  return evaluateCandidateMatch(
    targetTitle,
    targetArtist,
    candTitle,
    candArtist,
    targetDuration,
    candDuration
  ).matched;
}

interface FetchResult {
  response: Response | null;
  hadNetworkError: boolean;
}

async function fetchLrclibWithRetry(
  url: string,
  maxRetries = 2,
  timeoutMs = 4200
): Promise<FetchResult> {
  const delays = [150, 450];
  let attempt = 0;
  let hadNetworkError = false;
  while (attempt <= maxRetries) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Otofy-Music/1.2.19 (https://github.com/prfctcondition/otofy)',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 429 || res.status === 503 || res.status >= 500) {
        hadNetworkError = true;
        if (attempt === maxRetries) {
          console.warn('[LRCLIB] Temporary error reached:', res.status);
          return { response: null, hadNetworkError: true };
        }
        const delayMs = delays[attempt] || 300;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        attempt++;
        continue;
      }

      if (res.status === 404) {
        return { response: null, hadNetworkError: false };
      }

      return { response: res, hadNetworkError: false };
    } catch {
      hadNetworkError = true;
      if (attempt === maxRetries) return { response: null, hadNetworkError: true };
      const delayMs = delays[attempt] || 300;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt++;
    }
  }
  return { response: null, hadNetworkError };
}

export function parseLrcRedSongData(
  songData: any,
  defaultTitle = '',
  defaultArtist = '',
  defaultDuration?: number,
  isrc?: string
): LyricsResult | null {
  if (!songData || !songData.lyrics || !Array.isArray(songData.lyrics.lines)) return null;

  const rawLines = songData.lyrics.lines;
  const plainFromLines = rawLines
    .map((l: any) => (l && typeof l.text === 'string' ? l.text.trim() : ''))
    .filter(Boolean)
    .join('\n');

  // lrc.red returns timing:"none" / level:"none" with begin:0, end:0, timed:false on every line for unsynced tracks
  const timingMode = String(songData.lyrics.timing || '').toLowerCase();
  const levelMode = String(songData.level || '').toLowerCase();
  const syncMode = String(songData.lyrics.sync || '').toLowerCase();
  const hasAnyTimedFlag = rawLines.some((l: any) => l && l.timed === true);
  const hasTimedFlags = rawLines.some((l: any) => l && typeof l.timed === 'boolean');
  const explicitlyUntimed =
    timingMode === 'none' ||
    levelMode === 'none' ||
    syncMode === 'none' ||
    (hasTimedFlags && !hasAnyTimedFlag);

  if (explicitlyUntimed) {
    if (!plainFromLines) return null;
    return {
      trackName: songData.title || defaultTitle,
      artistName: songData.artist || defaultArtist,
      duration: songData.duration || defaultDuration,
      instrumental: false,
      syncedLyrics: undefined,
      plainLyrics: plainFromLines,
      parsedLines: undefined,
      hasWordSync: false,
      source: 'lrcred',
      isrc,
    };
  }

  const isWordSync = syncMode === 'word';
  const parsedLines: LrcLine[] = [];

  for (const line of rawLines) {
    if (typeof line.begin !== 'number' || !line.text) continue;
    const lineWords: LrcWord[] = [];

    if (isWordSync && Array.isArray(line.words)) {
      for (const group of line.words) {
        if (Array.isArray(group)) {
          const syllables = group.filter((s: any) => s && typeof s.text === 'string' && typeof s.begin === 'number');
          if (syllables.length === 0) continue;
          const fullWordText = syllables.map((s: any) => s.text).join('').trim();
          if (!fullWordText) continue;
          const wBegin = syllables[0].begin;
          const lastSyl = syllables[syllables.length - 1];
          const wEnd = typeof lastSyl.end === 'number' ? lastSyl.end : (typeof syllables[0].end === 'number' ? syllables[0].end : wBegin + 0.35);
          lineWords.push({
            text: fullWordText,
            begin: wBegin,
            end: Math.max(wBegin + 0.05, wEnd),
          });
        } else if (group && group.text && typeof group.begin === 'number') {
          const wBegin = group.begin;
          const wEnd = typeof group.end === 'number' ? group.end : wBegin + 0.35;
          lineWords.push({
            text: group.text.trim(),
            begin: wBegin,
            end: Math.max(wBegin + 0.05, wEnd),
          });
        }
      }
    }

    parsedLines.push({
      time: line.begin,
      endTime: typeof line.end === 'number' ? line.end : line.begin + 3.5,
      text: line.text.trim(),
      words: lineWords.length > 0 ? lineWords : undefined,
    });
  }

  if (parsedLines.length === 0) return null;

  // Reject degenerate all-zero timestamps and gracefully downgrade to plainLyrics
  if (!hasMeaningfulTimestamps(parsedLines)) {
    return {
      trackName: songData.title || defaultTitle,
      artistName: songData.artist || defaultArtist,
      duration: songData.duration || defaultDuration,
      instrumental: false,
      syncedLyrics: undefined,
      plainLyrics: plainFromLines || parsedLines.map((l) => l.text).join('\n'),
      parsedLines: undefined,
      hasWordSync: false,
      source: 'lrcred',
      isrc,
    };
  }

  parsedLines.sort((a, b) => a.time - b.time);

  const lrcLines = parsedLines.map((l) => {
    const m = Math.floor(l.time / 60);
    const s = Math.floor(l.time % 60);
    const ms = Math.floor((l.time % 1) / 0.01);
    const pad = (n: number) => n.toString().padStart(2, '0');
    return '[' + pad(m) + ':' + pad(s) + '.' + pad(ms) + '] ' + l.text;
  });

  return {
    trackName: songData.title || defaultTitle,
    artistName: songData.artist || defaultArtist,
    duration: songData.duration || defaultDuration,
    instrumental: false,
    syncedLyrics: lrcLines.join('\n'),
    plainLyrics: parsedLines.map((l) => l.text).join('\n'),
    parsedLines,
    hasWordSync: isWordSync && parsedLines.some((l) => l.words && l.words.length > 0),
    source: 'lrcred',
    isrc,
  };
}

function scoreLyricsCandidate(
  cand: LyricsResult,
  targetTitle: string,
  targetArtist: string,
  durationSec?: number
): number {
  let score = 0;

  const hasWord =
    Boolean(cand.hasWordSync) ||
    Boolean(cand.syncedLyrics && /<\d{2}:\d{2}/.test(cand.syncedLyrics));
  const hasSynced = Boolean(cand.syncedLyrics && cand.syncedLyrics.trim().length > 0);
  const hasPlain = Boolean(cand.plainLyrics && cand.plainLyrics.trim().length > 0);

  if (hasWord) score += 120;
  else if (hasSynced) score += 100;
  else if (hasPlain) score += 35;
  else if (cand.instrumental) score += 10;

  if (targetTitle) {
    const evalRes = evaluateCandidateMatch(
      targetTitle,
      targetArtist,
      cand.trackName || '',
      cand.artistName || '',
      durationSec,
      cand.duration
    );
    if (evalRes.exactTitle) score += 30;
    else score += Math.round(evalRes.titleScore * 20);
    if (evalRes.artistMatched) score += 40;
  }

  // Duration accuracy is paramount for synced lyrics timing alignment
  if (durationSec && durationSec > 0 && typeof cand.duration === 'number' && cand.duration > 0) {
    const diff = Math.abs(cand.duration - durationSec);
    if (diff <= 1.5) score += 95;
    else if (diff <= 3.5) score += 70;
    else if (diff <= 6.5) score += 40;
    else if (diff <= 12.0) score += 15;
    else if (diff > 40.0) score -= hasSynced ? 150 : 40;
    else if (diff > 20.0) score -= hasSynced ? 85 : 20;
  }

  return score;
}

function rankLyricsResults(
  results: LyricsResult[],
  targetTitle: string,
  targetArtist: string,
  durationSec?: number
): LyricsResult[] {
  return [...results].sort((a, b) => {
    const scoreA = scoreLyricsCandidate(a, targetTitle, targetArtist, durationSec);
    const scoreB = scoreLyricsCandidate(b, targetTitle, targetArtist, durationSec);
    if (scoreA !== scoreB) return scoreB - scoreA;

    if (durationSec && durationSec > 0) {
      const durA = typeof a.duration === 'number' && a.duration > 0 ? a.duration : 0;
      const durB = typeof b.duration === 'number' && b.duration > 0 ? b.duration : 0;
      if (durA > 0 && durB > 0) {
        return Math.abs(durA - durationSec) - Math.abs(durB - durationSec);
      }
    }
    return 0;
  });
}

export async function searchLyricsCandidates(
  query: string,
  durationSec?: number
): Promise<LyricsResult[]> {
  const q = query.trim();
  if (!q) return [];

  const lrclibPromise = (async (): Promise<LyricsResult[]> => {
    try {
      const { response: res } = await fetchLrclibWithRetry(
        `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`,
        2,
        4200
      );
      if (res && res.ok) {
        const candidates: any[] = await res.json();
        if (Array.isArray(candidates)) {
          return candidates
            .filter((c) => c && (c.syncedLyrics || c.plainLyrics || c.instrumental))
            .map((c) => parseCandidate({ ...c, source: 'lrclib' }));
        }
      }
    } catch {}
    return [];
  })();

  const lrcRedPromise = (async (): Promise<LyricsResult[]> => {
    try {
      const res = await fetch(`https://lrc.red/search.json?q=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (!data || !Array.isArray(data.hits)) return [];

      const topHits = data.hits.slice(0, 5);
      const songResults = await Promise.all(
        topHits.map(async (hit: any): Promise<LyricsResult | null> => {
          if (!hit || !hit.isrc) return null;
          try {
            const sRes = await fetch(`https://lrc.red/s/${encodeURIComponent(hit.isrc)}.song.json`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
              signal: AbortSignal.timeout(3500),
            });
            if (sRes.ok) {
              const sData = await sRes.json();
              return parseLrcRedSongData(sData, hit.title, hit.artist, hit.duration, hit.isrc);
            }
          } catch {}
          return null;
        })
      );
      return songResults.filter((r): r is LyricsResult => Boolean(r));
    } catch {}
    return [];
  })();

  const [lrclibResults, lrcRedResults] = await Promise.all([
    lrclibPromise.catch(() => []),
    lrcRedPromise.catch(() => []),
  ]);

  const combined = [...lrcRedResults, ...lrclibResults];
  if (durationSec && durationSec > 0) {
    return rankLyricsResults(combined, '', '', durationSec);
  }
  return combined;
}

// Fetch word-by-word synced lyrics from the free lrc.red service (tries primary artist + full artist + search)
export async function fetchLrcRedLyrics(
  title: string,
  artist: string,
  durationSec?: number
): Promise<LyricsResult | null> {
  if (!title) return null;
  const cleanT = cleanTitle(title);
  const cleanA = cleanArtist(artist);
  const artists = splitArtistList(cleanA);
  const primaryA = artists[0] || cleanA;

  try {
    const rawHits: any[] = [];
    const seenIsrc = new Set<string>();
    const addHits = (hits: any[]) => {
      for (const h of hits) {
        if (!h || !h.isrc || seenIsrc.has(h.isrc)) continue;
        if (isCandidateMatch(cleanT, cleanA, h.title || '', h.artist || '', durationSec, h.duration)) {
          seenIsrc.add(h.isrc);
          rawHits.push(h);
        }
      }
    };

    const requests: Promise<void>[] = [];

    // 1. Exact match.json with primary artist (crucial for multi-artist YouTube credits!)
    if (primaryA) {
      requests.push(
        fetch(
          `https://lrc.red/match.json?title=${encodeURIComponent(cleanT)}&artist=${encodeURIComponent(primaryA)}`,
          {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            signal: AbortSignal.timeout(3800),
          }
        )
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d && Array.isArray(d.hits)) addHits(d.hits);
          })
          .catch(() => {})
      );
    }

    // 2. Search.json with primary artist + title (catches slight punctuation / collab differences)
    const primaryQuery = primaryA ? `${primaryA} ${cleanT}`.trim() : cleanT;
    requests.push(
      fetch(`https://lrc.red/search.json?q=${encodeURIComponent(primaryQuery)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(3800),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && Array.isArray(d.hits)) addHits(d.hits);
        })
        .catch(() => {})
    );

    await Promise.all(requests);

    // 3. Fallback search.json with title only if uploader channel mismatched
    if (rawHits.length === 0 && primaryA) {
      try {
        const res = await fetch(`https://lrc.red/search.json?q=${encodeURIComponent(cleanT)}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: AbortSignal.timeout(3800),
        });
        if (res.ok) {
          const d = await res.json();
          if (d && Array.isArray(d.hits)) addHits(d.hits);
        }
      } catch {}
    }

    if (rawHits.length === 0) return null;

    // Pick best hit prioritizing closest duration
    let bestHit = rawHits[0];
    if (durationSec && durationSec > 0) {
      bestHit = rawHits.reduce((prev: any, cur: any) => {
        if (!prev.duration) return cur;
        if (!cur.duration) return prev;
        return Math.abs(cur.duration - durationSec) < Math.abs(prev.duration - durationSec) ? cur : prev;
      }, bestHit);
    }

    // Do not return a completely wrong-duration synced song (> 35s mismatch) when we know track duration
    if (
      durationSec &&
      durationSec > 15 &&
      typeof bestHit.duration === 'number' &&
      bestHit.duration > 15 &&
      Math.abs(bestHit.duration - durationSec) > 35
    ) {
      return null;
    }

    if (!bestHit || !bestHit.isrc) return null;

    const songUrl = `https://lrc.red/s/${encodeURIComponent(bestHit.isrc)}.song.json`;
    const songRes = await fetch(songUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(3800),
    });
    if (!songRes.ok) return null;
    const songData = await songRes.json();
    return parseLrcRedSongData(
      songData,
      bestHit.title || cleanT,
      bestHit.artist || cleanA,
      bestHit.duration,
      bestHit.isrc
    );
  } catch {
    return null;
  }
}

// Fetch lyrics using parallel lrc.red + LRCLIB structured/multi-artist/duration-aware search + YouTube Music fallback
export async function getTrackLyrics(
  title: string,
  artist: string,
  durationSec?: number,
  sourceId?: string,
  trackId?: string
): Promise<LyricsResult | null> {
  // 0. Check custom / user-saved lyrics first
  const custom = await getSavedCustomLyrics(title, artist, trackId || sourceId);
  if (custom) {
    const key = getCustomLyricsKey(title, artist);
    setCachedLyrics(key, custom);
    return custom;
  }

  const { title: resolvedTitle, artist: resolvedArtist } = extractArtistAndTitle(title, artist);
  const roundedDur = durationSec && durationSec > 0 ? Math.round(durationSec) : 0;
  const cacheKey = `${resolvedTitle.toLowerCase()}___${resolvedArtist.toLowerCase()}___${Math.round(roundedDur / 5)}`;

  const cached = getCachedLyrics(cacheKey);
  if (cached.hit) {
    return cached.value;
  }

  try {
    let anyNetworkFailure = false;
    const artists = splitArtistList(resolvedArtist);
    const primaryArtist = artists[0] || resolvedArtist;
    const baseTitle = stripSpeedOrRemixTags(resolvedTitle);
    const allCandidates: LyricsResult[] = [];
    const seenCandidateKeys = new Set<string>();

    const pushCandidate = (cand: LyricsResult | null) => {
      if (!cand) return;
      if (!cand.syncedLyrics && !cand.plainLyrics && !cand.instrumental) return;
      const dedupeKey = `${cand.source || 'lrclib'}|${cand.id || cand.isrc || ''}|${normText(cand.trackName)}|${normText(cand.artistName)}|${Math.round(cand.duration || 0)}`;
      if (seenCandidateKeys.has(dedupeKey)) return;
      seenCandidateKeys.add(dedupeKey);
      allCandidates.push(cand);
    };

    const runLrclibGet = async (tName: string, aName: string, withDur: boolean) => {
      if (!tName || !aName) return;
      const params = new URLSearchParams({ track_name: tName, artist_name: aName });
      if (withDur && roundedDur > 0) {
        params.set('duration', String(roundedDur));
      }
      const { response, hadNetworkError } = await fetchLrclibWithRetry(
        `https://lrclib.net/api/get?${params.toString()}`,
        1,
        3800
      );
      if (hadNetworkError) anyNetworkFailure = true;
      if (response && response.ok) {
        const data = await response.json();
        const parsed = parseCandidate({ ...data, source: 'lrclib' });
        if (isCandidateMatch(resolvedTitle, resolvedArtist, parsed.trackName, parsed.artistName, durationSec, parsed.duration)) {
          pushCandidate(parsed);
        }
      }
    };

    const runLrclibSearch = async (params: URLSearchParams, matchTitle: string) => {
      const { response, hadNetworkError } = await fetchLrclibWithRetry(
        `https://lrclib.net/api/search?${params.toString()}`,
        1,
        4200
      );
      if (hadNetworkError) anyNetworkFailure = true;
      if (response && response.ok) {
        const list: any[] = await response.json();
        if (Array.isArray(list)) {
          for (const raw of list) {
            if (!raw || (!raw.syncedLyrics && !raw.plainLyrics && !raw.instrumental)) continue;
            if (isCandidateMatch(matchTitle, resolvedArtist, raw.trackName || '', raw.artistName || '', durationSec, raw.duration)) {
              pushCandidate(parseCandidate({ ...raw, source: 'lrclib' }));
            }
          }
        }
      }
    };

    // Wave 1: High-precision parallel queries (lrc.red + LRCLIB exact + LRCLIB structured search + primary artist FTS)
    const wave1: Promise<void>[] = [
      fetchLrcRedLyrics(resolvedTitle, resolvedArtist, durationSec)
        .then((res) => pushCandidate(res))
        .catch(() => {
          anyNetworkFailure = true;
        }),
    ];

    if (primaryArtist) {
      wave1.push(runLrclibGet(resolvedTitle, primaryArtist, true));
      wave1.push(
        runLrclibSearch(
          new URLSearchParams({ track_name: resolvedTitle, artist_name: primaryArtist }),
          resolvedTitle
        )
      );
      const primaryQ = `${primaryArtist} ${resolvedTitle}`.replace(/[-–—_]/g, ' ').replace(/\s+/g, ' ').trim();
      wave1.push(runLrclibSearch(new URLSearchParams({ q: primaryQ }), resolvedTitle));
    }

    if (resolvedArtist && resolvedArtist !== primaryArtist) {
      wave1.push(runLrclibGet(resolvedTitle, resolvedArtist, true));
    }

    if (!primaryArtist) {
      wave1.push(runLrclibSearch(new URLSearchParams({ q: resolvedTitle }), resolvedTitle));
    }

    await Promise.all(wave1);

    // Check if Wave 1 already found a high-confidence synced match with accurate timing (<= 6s diff)
    const hasAccurateSynced = () =>
      allCandidates.some(
        (c) =>
          Boolean(c.syncedLyrics) &&
          (!durationSec ||
            !c.duration ||
            Math.abs(c.duration - durationSec) <= 6.5)
      );

    // Wave 2: Broader fallbacks if no accurately-timed synced lyrics yet
    if (!hasAccurateSynced()) {
      const wave2: Promise<void>[] = [];

      // 2a. Secondary collab artist (e.g., track indexed under featured/second artist!)
      if (artists.length > 1) {
        const secondArtist = artists[1];
        wave2.push(
          runLrclibSearch(
            new URLSearchParams({ track_name: resolvedTitle, artist_name: secondArtist }),
            resolvedTitle
          )
        );
      }

      // 2b. Title-only search (rescues YouTube/SoundCloud tracks uploaded under label/reposter channels via duration verification!)
      if (primaryArtist) {
        const titleOnly = resolvedTitle.replace(/[-–—_]/g, ' ').replace(/\s+/g, ' ').trim();
        if (titleOnly.length >= 2) {
          wave2.push(runLrclibSearch(new URLSearchParams({ q: titleOnly }), resolvedTitle));
        }
      }

      // 2c. Base title fallback (strips Slowed/Remix/VIP tags if different from resolvedTitle)
      if (baseTitle && baseTitle.toLowerCase() !== resolvedTitle.toLowerCase()) {
        const baseParams = primaryArtist
          ? new URLSearchParams({ track_name: baseTitle, artist_name: primaryArtist })
          : new URLSearchParams({ q: baseTitle });
        wave2.push(runLrclibSearch(baseParams, baseTitle));
        wave2.push(
          fetchLrcRedLyrics(baseTitle, resolvedArtist, durationSec)
            .then((res) => pushCandidate(res))
            .catch(() => {})
        );
      }

      if (wave2.length > 0) {
        await Promise.all(wave2);
      }
    }

    if (allCandidates.length > 0) {
      const ranked = rankLyricsResults(allCandidates, resolvedTitle, resolvedArtist, durationSec);
      const best = ranked[0];
      if (best) {
        // If best candidate has syncedLyrics but its duration is wildly wrong (> 35s off), strip broken timestamps and show plainLyrics instead of desynced karaoke!
        let finalResult = best;
        if (
          best.syncedLyrics &&
          durationSec &&
          durationSec > 20 &&
          best.duration &&
          best.duration > 20 &&
          Math.abs(best.duration - durationSec) > 35
        ) {
          finalResult = {
            ...best,
            syncedLyrics: undefined,
            parsedLines: undefined,
            hasWordSync: false,
            plainLyrics: best.plainLyrics || best.parsedLines?.map((l) => l.text).join('\n'),
          };
        }
        setCachedLyrics(cacheKey, finalResult);
        return finalResult;
      }
    }

    // Wave 3: Fallback: YouTube Music Lyrics if videoId / sourceId exists
    const cleanId = sourceId?.replace(/^(yt-|sc-|dm-yt-\d+-|dm-sc-\d+-|dm-)/, '');
    if (cleanId) {
      let ytLyricsText: string | undefined;

      if (window.electronAPI?.getLyrics) {
        try {
          ytLyricsText = await window.electronAPI.getLyrics(cleanId);
        } catch {}
      } else {
        try {
          const res = await fetch(`/api/music/lyrics?videoId=${encodeURIComponent(cleanId)}`);
          if (res && res.ok) {
            const data = await res.json();
            ytLyricsText = data.lyrics;
          }
        } catch {}
      }

      if (ytLyricsText && ytLyricsText.trim()) {
        const result: LyricsResult = {
          trackName: resolvedTitle,
          artistName: resolvedArtist,
          instrumental: false,
          plainLyrics: ytLyricsText.trim(),
        };
        setCachedLyrics(cacheKey, result);
        return result;
      }
    }

    // Only cache negative miss briefly (15s) and NEVER when a network error/timeout occurred!
    if (!anyNetworkFailure) {
      setCachedLyrics(cacheKey, null, NEGATIVE_CACHE_TTL_MS);
    }
    return null;
  } catch (err) {
    console.warn('[Lyrics] Fetch failed:', err);
    return null;
  }
}
