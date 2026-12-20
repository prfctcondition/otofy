import { Innertube, ClientType } from 'youtubei.js';
import scResolver from './scResolver.js';
import { cleanArtistAndTitle } from './trackParser.js';
import { electronFetch } from './networkService.js';
import { LRUCache } from './lruCache.js';

export interface ResolveResult {
  url: string;
  format: string;
  duration: number;
}

export interface YTSearchResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: string;
  durationSec: number;
  source: 'YT';
  artworkUrl?: string;
  sourceId: string;
}

interface StreamCacheEntry {
  url: string;
  format: string;
  duration: number;
  expiresAt: number;
}

const STREAM_CACHE_MAX_TTL_MS = 45 * 60 * 1000; // 45 minutes max
const FETCH_TIMEOUT_MS = 8000;
const VERIFY_TIMEOUT_MS = 4000;
const EXTRACT_STEP_TIMEOUT_MS = 8000;
const EXTRACT_BUDGET_MS = 18000;
const RESOLVE_BUDGET_MS = 22000;
const MAX_ALT_EXTRACTIONS = 3;

const streamCache = new LRUCache<StreamCacheEntry>({
  maxEntries: 200,
  defaultTtlMs: STREAM_CACHE_MAX_TTL_MS,
});

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message = 'Operation timed out'): Promise<T> {
  if (timeoutMs <= 0) {
    return Promise.reject(new Error(message));
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const timedElectronFetch: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const externalSignal = init?.signal;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    return await electronFetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
};

function isValidStreamUrl(url: unknown): url is string {
  return typeof url === 'string' && url.trim().length > 0;
}

function getUrlExpireTtl(url: string): number {
  const m = url.match(/[?&]expire=(\d+)/);
  if (m && m[1]) {
    const expMs = parseInt(m[1], 10) * 1000;
    const rawRemaining = expMs - Date.now();
    if (rawRemaining <= 15_000) {
      return 0;
    }
    const remaining = rawRemaining - 120_000;
    if (remaining > 0) {
      return Math.min(STREAM_CACHE_MAX_TTL_MS, remaining);
    }
    return Math.min(60_000, rawRemaining - 10_000);
  }
  return STREAM_CACHE_MAX_TTL_MS;
}

function cacheResolvedStream(videoId: string, stream: ResolveResult): void {
  if (!videoId || !isValidStreamUrl(stream.url)) return;
  const ttl = getUrlExpireTtl(stream.url);
  if (ttl > 0) {
    streamCache.set(
      videoId,
      {
        ...stream,
        url: stream.url.trim(),
        expiresAt: Date.now() + ttl,
      },
      ttl
    );
  }
}

export function invalidateStreamCache(videoId: string): boolean {
  const cleanId = (videoId || '').trim();
  if (!cleanId) return false;
  return streamCache.delete(cleanId);
}

let visionClientPromise: Promise<Innertube> | null = null;
let vrClientPromise: Promise<Innertube> | null = null;
let iosClientPromise: Promise<Innertube> | null = null;
let tvClientPromise: Promise<Innertube> | null = null;
let consecutiveExtractFailures = 0;

export function resetClientPromisesOnly(): void {
  visionClientPromise = null;
  vrClientPromise = null;
  iosClientPromise = null;
  tvClientPromise = null;
}

export function resetClients(): void {
  resetClientPromisesOnly();
  consecutiveExtractFailures = 0;
  streamCache.clear();
}

export async function getVisionClient(): Promise<Innertube> {
  if (!visionClientPromise) {
    visionClientPromise = withTimeout(
      Innertube.create({
        client_type: ClientType.VISIONOS,
        fetch: timedElectronFetch,
      }),
      FETCH_TIMEOUT_MS,
      'VisionOS client init timed out'
    ).catch((err) => {
      visionClientPromise = null;
      throw err;
    });
  }
  return visionClientPromise;
}

export async function getVrClient(): Promise<Innertube> {
  if (!vrClientPromise) {
    vrClientPromise = withTimeout(
      Innertube.create({
        client_type: ClientType.ANDROID_VR,
        fetch: timedElectronFetch,
      }),
      FETCH_TIMEOUT_MS,
      'Android VR client init timed out'
    ).catch((err) => {
      vrClientPromise = null;
      throw err;
    });
  }
  return vrClientPromise;
}

export async function getIosClient(): Promise<Innertube> {
  if (!iosClientPromise) {
    iosClientPromise = withTimeout(
      Innertube.create({
        client_type: ClientType.IOS,
        fetch: timedElectronFetch,
      }),
      FETCH_TIMEOUT_MS,
      'iOS client init timed out'
    ).catch((err) => {
      iosClientPromise = null;
      throw err;
    });
  }
  return iosClientPromise;
}

export async function getTvClient(): Promise<Innertube> {
  if (!tvClientPromise) {
    tvClientPromise = withTimeout(
      Innertube.create({
        client_type: ClientType.TV,
        fetch: timedElectronFetch,
      }),
      FETCH_TIMEOUT_MS,
      'TV client init timed out'
    ).catch((err) => {
      tvClientPromise = null;
      throw err;
    });
  }
  return tvClientPromise;
}

// Background pre-warm of VisionOS and iOS client sessions
getVisionClient().catch((e) => {
  console.warn('[YTResolver] Initial VisionOS client pre-warm:', e?.message || e);
});
getIosClient().catch((e) => {
  console.warn('[YTResolver] Initial iOS client pre-warm:', e?.message || e);
});

export function parseDurationToSec(durationStr: string): number {
  if (!durationStr) return 0;
  const parts = durationStr.split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

export function formatDuration(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function getGoogleVideoHeaders(url: string): { 'User-Agent': string; Referer?: string } {
  let client = '';
  try {
    const parsed = new URL(url);
    client = (parsed.searchParams.get('c') || '').toUpperCase();
  } catch {
    const m = url.match(/[?&]c=([^&#]+)/i);
    client = m ? decodeURIComponent(m[1]).toUpperCase() : '';
  }

  if (client === 'VISIONOS') {
    return {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    };
  }
  if (client === 'IOS' || client === 'IOS_MUSIC') {
    return {
      'User-Agent':
        'com.google.ios.youtube/20.03.02 (iPhone16,2; U; CPU iOS 18_2 like Mac OS X;)',
    };
  }
  if (client === 'ANDROID_VR') {
    return {
      'User-Agent':
        'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    };
  }
  if (client === 'ANDROID_MUSIC') {
    return {
      'User-Agent':
        'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 11; en_US) gzip',
    };
  }
  if (client.startsWith('TV')) {
    return {
      'User-Agent':
        'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
      Referer: 'https://www.youtube.com/tv',
    };
  }
  return {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    Referer: 'https://www.youtube.com/',
  };
}

// Remember the last client label that passed Range verification on this network/VPN
let lastWorkingClientLabel: string | null = null;
let lastWorkingClientAtMs = 0;
const STICKY_CLIENT_TTL_MS = 10 * 60 * 1000;

async function verifyStreamUrl(url: string, timeoutMs = VERIFY_TIMEOUT_MS): Promise<boolean> {
  if (!isValidStreamUrl(url)) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    const gvHeaders = getGoogleVideoHeaders(url);
    const reqHeaders: Record<string, string> = {
      Range: 'bytes=0-1',
      'User-Agent': gvHeaders['User-Agent'],
    };
    if (gvHeaders.Referer) {
      reqHeaders.Referer = gvHeaders.Referer;
    }
    const res = await electronFetch(url.trim(), {
      method: 'GET',
      signal: controller.signal,
      headers: reqHeaders,
    });
    res.body?.cancel().catch(() => {});
    return res.status === 200 || res.status === 206;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export interface ExtractionResponse {
  stream: ResolveResult | null;
  isBotChallenge: boolean;
}

export function isStrictAlternativeMatch(
  candidate: YTSearchResult,
  originalTitle?: string,
  originalArtist?: string,
  originalDurationSec?: number
): boolean {
  const candTitleLower = (candidate.title || '').toLowerCase();
  const origTitleLower = (originalTitle || '').toLowerCase();
  const candArtistLower = (candidate.artist || '').toLowerCase();
  const origArtistLower = (originalArtist || '').toLowerCase();

  // 1. Negative keyword blacklist (covers, karaoke, amateur instruments, speed mods)
  const blacklist = [
    'cover',
    'кавер',
    'karaoke',
    'караоке',
    'instrumental',
    'инструментал',
    'tutorial',
    'guitar',
    'piano',
    'acoustic',
    'slowed',
    'reverb',
    'sped up',
    'speed up',
    'nightcore',
    '8d audio',
    'bass boosted',
  ];

  for (const word of blacklist) {
    if (candTitleLower.includes(word) && !origTitleLower.includes(word)) {
      return false;
    }
  }

  // 2. Strict check for "remix": reject if candidate is a remix unless original title was also a remix
  if (candTitleLower.includes('remix') && !origTitleLower.includes('remix')) {
    return false;
  }

  // 3. Strict check for "live": reject unless original title explicitly had "live"
  if (candTitleLower.includes('live') && !origTitleLower.includes('live')) {
    return false;
  }

  // 4. Strict duration check: |cand - orig| <= 12s (if original duration is known and > 10s)
  if (originalDurationSec && originalDurationSec > 10 && candidate.durationSec > 0) {
    const diff = Math.abs(candidate.durationSec - originalDurationSec);
    if (diff > 12) {
      return false;
    }
  }

  // 5. Channel and artist priority
  const isTopic = candArtistLower.endsWith(' - topic') || candArtistLower.endsWith(' topic');
  const isVevo = candArtistLower.includes('vevo') || candTitleLower.includes('vevo');
  const artistMatches = Boolean(
    origArtistLower &&
    (candArtistLower.includes(origArtistLower) || origArtistLower.includes(candArtistLower))
  );

  // If candidate is not a Topic channel, not Vevo, and doesn't match the artist name, reject
  if (!isTopic && !isVevo && !artistMatches) {
    return false;
  }

  return true;
}

async function tryInnertubeClient(
  label: string,
  getClient: () => Promise<Innertube>,
  vId: string,
  budgetMs: number,
  checkStatus: (status?: string, reason?: string) => void,
  retryParseError = false
): Promise<ResolveResult | null> {
  const stepDeadline = Date.now() + budgetMs;
  try {
    const remainingForInfo = () => Math.max(500, stepDeadline - Date.now());
    const yt = await withTimeout(getClient(), remainingForInfo(), `${label} client timed out`);
    let info: any;
    try {
      info = await withTimeout(yt.getBasicInfo(vId), remainingForInfo(), `${label} getBasicInfo timed out`);
    } catch (parseErr: any) {
      if (
        retryParseError &&
        stepDeadline - Date.now() > 1500 &&
        (parseErr?.message?.includes('not found') || parseErr?.message?.includes('PlayerErrorCommand'))
      ) {
        info = await withTimeout(yt.getBasicInfo(vId), remainingForInfo(), `${label} retry timed out`);
      } else {
        throw parseErr;
      }
    }

    checkStatus(info.playability_status?.status, info.playability_status?.reason);
    if (!info.playability_status || info.playability_status.status === 'OK') {
      const audioFormat = info.chooseFormat({ type: 'audio', quality: 'best' });
      if (audioFormat && isValidStreamUrl(audioFormat.url)) {
        const remainingVerify = stepDeadline - Date.now();
        if (remainingVerify <= 300) return null;
        const isReachable = await verifyStreamUrl(
          audioFormat.url,
          Math.min(VERIFY_TIMEOUT_MS, remainingVerify)
        );
        if (isReachable) {
          const durSec =
            Math.round(Number(audioFormat.approx_duration_ms || 0) / 1000) ||
            Math.round(info.basic_info?.duration || 0);
          return {
            url: audioFormat.url.trim(),
            format: audioFormat.mime_type?.includes('opus') ? 'opus' : 'm4a',
            duration: durSec,
          };
        }
      }
    } else if (label === 'VisionOS') {
      console.warn(
        `[YTResolver] Video ${vId} playability status: ${info.playability_status.status} (${info.playability_status.reason || ''})`
      );
    }
  } catch (err: any) {
    console.warn(`[YTResolver] ${label} failed for ${vId}:`, err?.message || err);
  }
  return null;
}

export async function extractFromVideoId(
  vId: string,
  deadlineMs?: number
): Promise<ExtractionResponse> {
  const effectiveDeadline = deadlineMs ?? Date.now() + EXTRACT_BUDGET_MS;
  let isBotChallenge = false;

  const checkStatus = (status?: string, reason?: string) => {
    if (reason && /bot|sign in to confirm you'?re not a bot|unusual traffic|automated queries/i.test(reason)) {
      isBotChallenge = true;
    }
  };

  const innertubeSteps: Array<{
    label: string;
    getClient: () => Promise<Innertube>;
    retryParseError?: boolean;
  }> = [
    { label: 'VisionOS', getClient: getVisionClient, retryParseError: true },
    { label: 'Android VR', getClient: getVrClient },
    { label: 'iOS', getClient: getIosClient },
    { label: 'TV', getClient: getTvClient },
  ];

  // Promote the last working client on this network/VPN to index 0 for faster playback
  if (lastWorkingClientLabel && Date.now() - lastWorkingClientAtMs < STICKY_CLIENT_TTL_MS) {
    const idx = innertubeSteps.findIndex((s) => s.label === lastWorkingClientLabel);
    if (idx > 0) {
      const [promoted] = innertubeSteps.splice(idx, 1);
      innertubeSteps.unshift(promoted);
    }
  }

  for (const step of innertubeSteps) {
    const remaining = effectiveDeadline - Date.now();
    if (remaining <= 500) {
      return { stream: null, isBotChallenge };
    }
    const stream = await tryInnertubeClient(
      step.label,
      step.getClient,
      vId,
      Math.min(EXTRACT_STEP_TIMEOUT_MS, remaining),
      checkStatus,
      Boolean(step.retryParseError)
    );
    if (stream) {
      lastWorkingClientLabel = step.label;
      lastWorkingClientAtMs = Date.now();
      return { stream, isBotChallenge: false };
    }
  }

  // 5. ANDROID_MUSIC endpoint
  const remainingMusic = effectiveDeadline - Date.now();
  if (remainingMusic <= 500) {
    return { stream: null, isBotChallenge };
  }

  try {
    const endpoint = 'https://music.youtube.com/youtubei/v1/player';
    const body = {
      context: {
        client: {
          clientName: 'ANDROID_MUSIC',
          clientVersion: '7.27.52',
          androidSdkVersion: 30,
          hl: 'en',
          gl: 'US',
        },
      },
      videoId: vId,
    };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 11; en_US) gzip',
    };

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.min(FETCH_TIMEOUT_MS, remainingMusic)),
    });

    if (response.ok) {
      const data: any = await withTimeout(
        response.json(),
        Math.max(500, effectiveDeadline - Date.now()),
        'ANDROID_MUSIC json parse timed out'
      );
      checkStatus(data?.playabilityStatus?.status, data?.playabilityStatus?.reason);
      if (!data?.playabilityStatus || data.playabilityStatus.status === 'OK') {
        const adaptiveFormats: any[] = data?.streamingData?.adaptiveFormats || [];
        const audioFormats = adaptiveFormats.filter(
          (f) => f.mimeType && f.mimeType.startsWith('audio/') && isValidStreamUrl(f.url)
        );
        if (audioFormats.length > 0) {
          const chosen =
            audioFormats.find((f) => f.itag === 251) ||
            audioFormats.find((f) => f.itag === 140) ||
            audioFormats[0];
          const remainingVerify = effectiveDeadline - Date.now();
          if (chosen && isValidStreamUrl(chosen.url) && remainingVerify > 300) {
            const isReachable = await verifyStreamUrl(
              chosen.url,
              Math.min(VERIFY_TIMEOUT_MS, remainingVerify)
            );
            if (isReachable) {
              const durSec = Math.round(Number(chosen.approxDurationMs) / 1000) || 0;
              return {
                stream: {
                  url: chosen.url.trim(),
                  format: chosen.mimeType?.includes('opus') ? 'opus' : 'm4a',
                  duration: durSec,
                },
                isBotChallenge: false,
              };
            }
          }
        }
      }
    }
  } catch (err: any) {
    console.warn(`[YTResolver] ANDROID_MUSIC failed for ${vId}:`, err?.message || err);
  }

  return { stream: null, isBotChallenge };
}

async function extractWithClientRecovery(
  vId: string,
  forceRefresh = false,
  deadlineMs?: number
): Promise<ExtractionResponse> {
  if (forceRefresh) {
    resetClientPromisesOnly();
  }
  const res = await extractFromVideoId(vId, deadlineMs);
  if (res.stream) {
    consecutiveExtractFailures = 0;
    return res;
  }
  consecutiveExtractFailures++;
  const hasBudgetForRetry = !deadlineMs || deadlineMs - Date.now() > 4000;
  if (consecutiveExtractFailures >= 2 && hasBudgetForRetry) {
    console.warn('[YTResolver] Multiple consecutive failures detected, refreshing YouTube client sessions...');
    resetClientPromisesOnly();
    consecutiveExtractFailures = 0;
    return await extractFromVideoId(vId, deadlineMs);
  }
  return res;
}

export async function resolve(
  videoId: string,
  title?: string,
  artist?: string,
  userCookie?: string,
  excludeIds: string[] = [],
  originalDurationSec?: number,
  forceRefresh = false
): Promise<ResolveResult> {
  const resolveDeadline = Date.now() + RESOLVE_BUDGET_MS;

  if (forceRefresh && videoId) {
    invalidateStreamCache(videoId);
  }

  let actualVideoId = videoId;
  const isDirectYtId = Boolean(
    videoId && videoId.length === 11 && /^[a-zA-Z0-9_-]{11}$/.test(videoId)
  );

  if (!isDirectYtId) {
    try {
      const q = `${title || ''} ${artist || ''}`.trim() || videoId;
      const remaining = resolveDeadline - Date.now();
      if (remaining > 1000) {
        const hits = await withTimeout(
          search(q),
          Math.min(FETCH_TIMEOUT_MS, remaining),
          'VideoId lookup search timed out'
        );
        if (hits.length > 0 && hits[0].sourceId) {
          actualVideoId = hits[0].sourceId;
        }
      }
    } catch (err) {
      console.warn('[YTResolver] VideoId lookup failed:', err);
    }
  }

  const now = Date.now();
  const excludedSet = new Set<string>(excludeIds || []);
  let hadBotChallenge = false;

  // 0. Check in-memory LRU stream cache (skip if forceRefresh requested)
  if (actualVideoId && forceRefresh) {
    invalidateStreamCache(actualVideoId);
  } else if (actualVideoId && !excludedSet.has(actualVideoId)) {
    const cached = streamCache.get(actualVideoId);
    if (cached && cached.expiresAt > now && isValidStreamUrl(cached.url)) {
      return {
        url: cached.url,
        format: cached.format,
        duration: cached.duration,
      };
    }
    if (cached) {
      invalidateStreamCache(actualVideoId);
    }
  }

  // 1. Try primary video ID
  if (actualVideoId && !excludedSet.has(actualVideoId) && resolveDeadline - Date.now() > 1000) {
    const primaryRes = await extractWithClientRecovery(actualVideoId, forceRefresh, resolveDeadline);
    if (primaryRes.stream && isValidStreamUrl(primaryRes.stream.url)) {
      cacheResolvedStream(actualVideoId, primaryRes.stream);
      return primaryRes.stream;
    }
    if (primaryRes.isBotChallenge) {
      hadBotChallenge = true;
    }
    excludedSet.add(actualVideoId);
  }

  // 2. If primary video is unavailable/geo-blocked, search YouTube for alternative uploads of this song
  const remainingBeforeAlt = resolveDeadline - Date.now();
  if (remainingBeforeAlt > 2000) {
    const query = `${title || ''} ${artist || ''}`.trim() || videoId;
    console.warn(
      `[YTResolver] Primary video "${actualVideoId}" is unavailable or restricted (botChallenge=${hadBotChallenge}). Searching YouTube for alternative official uploads of "${query}"...`
    );

    try {
      const hits = await withTimeout(
        search(query),
        Math.min(FETCH_TIMEOUT_MS, remainingBeforeAlt),
        'Alternative YouTube search timed out'
      );
      let altAttempts = 0;
      for (const cand of hits) {
        if (altAttempts >= MAX_ALT_EXTRACTIONS) break;
        if (resolveDeadline - Date.now() <= 1000) break;
        if (!cand.sourceId || excludedSet.has(cand.sourceId)) continue;
        excludedSet.add(cand.sourceId);

        // Strict anti-cover, anti-remix, anti-karaoke filter!
        if (!isStrictAlternativeMatch(cand, title, artist, originalDurationSec)) {
          console.log(`[YTResolver] Rejecting alternative "${cand.title}" by "${cand.artist}" (failed strict filter)`);
          continue;
        }

        altAttempts++;
        const altRes = await extractWithClientRecovery(cand.sourceId, false, resolveDeadline);
        if (altRes.stream && isValidStreamUrl(altRes.stream.url)) {
          console.log(
            `[YTResolver] Found working alternative YouTube stream: ${cand.sourceId} ("${cand.title}" by ${cand.artist})`
          );
          if (actualVideoId) {
            cacheResolvedStream(actualVideoId, altRes.stream);
          }
          return altRes.stream;
        }
        if (altRes.isBotChallenge) {
          hadBotChallenge = true;
        }
      }
    } catch (searchErr) {
      console.warn('[YTResolver] YouTube alternative search failed:', searchErr);
    }
  }

  // Note: Cross-source SoundCloud fallback during normal playback is removed
  // to guarantee no mismatched covers/bootlegs are played.

  if (hadBotChallenge) {
    const botErr = new Error("YOUTUBE_BOT_CHALLENGE: Sign in to confirm you're not a bot");
    (botErr as any).code = 'YOUTUBE_BOT_CHALLENGE';
    throw botErr;
  }

  throw new Error(`Could not resolve playable audio stream for video: ${videoId}`);
}

export async function search(query: string): Promise<YTSearchResult[]> {
  const endpoint = 'https://music.youtube.com/youtubei/v1/search';
  const body = {
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20240101.01.00',
        hl: 'en',
        gl: 'US',
      },
    },
    query,
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Referer: 'https://music.youtube.com/',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`YouTube search API failed with status: ${response.status}`);
  }

  const data: any = await response.json();
  const results: YTSearchResult[] = [];

  const sectionContents: any[] =
    data?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ||
    [];

  for (const section of sectionContents) {
    const cardTitle = section?.musicCardShelfRenderer?.title?.runs?.[0]?.text;
    const items =
      section?.musicShelfRenderer?.contents ||
      section?.musicCardShelfRenderer?.contents ||
      section?.itemSectionRenderer?.contents ||
      [];

    for (const item of items) {
      const listItem = item?.musicResponsiveListItemRenderer;
      if (!listItem) continue;

      let videoId =
        listItem.playlistItemData?.videoId ||
        listItem.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;

      const flexCols = listItem.flexColumns || [];
      const col0Runs = flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      if (!videoId && col0Runs[0]?.navigationEndpoint?.watchEndpoint?.videoId) {
        videoId = col0Runs[0].navigationEndpoint.watchEndpoint.videoId;
      }

      if (!videoId) continue;

      const title = col0Runs[0]?.text || 'Unknown Title';
      const col1Runs: any[] = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      const meaningfulRuns = col1Runs.filter((r: any) => r?.text && r.text !== ' • ' && r.text !== '•');

      let artist = 'Unknown Artist';
      let album = '';
      let durationStr = '0:00';

      if (meaningfulRuns.length > 0) {
        const lastRun = meaningfulRuns[meaningfulRuns.length - 1]?.text;
        if (/^\d+:\d+(:\d+)?$/.test(lastRun)) {
          durationStr = lastRun;
          meaningfulRuns.pop();
        }

        // Filter out types like Song, Video, Single, EP
        const authorRuns = meaningfulRuns.filter(
          (r: any) => !['Song', 'Video', 'Single', 'Album', 'EP'].includes(r.text)
        );

        if (authorRuns.length > 0) {
          artist = authorRuns[0].text;
          if (authorRuns[1]) album = authorRuns[1].text;
        }
      }

      if (durationStr === '0:00' && Array.isArray(listItem.fixedColumns)) {
        for (const fc of listItem.fixedColumns) {
          const fcRuns = fc?.musicResponsiveListItemFixedColumnRenderer?.text?.runs || [];
          const fcText = fcRuns.map((r: any) => r?.text || '').join('').trim();
          const m = fcText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
          if (m && m[1] !== '0:00') {
            durationStr = m[1];
            break;
          }
        }
      }

      // If artist was not found or was assigned 'Song' / 'Video' / 'Unknown Artist'
      if (!artist || ['Song', 'Video', 'Unknown Artist'].includes(artist)) {
        if (cardTitle) {
          artist = cardTitle;
        } else {
          // Check play button accessibility label: "Play Save That Shit - Lil Peep"
          const playLabel =
            listItem.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.accessibilityPlayData?.accessibilityData?.label;
          if (playLabel && playLabel.includes(' - ')) {
            const parts = playLabel.replace(/^Play\s+/i, '').split(' - ');
            if (parts[1]) artist = parts[1].trim();
          } else {
            artist = query.trim();
          }
        }
      }

      const thumbs = listItem.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const artworkUrl = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : undefined;
      const durationSec = parseDurationToSec(durationStr);

      const { title: finalTitle, artist: finalArtist } = cleanArtistAndTitle(
        title,
        artist || cardTitle || query
      );

      results.push({
        id: videoId,
        title: finalTitle,
        artist: finalArtist,
        album,
        duration: durationStr,
        durationSec,
        source: 'YT',
        artworkUrl,
        sourceId: videoId,
      });
    }
  }

  return results;
}

