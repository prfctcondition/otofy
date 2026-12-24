import { Innertube, ClientType } from 'youtubei.js';
import scResolver from './scResolver.js';
import { cleanArtistAndTitle } from './trackParser.js';
import { electronFetch } from './networkService.js';
import { LRUCache } from './lruCache.js';
import { resolverLogger } from './resolverLogger.js';

export interface ResolveResult {
  url: string;
  format: string;
  duration: number;
  resolvedVideoId?: string;
  isAlternative?: boolean;
  clientUsed?: string;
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
  resolvedVideoId?: string;
  clientUsed?: string;
  expiresAt: number;
}

const STREAM_CACHE_MAX_TTL_MS = 45 * 60 * 1000; // 45 minutes max
const FETCH_TIMEOUT_MS = 8000;
const VERIFY_TIMEOUT_MS = 4000;
const EXTRACT_STEP_TIMEOUT_MS = 7500;
const EXTRACT_BUDGET_MS = 16000;
const RESOLVE_BUDGET_MS = 18000;
const MAX_ALT_EXTRACTIONS = 2;
const HEDGE_WAVE1_DELAY_MS = 700;
const HEDGE_WAVE2_DELAY_MS = 1800;
const CLIENT_COOLDOWN_MS = 3 * 60 * 1000;
const SESSION_RESET_COOLDOWN_MS = 15 * 1000;

const streamCache = new LRUCache<StreamCacheEntry>({
  maxEntries: 200,
  defaultTtlMs: STREAM_CACHE_MAX_TTL_MS,
});

// Coalesce identical in-flight primary resolves (e.g. prefetch + immediate click)
const inFlightPrimaryResolves = new Map<string, Promise<ResolveResult>>();

function createAbortError(message = 'Stream resolve aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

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
  // Never poison the primary videoId cache with an alternative upload
  if (stream.isAlternative) return;
  if (stream.resolvedVideoId && stream.resolvedVideoId !== videoId) return;
  const ttl = getUrlExpireTtl(stream.url);
  if (ttl > 0) {
    streamCache.set(
      videoId,
      {
        ...stream,
        url: stream.url.trim(),
        resolvedVideoId: stream.resolvedVideoId || videoId,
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

/**
 * Clears all cached CDN stream URLs (e.g. when VPN exit IP changes and googlevideo returns 403/410)
 * WITHOUT tearing down warm Innertube client sessions.
 */
export function invalidateAllStreams(): void {
  streamCache.clear();
  lastWorkingClientLabel = null;
  lastWorkingClientAtMs = 0;
  resolverLogger.log('WARN', 'CACHE', 'FLUSH_ALL', 'Cleared all cached YouTube stream URLs');
}

/**
 * Called when Chromium <audio> receives HTTP 403/410 from googlevideo.com.
 * Clears cached URLs, rotates the failing Innertube client session (fresh visitorData),
 * and records a client failure so repeated 403s demote the broken client immediately.
 */
export function reportPlayback403(url: string): void {
  invalidateAllStreams();
  let clientParam = '';
  try {
    clientParam = (new URL(url).searchParams.get('c') || '').toUpperCase();
  } catch {
    const m = url.match(/[?&]c=([^&#]+)/i);
    clientParam = m ? decodeURIComponent(m[1]).toUpperCase() : '';
  }

  let label: string | null = null;
  if (clientParam === 'VISIONOS') {
    label = 'VisionOS';
    visionClientPromise = null;
    visionClientReady = false;
  } else if (clientParam === 'ANDROID_VR') {
    label = 'Android VR';
    vrClientPromise = null;
  } else if (clientParam === 'IOS' || clientParam === 'IOS_MUSIC') {
    label = 'iOS';
    iosClientPromise = null;
  }

  if (label) {
    recordClientFailure(label);
    resolverLogger.log(
      'WARN',
      'YT',
      'SESSION_ROTATE',
      `Playback HTTP 403 on c=${clientParam} — rotated ${label} session and recorded failure`
    );
  }
}

let visionClientPromise: Promise<Innertube> | null = null;
let visionClientReady = false;
let vrClientPromise: Promise<Innertube> | null = null;
let iosClientPromise: Promise<Innertube> | null = null;
let consecutiveExtractFailures = 0;
let lastSessionResetAtMs = 0;

// Per-client health tracking: 2 consecutive failures -> demote for 3 minutes
const clientHealth = new Map<string, { consecutiveFailures: number; cooldownUntilMs: number }>();

function recordClientSuccess(label: string): void {
  clientHealth.delete(label);
  lastWorkingClientLabel = label;
  lastWorkingClientAtMs = Date.now();
}

function recordClientFailure(label: string): void {
  const now = Date.now();
  const prev = clientHealth.get(label) || { consecutiveFailures: 0, cooldownUntilMs: 0 };
  const nextFailures = prev.consecutiveFailures + 1;
  clientHealth.set(label, {
    consecutiveFailures: nextFailures,
    cooldownUntilMs: nextFailures >= 2 ? now + CLIENT_COOLDOWN_MS : prev.cooldownUntilMs,
  });
}

function isClientCoolingDown(label: string): boolean {
  const info = clientHealth.get(label);
  return Boolean(info && info.cooldownUntilMs > Date.now());
}

export function resetClientPromisesOnly(): void {
  visionClientPromise = null;
  visionClientReady = false;
  vrClientPromise = null;
  iosClientPromise = null;
}

export function resetClients(): void {
  resetClientPromisesOnly();
  consecutiveExtractFailures = 0;
  clientHealth.clear();
  invalidateAllStreams();
}

export async function getVisionClient(): Promise<Innertube> {
  if (!visionClientPromise) {
    visionClientReady = false;
    visionClientPromise = withTimeout(
      Innertube.create({
        client_type: ClientType.VISIONOS,
        fetch: timedElectronFetch,
      }),
      FETCH_TIMEOUT_MS,
      'VisionOS client init timed out'
    )
      .then((client) => {
        visionClientReady = true;
        return client;
      })
      .catch((err) => {
        visionClientPromise = null;
        visionClientReady = false;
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

// Background pre-warm of all 3 verified anonymous Innertube sessions
resolverLogger.setHealthSnapshotProvider(() => {
  const now = Date.now();
  const cooling: Record<string, { failures: number; remainingSec: number }> = {};
  for (const [k, v] of clientHealth.entries()) {
    if (v.cooldownUntilMs > now) {
      cooling[k] = { failures: v.consecutiveFailures, remainingSec: Math.round((v.cooldownUntilMs - now) / 1000) };
    }
  }
  return {
    stickyClient: lastWorkingClientLabel,
    visionClientReady,
    consecutiveExtractFailures,
    coolingDownClients: cooling,
  };
});

getVisionClient().catch((e) => {
  console.warn('[YTResolver] Initial VisionOS client pre-warm:', e?.message || e);
});
getVrClient().catch((e) => {
  console.warn('[YTResolver] Initial Android VR client pre-warm:', e?.message || e);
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

async function verifyStreamUrlOnce(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<'ok' | 'http_fail' | 'net_err'> {
  if (!isValidStreamUrl(url)) return 'http_fail';
  if (externalSignal?.aborted) return 'http_fail';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const gvHeaders = getGoogleVideoHeaders(url);
    const reqHeaders: Record<string, string> = {
      // Use open-ended Range: bytes=0- (matching HTMLAudioElement) so YouTube's 1MB PO-Token
      // gate (which returns 206 for bytes=0-1 but 403 for bytes=0-) is caught BEFORE playback.
      // Response body is cancelled immediately after headers arrive, so no payload is downloaded.
      Range: 'bytes=0-',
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
    if (res.status !== 200 && res.status !== 206) {
      return 'http_fail';
    }
    // Reject HTML/JSON/text block pages or captive portal responses
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (
      ct &&
      !ct.startsWith('audio/') &&
      !ct.startsWith('video/') &&
      !ct.includes('octet-stream')
    ) {
      return 'http_fail';
    }
    return 'ok';
  } catch {
    return externalSignal?.aborted ? 'http_fail' : 'net_err';
  } finally {
    clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function verifyStreamUrl(
  url: string,
  timeoutMs = VERIFY_TIMEOUT_MS,
  externalSignal?: AbortSignal
): Promise<boolean> {
  const startedAt = Date.now();
  const first = await verifyStreamUrlOnce(url, timeoutMs, externalSignal);
  if (first === 'ok') return true;
  // On transient socket/TLS reset (VPN micro-drop), do 1 fast 150ms micro-retry if budget remains
  if (first === 'net_err' && !externalSignal?.aborted) {
    const remaining = timeoutMs - (Date.now() - startedAt) - 150;
    if (remaining >= 700) {
      await new Promise((r) => setTimeout(r, 150));
      if (!externalSignal?.aborted) {
        const second = await verifyStreamUrlOnce(url, remaining, externalSignal);
        return second === 'ok';
      }
    }
  }
  return false;
}

async function pickFirstReachableFormat(
  candidates: CandidateAudioFormat[],
  stepDeadline: number,
  signal?: AbortSignal
): Promise<CandidateAudioFormat | null> {
  if (candidates.length === 0 || signal?.aborted) return null;

  // 1. Test top-priority format (itag 251 Opus) first (~40ms)
  const primary = candidates[0];
  const rem0 = stepDeadline - Date.now();
  if (rem0 <= 300) return null;
  if (await verifyStreamUrl(primary.url, Math.min(VERIFY_TIMEOUT_MS, rem0), signal)) {
    return primary;
  }

  // 2. If primary failed (e.g. 403 on Opus), verify remaining formats (itag 140 M4A / 250) in parallel!
  const rest = candidates.slice(1);
  if (rest.length === 0 || signal?.aborted) return null;
  const remRest = stepDeadline - Date.now();
  if (remRest <= 300) return null;

  const verifyBudget = Math.min(VERIFY_TIMEOUT_MS, remRest);
  return await new Promise<CandidateAudioFormat | null>((resolvePick) => {
    let settled = false;
    let remaining = rest.length;
    const parallelCtrl = new AbortController();
    const onParentAbort = () => {
      parallelCtrl.abort();
      if (!settled) {
        settled = true;
        resolvePick(null);
      }
    };
    if (signal) {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const finish = (fmt: CandidateAudioFormat | null) => {
      if (settled) return;
      settled = true;
      parallelCtrl.abort();
      if (signal) signal.removeEventListener('abort', onParentAbort);
      resolvePick(fmt);
    };

    for (const fmt of rest) {
      void verifyStreamUrl(fmt.url, verifyBudget, parallelCtrl.signal).then((ok) => {
        remaining--;
        if (ok && !settled && !signal?.aborted) {
          finish(fmt);
        } else if (remaining === 0) {
          finish(null);
        }
      });
    }
  });
}

export interface ExtractionResponse {
  stream: ResolveResult | null;
  isBotChallenge: boolean;
  isPlayabilityUnavailable: boolean;
}

function normalizeMatchText(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\([^)]*(?:official|audio|video|lyric|lyrics|visualizer|hd|hq|4k|explicit|clean|topic|music video|mv)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*(?:official|audio|video|lyric|lyrics|visualizer|hd|hq|4k|explicit|clean|topic|music video|mv)[^\]]*\]/gi, ' ')
    .replace(/\b(?:feat\.?|ft\.?|featuring|prod\.?|official audio|official video|official music video|lyric video)\b.*$/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeNormalized(normalized: string): string[] {
  if (!normalized) return [];
  const raw = normalized.split(' ').filter(Boolean);
  const filtered = raw.filter((t) => t.length >= 2);
  return filtered.length > 0 ? filtered : raw;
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

  // 4. Strict duration check: |cand - orig| <= 10s (if original duration is known and > 10s)
  if (originalDurationSec && originalDurationSec > 10 && candidate.durationSec > 0) {
    const diff = Math.abs(candidate.durationSec - originalDurationSec);
    if (diff > 10) {
      return false;
    }
  }

  // 5. Mandatory Title Match: NEVER allow a different song to pass!
  if (originalTitle && originalTitle.trim().length > 0) {
    const normOrigTitle = normalizeMatchText(originalTitle);
    const normCandTitle = normalizeMatchText(candidate.title || '');
    if (!normOrigTitle || !normCandTitle) {
      return false;
    }

    const exactOrContained =
      normCandTitle === normOrigTitle ||
      (normOrigTitle.length >= 4 &&
        (normCandTitle.includes(normOrigTitle) || normOrigTitle.includes(normCandTitle)) &&
        Math.min(normCandTitle.length, normOrigTitle.length) /
          Math.max(normCandTitle.length, normOrigTitle.length) >=
          0.55);

    if (!exactOrContained) {
      const origTokens = tokenizeNormalized(normOrigTitle);
      const candTokens = tokenizeNormalized(normCandTitle);
      if (origTokens.length === 0 || candTokens.length === 0) {
        return false;
      }
      const candSet = new Set(candTokens);
      const origSet = new Set(origTokens);
      const matchedOrig = origTokens.filter((t) => candSet.has(t)).length;
      const matchedCand = candTokens.filter((t) => origSet.has(t)).length;
      const origCoverage = matchedOrig / origTokens.length;
      const candCoverage = matchedCand / candTokens.length;
      if (origCoverage < 0.75 || candCoverage < 0.55) {
        return false;
      }
    }
  }

  // 6. Mandatory Artist Match (Topic/VEVO alone is NOT sufficient if artist does not match!)
  if (originalArtist && originalArtist.trim().length > 0) {
    const normOrigArtist = normalizeMatchText(
      origArtistLower.replace(/\s*-\s*topic$/i, '').replace(/\bvevo\b/gi, '')
    );
    const normCandArtist = normalizeMatchText(
      candArtistLower.replace(/\s*-\s*topic$/i, '').replace(/\bvevo\b/gi, '')
    );
    const normCandTitle = normalizeMatchText(candidate.title || '');

    if (normOrigArtist) {
      const directArtistMatch =
        Boolean(normCandArtist) &&
        (normCandArtist.includes(normOrigArtist) ||
          normOrigArtist.includes(normCandArtist) ||
          normCandTitle.includes(normOrigArtist));

      if (!directArtistMatch) {
        const origArtistTokens = tokenizeNormalized(normOrigArtist);
        const candArtistTokens = new Set([
          ...tokenizeNormalized(normCandArtist),
          ...tokenizeNormalized(normCandTitle),
        ]);
        const matched = origArtistTokens.filter((t) => candArtistTokens.has(t)).length;
        if (origArtistTokens.length === 0 || matched / origArtistTokens.length < 0.6) {
          return false;
        }
      }
    }
  }

  return true;
}

interface CandidateAudioFormat {
  url: string;
  itag: number;
  bitrate: number;
  mimeType: string;
  approxDurationMs: number;
}

function rankAudioFormatCandidates(candidates: CandidateAudioFormat[]): CandidateAudioFormat[] {
  // On Linux, open-source Electron builds decode Opus/WebM (251/250/249) natively without proprietary AAC (140/139)
  const priorityItags =
    process.platform === 'linux'
      ? [251, 250, 249, 140, 139]
      : [251, 140, 250, 249, 139];
  const seenUrls = new Set<string>();
  const unique: CandidateAudioFormat[] = [];
  for (const c of candidates) {
    const trimmed = c.url.trim();
    if (!trimmed || seenUrls.has(trimmed)) continue;
    seenUrls.add(trimmed);
    unique.push({ ...c, url: trimmed });
  }
  unique.sort((a, b) => {
    const pa = priorityItags.indexOf(a.itag);
    const pb = priorityItags.indexOf(b.itag);
    if (pa !== -1 && pb !== -1) return pa - pb;
    if (pa !== -1) return -1;
    if (pb !== -1) return 1;
    return b.bitrate - a.bitrate;
  });
  return unique.slice(0, 3);
}

function collectInnertubeAudioCandidates(info: any): CandidateAudioFormat[] {
  const candidates: CandidateAudioFormat[] = [];
  const adaptive: any[] = info?.streaming_data?.adaptive_formats || [];
  for (const f of adaptive) {
    const mime = String(f?.mime_type || '');
    if (mime.startsWith('audio/') && isValidStreamUrl(f?.url)) {
      candidates.push({
        url: f.url,
        itag: Number(f.itag) || 0,
        bitrate: Number(f.bitrate) || 0,
        mimeType: mime,
        approxDurationMs: Number(f.approx_duration_ms) || 0,
      });
    }
  }
  if (candidates.length === 0) {
    try {
      const chosen = info.chooseFormat({ type: 'audio', quality: 'best' });
      if (chosen && isValidStreamUrl(chosen.url)) {
        candidates.push({
          url: chosen.url,
          itag: Number(chosen.itag) || 0,
          bitrate: Number(chosen.bitrate) || 0,
          mimeType: String(chosen.mime_type || ''),
          approxDurationMs: Number(chosen.approx_duration_ms) || 0,
        });
      }
    } catch {}
  }
  return rankAudioFormatCandidates(candidates);
}

async function tryInnertubeClient(
  label: string,
  getClient: () => Promise<Innertube>,
  vId: string,
  budgetMs: number,
  checkStatus: (status?: string, reason?: string) => void,
  retryParseError = false,
  signal?: AbortSignal
): Promise<ResolveResult | null> {
  if (signal?.aborted) return null;
  const stepDeadline = Date.now() + budgetMs;
  try {
    const remainingForInfo = () => Math.max(500, stepDeadline - Date.now());
    const yt = await withTimeout(getClient(), remainingForInfo(), `${label} client timed out`);
    if (signal?.aborted) return null;

    let info: any;
    try {
      info = await withTimeout(yt.getBasicInfo(vId), remainingForInfo(), `${label} getBasicInfo timed out`);
    } catch (parseErr: any) {
      if (signal?.aborted) return null;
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
    if (signal?.aborted) return null;

    // Verify YouTube returned the exact requested videoId
    const returnedId = info?.basic_info?.id || info?.video_details?.videoId;
    if (returnedId && returnedId !== vId) {
      console.warn(`[YTResolver] ${label} videoId mismatch: expected ${vId}, got ${returnedId}`);
      resolverLogger.log('WARN', 'YT', 'ID_MISMATCH', `client=${label} expected=${vId} got=${returnedId}`, {
        track: `YT:${vId}`,
      });
      return null;
    }

    const playStatus = info.playability_status?.status;
    const playReason = info.playability_status?.reason;
    checkStatus(playStatus, playReason);
    if (!playStatus || playStatus === 'OK') {
      const candidates = collectInnertubeAudioCandidates(info);
      if (candidates.length === 0) {
        resolverLogger.log('WARN', 'YT', 'NO_FORMATS', `client=${label} returned 0 direct audio formats`, {
          track: `YT:${vId}`,
        });
      }
      const reachable = await pickFirstReachableFormat(candidates, stepDeadline, signal);
      if (reachable && !signal?.aborted) {
        const durSec =
          Math.round(reachable.approxDurationMs / 1000) ||
          Math.round(info.basic_info?.duration || 0);
        return {
          url: reachable.url,
          format: reachable.mimeType.includes('opus') ? 'opus' : 'm4a',
          duration: durSec,
          resolvedVideoId: vId,
          isAlternative: false,
          clientUsed: label,
        };
      }
      if (!signal?.aborted && candidates.length > 0) {
        resolverLogger.log(
          'WARN',
          'YT',
          'VERIFY_FAIL',
          `client=${label} all ${candidates.length} candidate formats (itags=${candidates.map((c) => c.itag).join(',')}) failed Range 0-/Content-Type check`,
          { track: `YT:${vId}` }
        );
        // If VisionOS returned direct formats that all got 403 on Range: bytes=0-, its visitorData
        // session landed in YouTube's PO-Token 403 bucket. Rotate immediately and retry once.
        if (label === 'VisionOS' && retryParseError) {
          visionClientPromise = null;
          visionClientReady = false;
          const remainingBudget = stepDeadline - Date.now();
          if (remainingBudget > 1600) {
            resolverLogger.log(
              'WARN',
              'YT',
              'SESSION_ROTATE',
              `VisionOS session failed Range 0- check — rotating fresh session and retrying`,
              { track: `YT:${vId}` }
            );
            return await tryInnertubeClient(
              label,
              getClient,
              vId,
              remainingBudget,
              checkStatus,
              false,
              signal
            );
          }
        }
      }
    } else {
      resolverLogger.log(
        'WARN',
        'YT',
        'PLAYABILITY',
        `client=${label} status=${playStatus}${playReason ? ` reason="${playReason}"` : ''}`,
        { track: `YT:${vId}` }
      );
      if (label === 'VisionOS') {
        console.warn(`[YTResolver] Video ${vId} playability status: ${playStatus} (${playReason || ''})`);
      }
    }
  } catch (err: any) {
    if (!signal?.aborted) {
      console.warn(`[YTResolver] ${label} failed for ${vId}:`, err?.message || err);
      resolverLogger.log('WARN', 'YT', 'CLIENT_ERR', `client=${label} err="${err?.message || err}"`, {
        track: `YT:${vId}`,
      });
    }
  }
  return null;
}

/**
 * Stateless Direct IOS InnerTube player call — 0ms cold-start overhead,
 * cookie-free, passes contentCheckOk/racyCheckOk for mature tracks.
 */
async function tryDirectIosClient(
  vId: string,
  budgetMs: number,
  checkStatus: (status?: string, reason?: string) => void,
  signal?: AbortSignal
): Promise<ResolveResult | null> {
  if (signal?.aborted || budgetMs <= 500) return null;
  const stepDeadline = Date.now() + budgetMs;
  try {
    const endpoint = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
    const body = {
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '20.03.02',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.2.1.22C161',
          hl: 'en',
          gl: 'US',
        },
      },
      videoId: vId,
      contentCheckOk: true,
      racyCheckOk: true,
    };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'com.google.ios.youtube/20.03.02 (iPhone16,2; U; CPU iOS 18_2 like Mac OS X;)',
    };

    const response = await timedElectronFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (signal?.aborted || !response.ok) return null;

    const data: any = await withTimeout(
      response.json(),
      Math.max(500, stepDeadline - Date.now()),
      'Direct IOS json parse timed out'
    );
    if (signal?.aborted) return null;

    const returnedId = data?.videoDetails?.videoId;
    if (returnedId && returnedId !== vId) {
      console.warn(`[YTResolver] Direct IOS videoId mismatch: expected ${vId}, got ${returnedId}`);
      return null;
    }

    const playStatus = data?.playabilityStatus?.status;
    const playReason = data?.playabilityStatus?.reason;
    checkStatus(playStatus, playReason);
    if (!playStatus || playStatus === 'OK') {
      const adaptiveFormats: any[] = data?.streamingData?.adaptiveFormats || [];
      const candidates = rankAudioFormatCandidates(
        adaptiveFormats
          .filter((f) => f.mimeType && f.mimeType.startsWith('audio/') && isValidStreamUrl(f.url))
          .map((f) => ({
            url: f.url,
            itag: Number(f.itag) || 0,
            bitrate: Number(f.bitrate) || 0,
            mimeType: String(f.mimeType || ''),
            approxDurationMs: Number(f.approxDurationMs) || 0,
          }))
      );
      if (candidates.length === 0) {
        resolverLogger.log('WARN', 'YT', 'NO_FORMATS', 'client=Direct IOS returned 0 direct audio formats', {
          track: `YT:${vId}`,
        });
      }
      const reachable = await pickFirstReachableFormat(candidates, stepDeadline, signal);
      if (reachable && !signal?.aborted) {
        const durSec =
          Math.round(reachable.approxDurationMs / 1000) ||
          Math.round(Number(data?.videoDetails?.lengthSeconds) || 0);
        return {
          url: reachable.url,
          format: reachable.mimeType.includes('opus') ? 'opus' : 'm4a',
          duration: durSec,
          resolvedVideoId: vId,
          isAlternative: false,
          clientUsed: 'Direct IOS',
        };
      }
      if (!signal?.aborted && candidates.length > 0) {
        resolverLogger.log(
          'WARN',
          'YT',
          'VERIFY_FAIL',
          `client=Direct IOS all ${candidates.length} formats (itags=${candidates.map((c) => c.itag).join(',')}) failed Range/Content-Type check`,
          { track: `YT:${vId}` }
        );
      }
    } else {
      resolverLogger.log(
        'WARN',
        'YT',
        'PLAYABILITY',
        `client=Direct IOS status=${playStatus}${playReason ? ` reason="${playReason}"` : ''}`,
        { track: `YT:${vId}` }
      );
    }
  } catch (err: any) {
    if (!signal?.aborted) {
      console.warn(`[YTResolver] Direct IOS failed for ${vId}:`, err?.message || err);
      resolverLogger.log('WARN', 'YT', 'CLIENT_ERR', `client=Direct IOS err="${err?.message || err}"`, {
        track: `YT:${vId}`,
      });
    }
  }
  return null;
}

export async function extractFromVideoId(
  vId: string,
  deadlineMs?: number,
  externalSignal?: AbortSignal
): Promise<ExtractionResponse> {
  const effectiveDeadline = deadlineMs ?? Date.now() + EXTRACT_BUDGET_MS;
  let isBotChallenge = false;
  let isPlayabilityUnavailable = false;

  if (externalSignal?.aborted) {
    return { stream: null, isBotChallenge: false, isPlayabilityUnavailable: false };
  }

  const checkStatus = (status?: string, reason?: string) => {
    const isBot = Boolean(
      reason && /bot|sign in to confirm you'?re not a bot|unusual traffic|automated queries/i.test(reason)
    );
    if (isBot) {
      isBotChallenge = true;
      return;
    }
    if (
      status === 'UNPLAYABLE' ||
      status === 'ERROR' ||
      status === 'CONTENT_CHECK_REQUIRED' ||
      status === 'AGE_CHECK_REQUIRED' ||
      (status === 'LOGIN_REQUIRED' && !isBot)
    ) {
      isPlayabilityUnavailable = true;
    }
  };

  type ExtractRunner = {
    label: string;
    run: (budgetMs: number, signal: AbortSignal) => Promise<ResolveResult | null>;
  };

  // 4 empirically verified cookie-free direct-URL clients
  // If VisionOS is still warming up on cold app boot, start with 0ms-init Direct IOS immediately!
  const visionStep: ExtractRunner = {
    label: 'VisionOS',
    run: (budgetMs, sig) =>
      tryInnertubeClient('VisionOS', getVisionClient, vId, budgetMs, checkStatus, true, sig),
  };
  const directIosStep: ExtractRunner = {
    label: 'Direct IOS',
    run: (budgetMs, sig) => tryDirectIosClient(vId, budgetMs, checkStatus, sig),
  };
  const vrStep: ExtractRunner = {
    label: 'Android VR',
    run: (budgetMs, sig) =>
      tryInnertubeClient('Android VR', getVrClient, vId, budgetMs, checkStatus, false, sig),
  };
  const iosSessionStep: ExtractRunner = {
    label: 'iOS',
    run: (budgetMs, sig) =>
      tryInnertubeClient('iOS', getIosClient, vId, budgetMs, checkStatus, false, sig),
  };

  const baseSteps: ExtractRunner[] = visionClientReady
    ? [visionStep, directIosStep, vrStep, iosSessionStep]
    : [directIosStep, visionStep, vrStep, iosSessionStep];

  // Promote sticky last-working client (unless cooling down)
  if (
    lastWorkingClientLabel &&
    Date.now() - lastWorkingClientAtMs < STICKY_CLIENT_TTL_MS &&
    !isClientCoolingDown(lastWorkingClientLabel) &&
    (lastWorkingClientLabel !== 'VisionOS' || visionClientReady)
  ) {
    const idx = baseSteps.findIndex((s) => s.label === lastWorkingClientLabel);
    if (idx > 0) {
      const [promoted] = baseSteps.splice(idx, 1);
      baseSteps.unshift(promoted);
    }
  }

  // Demote any clients currently in health cooldown to the back
  const healthySteps = baseSteps.filter((s) => !isClientCoolingDown(s.label));
  const cooledSteps = baseSteps.filter((s) => isClientCoolingDown(s.label));
  const steps = [...healthySteps, ...cooledSteps];

  // Hedged parallel execution:
  // Wave 0 (t=0ms): primary/sticky client immediately
  // Wave 1 (+700ms or immediate on Wave 0 fail): next 2 clients in parallel
  // Wave 2 (+1800ms or immediate on Waves 0+1 fail): 4th backup client
  const raceController = new AbortController();
  const onExternalAbort = () => raceController.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  return await new Promise<ExtractionResponse>((resolveRace) => {
    let settled = false;
    const launched = new Set<number>();
    let pendingCount = 0;
    let wave1Timer: ReturnType<typeof setTimeout> | null = null;
    let wave2Timer: ReturnType<typeof setTimeout> | null = null;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (wave1Timer) {
        clearTimeout(wave1Timer);
        wave1Timer = null;
      }
      if (wave2Timer) {
        clearTimeout(wave2Timer);
        wave2Timer = null;
      }
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    };

    const finish = (resp: ExtractionResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      raceController.abort();
      resolveRace(resp);
    };

    const maybeFinishExhausted = () => {
      if (settled) return;
      if (pendingCount === 0 && launched.size >= steps.length) {
        finish({ stream: null, isBotChallenge, isPlayabilityUnavailable });
      }
    };

    const launchIndices = (indices: number[]) => {
      if (settled || raceController.signal.aborted) return;
      const remaining = effectiveDeadline - Date.now();
      if (remaining <= 400) {
        maybeFinishExhausted();
        return;
      }
      const stepBudget = Math.min(EXTRACT_STEP_TIMEOUT_MS, remaining);
      for (const idx of indices) {
        if (idx < 0 || idx >= steps.length || launched.has(idx)) continue;
        launched.add(idx);
        pendingCount++;
        const step = steps[idx];
        void step
          .run(stepBudget, raceController.signal)
          .then((stream) => {
            pendingCount--;
            if (settled) return;
            if (stream && isValidStreamUrl(stream.url)) {
              recordClientSuccess(step.label);
              finish({ stream, isBotChallenge: false, isPlayabilityUnavailable: false });
              return;
            }
            if (!raceController.signal.aborted) {
              recordClientFailure(step.label);
            }
            // If Wave 0 failed early, kick Wave 1 immediately without waiting 700ms
            if (idx === 0 && !launched.has(1)) {
              if (wave1Timer) {
                clearTimeout(wave1Timer);
                wave1Timer = null;
              }
              launchIndices([1, 2]);
            } else if (pendingCount === 0 && launched.size < steps.length) {
              // If Waves 0+1 all failed early, kick Wave 2 immediately
              if (wave2Timer) {
                clearTimeout(wave2Timer);
                wave2Timer = null;
              }
              launchIndices([3]);
            } else {
              maybeFinishExhausted();
            }
          })
          .catch(() => {
            pendingCount--;
            if (!settled && !raceController.signal.aborted) {
              recordClientFailure(step.label);
            }
            maybeFinishExhausted();
          });
      }
    };

    if (externalSignal) {
      externalSignal.addEventListener(
        'abort',
        () => finish({ stream: null, isBotChallenge: false, isPlayabilityUnavailable: false }),
        { once: true }
      );
    }

    const totalRemaining = Math.max(500, effectiveDeadline - Date.now());
    deadlineTimer = setTimeout(() => {
      finish({ stream: null, isBotChallenge, isPlayabilityUnavailable });
    }, totalRemaining);

    launchIndices([0]);
    wave1Timer = setTimeout(() => {
      wave1Timer = null;
      launchIndices([1, 2]);
    }, HEDGE_WAVE1_DELAY_MS);
    wave2Timer = setTimeout(() => {
      wave2Timer = null;
      launchIndices([3]);
    }, HEDGE_WAVE2_DELAY_MS);
  });
}

async function extractWithClientRecovery(
  vId: string,
  _forceRefresh = false,
  deadlineMs?: number,
  signal?: AbortSignal
): Promise<ExtractionResponse> {
  if (signal?.aborted) {
    return { stream: null, isBotChallenge: false, isPlayabilityUnavailable: false };
  }
  // IMPORTANT: Do NOT reset warm Innertube clients on forceRefresh!
  // forceRefresh only bypasses streamCache; keep warm sessions alive for ~150ms resolves.
  const res = await extractFromVideoId(vId, deadlineMs, signal);
  if (res.stream || signal?.aborted) {
    if (res.stream) consecutiveExtractFailures = 0;
    return res;
  }
  consecutiveExtractFailures++;
  const now = Date.now();
  const hasBudgetForRetry = !deadlineMs || deadlineMs - now > 3500;
  const canResetSessions = now - lastSessionResetAtMs >= SESSION_RESET_COOLDOWN_MS;
  if (consecutiveExtractFailures >= 2 && hasBudgetForRetry && canResetSessions) {
    console.warn('[YTResolver] Multiple consecutive failures detected, refreshing YouTube client sessions...');
    lastSessionResetAtMs = now;
    resetClientPromisesOnly();
    clientHealth.clear();
    consecutiveExtractFailures = 0;
    return await extractFromVideoId(vId, deadlineMs, signal);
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
  forceRefresh = false,
  signal?: AbortSignal
): Promise<ResolveResult> {
  const reqId = resolverLogger.nextRequestId();
  const startedAt = Date.now();
  const trackLabel = `YT:${videoId}${title ? ` "${title}"` : ''}${artist ? ` — ${artist}` : ''}`;

  if (signal?.aborted) {
    resolverLogger.log('INFO', 'YT', 'ABORTED', 'Pre-aborted before start (0ms)', { reqId, track: trackLabel });
    throw createAbortError();
  }

  resolverLogger.log(
    'INFO',
    'YT',
    'START',
    `forceRefresh=${forceRefresh} exclude=${excludeIds?.length || 0} durHint=${originalDurationSec || 0}s`,
    { reqId, track: trackLabel }
  );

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
      if (remaining > 1000 && !signal?.aborted) {
        const hits = await withTimeout(
          search(q, signal),
          Math.min(FETCH_TIMEOUT_MS, remaining),
          'VideoId lookup search timed out'
        );
        if (hits.length > 0 && hits[0].sourceId) {
          actualVideoId = hits[0].sourceId;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw createAbortError();
      console.warn('[YTResolver] VideoId lookup failed:', err);
    }
  }

  if (signal?.aborted) {
    throw createAbortError();
  }

  const now = Date.now();
  const excludedSet = new Set<string>(excludeIds || []);
  const wasExplicitlyExcluded = Boolean(actualVideoId && excludedSet.has(actualVideoId));

  // 0. Check in-memory LRU stream cache (skip if forceRefresh requested)
  if (actualVideoId && forceRefresh) {
    invalidateStreamCache(actualVideoId);
  } else if (actualVideoId && !wasExplicitlyExcluded) {
    const cached = streamCache.get(actualVideoId);
    if (cached && cached.expiresAt > now && isValidStreamUrl(cached.url)) {
      resolverLogger.log(
        'OK',
        'CACHE',
        'CACHE_HIT',
        `elapsed=${Date.now() - startedAt}ms client=${cached.clientUsed || '?'} fmt=${cached.format} ${resolverLogger.sanitizeStreamUrlForLog(cached.url)}`,
        { reqId, track: trackLabel }
      );
      return {
        url: cached.url,
        format: cached.format,
        duration: cached.duration,
        resolvedVideoId: cached.resolvedVideoId || actualVideoId,
        isAlternative: false,
        clientUsed: cached.clientUsed,
      };
    }
    if (cached) {
      invalidateStreamCache(actualVideoId);
    }
  }

  // Coalesce identical non-forceRefresh primary resolves (e.g. prefetch + immediate user click)
  if (actualVideoId && !forceRefresh && !wasExplicitlyExcluded && !signal) {
    const existing = inFlightPrimaryResolves.get(actualVideoId);
    if (existing) {
      return existing;
    }
  }

  const runResolve = async (): Promise<ResolveResult> => {
    let hadBotChallenge = false;
    let primaryPlayabilityUnavailable = false;

    // 1. Try primary video ID
    if (actualVideoId && !excludedSet.has(actualVideoId) && resolveDeadline - Date.now() > 1000) {
      const primaryRes = await extractWithClientRecovery(
        actualVideoId,
        forceRefresh,
        resolveDeadline,
        signal
      );
      if (signal?.aborted) {
        resolverLogger.log('INFO', 'YT', 'ABORTED', `Superseded after ${Date.now() - startedAt}ms`, {
          reqId,
          track: trackLabel,
        });
        throw createAbortError();
      }
      if (primaryRes.stream && isValidStreamUrl(primaryRes.stream.url)) {
        cacheResolvedStream(actualVideoId, primaryRes.stream);
        resolverLogger.log(
          'OK',
          'YT',
          'RESOLVED',
          `elapsed=${Date.now() - startedAt}ms client=${primaryRes.stream.clientUsed || '?'} fmt=${primaryRes.stream.format} ${resolverLogger.sanitizeStreamUrlForLog(primaryRes.stream.url)}`,
          { reqId, track: trackLabel }
        );
        return primaryRes.stream;
      }
      if (primaryRes.isBotChallenge) {
        hadBotChallenge = true;
      }
      if (primaryRes.isPlayabilityUnavailable) {
        primaryPlayabilityUnavailable = true;
      }
      excludedSet.add(actualVideoId);
    }

    // 2. ONLY search YouTube for alternative official uploads if the video itself was explicitly
    //    reported unavailable/geo-blocked/deleted (or caller explicitly excluded it) — NEVER on
    //    a transient VPN timeout, so we never substitute a different song by mistake!
    const shouldTryAlternative =
      !signal?.aborted && (primaryPlayabilityUnavailable || wasExplicitlyExcluded);
    const remainingBeforeAlt = resolveDeadline - Date.now();
    if (shouldTryAlternative && remainingBeforeAlt > 2000 && title) {
      const query = `${title || ''} ${artist || ''}`.trim() || videoId;
      console.warn(
        `[YTResolver] Primary video "${actualVideoId}" unavailable/restricted (playabilityUnavailable=${primaryPlayabilityUnavailable}, botChallenge=${hadBotChallenge}). Searching strictly verified alternative for "${query}"...`
      );

      try {
        const hits = await withTimeout(
          search(query, signal),
          Math.min(FETCH_TIMEOUT_MS, remainingBeforeAlt),
          'Alternative YouTube search timed out'
        );
        let altAttempts = 0;
        for (const cand of hits) {
          if (signal?.aborted) throw createAbortError();
          if (altAttempts >= MAX_ALT_EXTRACTIONS) break;
          if (resolveDeadline - Date.now() <= 1000) break;
          if (!cand.sourceId || excludedSet.has(cand.sourceId)) continue;
          excludedSet.add(cand.sourceId);

          // Strict title + artist + duration + anti-cover/remix filter!
          if (!isStrictAlternativeMatch(cand, title, artist, originalDurationSec)) {
            console.log(
              `[YTResolver] Rejecting alternative "${cand.title}" by "${cand.artist}" (failed strict title/artist/duration filter)`
            );
            continue;
          }

          altAttempts++;
          const altRes = await extractWithClientRecovery(
            cand.sourceId,
            false,
            resolveDeadline,
            signal
          );
          if (signal?.aborted) throw createAbortError();
          if (altRes.stream && isValidStreamUrl(altRes.stream.url)) {
            console.log(
              `[YTResolver] Found strictly verified alternative YouTube stream: ${cand.sourceId} ("${cand.title}" by ${cand.artist})`
            );
            return {
              ...altRes.stream,
              resolvedVideoId: cand.sourceId,
              isAlternative: true,
            };
          }
          if (altRes.isBotChallenge) {
            hadBotChallenge = true;
          }
        }
      } catch (searchErr: any) {
        if (signal?.aborted || searchErr?.name === 'AbortError') {
          throw createAbortError();
        }
        console.warn('[YTResolver] YouTube alternative search failed:', searchErr);
      }
    }

    if (signal?.aborted) {
      resolverLogger.log('INFO', 'YT', 'ABORTED', `Aborted after ${Date.now() - startedAt}ms`, {
        reqId,
        track: trackLabel,
      });
      throw createAbortError();
    }

    if (hadBotChallenge) {
      resolverLogger.log(
        'ERROR',
        'YT',
        'FAILED',
        `elapsed=${Date.now() - startedAt}ms code=YOUTUBE_BOT_CHALLENGE (all clients failed)`,
        { reqId, track: trackLabel }
      );
      const botErr = new Error("YOUTUBE_BOT_CHALLENGE: Sign in to confirm you're not a bot");
      (botErr as any).code = 'YOUTUBE_BOT_CHALLENGE';
      throw botErr;
    }

    resolverLogger.log(
      'ERROR',
      'YT',
      'FAILED',
      `elapsed=${Date.now() - startedAt}ms code=${primaryPlayabilityUnavailable ? 'YOUTUBE_PLAYABILITY_UNAVAILABLE' : 'EXTRACTION_FAILED'} (all clients failed)`,
      { reqId, track: trackLabel }
    );
    const err = new Error(`Could not resolve playable audio stream for video: ${videoId}`);
    if (primaryPlayabilityUnavailable) {
      (err as any).code = 'YOUTUBE_PLAYABILITY_UNAVAILABLE';
    }
    throw err;
  };

  if (actualVideoId && !forceRefresh && !wasExplicitlyExcluded && !signal) {
    const p = runResolve().finally(() => {
      if (inFlightPrimaryResolves.get(actualVideoId) === p) {
        inFlightPrimaryResolves.delete(actualVideoId);
      }
    });
    inFlightPrimaryResolves.set(actualVideoId, p);
    return p;
  }

  return runResolve();
}

export async function search(query: string, signal?: AbortSignal): Promise<YTSearchResult[]> {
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

  const response = await timedElectronFetch(endpoint, {
    method: 'POST',
    signal,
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

    const sRes = await timedElectronFetch(endpoint, {
      method: 'POST',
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
      const bRes = await timedElectronFetch('https://music.youtube.com/youtubei/v1/browse', {
        method: 'POST',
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
  invalidateAllStreams,
  reportPlayback403,
  getGoogleVideoHeaders,
};