export interface ArtistAlbum {
  title: string;
  year?: string;
  artworkUrl?: string;
  browseId?: string;
  type?: string;
}

export interface ArtistDetailsResult {
  artist: string;
  avatarUrl?: string;
  bio?: string;
  browseId?: string;
  topTracks: YTSearchResult[];
  albums: ArtistAlbum[];
}

export async function getArtistDetails(artistName: string): Promise<ArtistDetailsResult> {
  const cleanName = artistName.trim();
  let artist = cleanName;
  let avatarUrl: string | undefined;
  let bio: string | undefined;
  let browseId: string | undefined;
  const topTracks: YTSearchResult[] = [];
  const albums: ArtistAlbum[] = [];

  try {
    // 1. Search YouTube Music for artist card and channel browseId
    const endpoint = 'https://music.youtube.com/youtubei/v1/search';
    const body = {
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: '1.20240101.01.00',
          hl: 'en',
          gl: 'US',
        },
      },
      query: cleanName,
    };

    const sRes = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://music.youtube.com/',
      },
      body: JSON.stringify(body),
    });

    if (sRes.ok) {
      const sData: any = await sRes.json();
      const sections =
        sData?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ||
        [];
      const card = sections.find((s: any) => s.musicCardShelfRenderer)?.musicCardShelfRenderer;
      if (card) {
        artist = card.title?.runs?.[0]?.text || artist;
        browseId =
          card.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
          card.onTap?.navigationEndpoint?.browseEndpoint?.browseId;
        const thumbs = card.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        if (thumbs.length > 0) {
          avatarUrl = thumbs[thumbs.length - 1].url;
        }

        const cardItems = card.contents || [];
        for (const item of cardItems) {
          const r = item.musicResponsiveListItemRenderer;
          if (!r) continue;
          const vId =
            r.playlistItemData?.videoId ||
            r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
          if (!vId) continue;
          const title =
            r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text ||
            'Untitled';
          const col1Runs =
            r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
          const rawLast1 = col1Runs[col1Runs.length - 1]?.text || '';
          let durStr = /^\d{1,2}:\d{2}(?::\d{2})?$/.test(rawLast1) ? rawLast1 : '0:00';
          if (durStr === '0:00' && Array.isArray(r.fixedColumns)) {
            for (const fc of r.fixedColumns) {
              const fcText = (fc?.musicResponsiveListItemFixedColumnRenderer?.text?.runs || [])
                .map((x: any) => x?.text || '')
                .join('')
                .trim();
              const m = fcText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
              if (m && m[1] !== '0:00') {
                durStr = m[1];
                break;
              }
            }
          }
          const artwork =
            r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url;

          topTracks.push({
            id: vId,
            title,
            artist,
            album: `${artist} Essentials`,
            duration: durStr,
            durationSec: parseDurationToSec(durStr),
            source: 'YT',
            artworkUrl: artwork || `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
            sourceId: vId,
          });
        }
      }
    }

    // 2. Browse official channel if browseId found
    if (browseId) {
      const bRes = await fetch('https://music.youtube.com/youtubei/v1/browse', {
        method: 'POST',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Referer: 'https://music.youtube.com/',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: '1.20240101.01.00',
              hl: 'en',
              gl: 'US',
            },
          },
          browseId,
        }),
      });

      if (bRes.ok) {
        const bData: any = await bRes.json();
        const header =
          bData.header?.musicImmersiveHeaderRenderer || bData.header?.musicVisualHeaderRenderer;
        if (header?.description?.runs?.[0]?.text) {
          bio = header.description.runs[0].text;
        }
        if (
          !avatarUrl &&
          header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.length > 0
        ) {
          const tbs = header.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
          avatarUrl = tbs[tbs.length - 1].url;
        }

        const bSections =
          bData.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ||
          [];
        for (const s of bSections) {
          // Top songs shelf
          const shelf = s.musicShelfRenderer;
          if (shelf && shelf.contents) {
            for (const item of shelf.contents) {
              const r = item.musicResponsiveListItemRenderer;
              if (!r) continue;
              const vId =
                r.playlistItemData?.videoId ||
                r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
              if (!vId) continue;
              const title =
                r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text ||
                'Untitled';
              const col1Runs =
                r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
              const rawLast2 = col1Runs[col1Runs.length - 1]?.text || '';
              let durStr = /^\d{1,2}:\d{2}(?::\d{2})?$/.test(rawLast2) ? rawLast2 : '0:00';
              if (durStr === '0:00' && Array.isArray(r.fixedColumns)) {
                for (const fc of r.fixedColumns) {
                  const fcText = (fc?.musicResponsiveListItemFixedColumnRenderer?.text?.runs || [])
                    .map((x: any) => x?.text || '')
                    .join('')
                    .trim();
                  const m = fcText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
                  if (m && m[1] !== '0:00') {
                    durStr = m[1];
                    break;
                  }
                }
              }
              const albumName = col1Runs.length > 2 ? col1Runs[1]?.text : `${artist} Top Tracks`;
              const artwork =
                r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url;

              if (!topTracks.some((t) => t.id === vId)) {
                topTracks.push({
                  id: vId,
                  title,
                  artist,
                  album: albumName,
                  duration: durStr,
                  durationSec: parseDurationToSec(durStr),
                  source: 'YT',
                  artworkUrl: artwork || `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
                  sourceId: vId,
                });
              }
            }
          }

          // Albums carousel
          const carousel = s.musicCarouselShelfRenderer;
          if (carousel && carousel.contents) {
            for (const item of carousel.contents) {
              const r = item.musicTwoRowItemRenderer;
              if (!r) continue;
              const alTitle = r.title?.runs?.[0]?.text;
              if (!alTitle) continue;
              const subtitleRuns =
                r.subtitle?.runs?.map((x: any) => x.text).join('') || '';
              const alBrowseId = r.navigationEndpoint?.browseEndpoint?.browseId;
              const alArtwork =
                r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]
                  ?.url;

              if (!albums.some((a) => a.title.toLowerCase() === alTitle.toLowerCase())) {
                albums.push({
                  title: alTitle,
                  year: subtitleRuns,
                  artworkUrl: alArtwork,
                  browseId: alBrowseId,
                  type: subtitleRuns.toLowerCase().includes('single') ? 'Single' : 'Album',
                });
              }
            }
          }
        }
      }
    }

    // 3. Supplement top tracks if fewer than 20
    if (topTracks.length < 20) {
      const moreTracks = await search(`${cleanName} official audio`);
      for (const mt of moreTracks) {
        if (
          !topTracks.some(
            (t) => t.id === mt.id || t.title.toLowerCase() === mt.title.toLowerCase()
          )
        ) {
          topTracks.push({
            ...mt,
            artist: mt.artist || artist,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[YTResolver] getArtistDetails failed:', err);
  }

  return {
    artist,
    avatarUrl,
    bio,
    browseId,
    topTracks,
    albums,
  };
}

export default {
  resolve,
  search,
  getArtistDetails,
  parseDurationToSec,
  formatDuration,
  resetClients,
  invalidateStreamCache,
  getGoogleVideoHeaders,
};
