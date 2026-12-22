import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { app } from 'electron';
import { detectMusicUrl } from './urlDetector.js';
import searchService, { SearchResult } from './searchService.js';
import scResolver from './scResolver.js';
import innertubeService from './innertubeService.js';
import { cleanArtistAndTitle } from './trackParser.js';

export type ObsOverlayTheme = '1bit' | 'adaptive' | 'chrome' | 'editorial' | 'vinyl';

export interface SongRequestConfig {
  enabled: boolean;
  acceptingRequests: boolean;
  apiToken: string;
  maxDurationSec: number;
  maxQueueSize: number;
  maxPerUser: number;
  allowDuplicates: boolean;
  interruptWithCrossfade: boolean;
  crossfadeDurationSec: number;
  allowedSources: ('YT' | 'SC')[];
  blacklistedKeywords: string[];
  obsTheme: ObsOverlayTheme;
  obsPromoEnabled: boolean;
}

export interface SongRequestTrackPayload {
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
  iconName: 'radio';
  gradientFrom: string;
  gradientTo: string;
  artworkUrl?: string;
  thumbnail?: string;
  sourceId: string;
  externalUrl?: string;
  isSongRequest: true;
  requestedBy: string;
  srRewardId?: string;
  srRedemptionId?: string;
}

export interface SongRequestQueueSnapshot {
  nowPlaying: {
    id: string;
    sourceId?: string;
    title: string;
    artist: string;
    durationSec: number;
    isPlaying: boolean;
    isSongRequest: boolean;
    requestedBy?: string;
    artworkUrl?: string;
    srRewardId?: string;
    srRedemptionId?: string;
  } | null;
  pendingRequests: Array<{
    id: string;
    sourceId?: string;
    title: string;
    artist: string;
    durationSec: number;
    requestedBy: string;
    position: number;
    artworkUrl?: string;
    srRewardId?: string;
    srRedemptionId?: string;
  }>;
  upcomingTracks?: Array<{
    id: string;
    sourceId?: string;
    title: string;
    artist: string;
    durationSec: number;
    artworkUrl?: string;
    isSongRequest: boolean;
    requestedBy?: string;
    srRewardId?: string;
    srRedemptionId?: string;
    position: number;
  }>;
  totalUpcoming?: number;
  acceptingRequests?: boolean;
}

export type SongRequestControlAction =
  | 'skip'
  | 'pause'
  | 'resume'
  | 'clear'
  | 'remove'
  | 'play-now';

export interface SongRequestControlPayload {
  action: SongRequestControlAction;
  trackId?: string;
  crossfadeDurationSec?: number;
}

export interface SongRequestEnqueueEvent {
  track: SongRequestTrackPayload;
  requestedBy: string;
  interruptWithCrossfade: boolean;
  crossfadeDurationSec: number;
}

export interface SongRequestHandleResponse {
  ok: boolean;
  reason?: string;
  message: string;
  track?: {
    id: string;
    title: string;
    artist: string;
    duration: string;
    durationSec: number;
    source: 'YT' | 'SC';
    sourceId: string;
    artworkUrl?: string;
    requestedBy: string;
  };
  position?: number;
  immediate?: boolean;
}

export interface SongRequestCallbacks {
  onEnqueue?: (payload: SongRequestEnqueueEvent) => boolean | void;
  onControl?: (payload: SongRequestControlPayload) => boolean | void;
  onQueueChanged?: (
    snapshot: SongRequestQueueSnapshot & { enabled: boolean; acceptingRequests: boolean }
  ) => void;
}

interface OptimisticPendingEntry {
  item: SongRequestQueueSnapshot['pendingRequests'][number];
  enqueuedAt: number;
}

const DEFAULT_CONFIG: Omit<SongRequestConfig, 'apiToken'> = {
  enabled: false,
  acceptingRequests: true,
  maxDurationSec: 420,
  maxQueueSize: 20,
  maxPerUser: 2,
  allowDuplicates: false,
  interruptWithCrossfade: true,
  crossfadeDurationSec: 3,
  allowedSources: ['YT', 'SC'],
  blacklistedKeywords: [],
  obsTheme: '1bit',
  obsPromoEnabled: true,
};

const OPTIMISTIC_TTL_MS = 10_000;
const SPOTIFY_FETCH_TIMEOUT_MS = 5000;
const SC_REDIRECT_TIMEOUT_MS = 3000;
const STREAMERBOT_REFUND_URL = 'http://127.0.0.1:7474/DoAction';
const STREAMERBOT_REFUND_TIMEOUT_MS = 2500;
const SPOTIFY_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function generateToken(): string {
  return crypto.randomBytes(12).toString('hex');
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function normalizeTrackKey(title: string, artist: string): string {
  const clean = (s: string) =>
    (s || '')
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return `${clean(artist)}::${clean(title)}`;
}

function sanitizeRequester(raw?: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 48);
  return cleaned || 'Viewer';
}

function parseSpotifyTrackFromOembed(
  oembedTitle?: string,
  authorName?: string
): { title: string; artist: string; artists: string[]; durationSec: number } | null {
  const rawTitle = String(oembedTitle || '').trim();
  const rawAuthor = String(authorName || '').trim();

  const songByMatch = rawTitle.match(/^(.+?)\s*-\s*song(?:\s+and\s+lyrics)?\s+by\s+(.+)$/i);
  if (songByMatch) {
    const title = songByMatch[1].trim();
    const artist = songByMatch[2].trim();
    return { title, artist, artists: artist ? [artist] : [], durationSec: 0 };
  }

  const strippedTitle = rawTitle.replace(/\s*-\s*song and lyrics by.*$/i, '').trim();
  if (rawAuthor && strippedTitle) {
    return {
      title: strippedTitle,
      artist: rawAuthor,
      artists: [rawAuthor],
      durationSec: 0,
    };
  }
  if (strippedTitle) {
    return { title: strippedTitle, artist: '', artists: [], durationSec: 0 };
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  return (input || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#x2F;/gi, '/')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function extractHtmlMetaContent(html: string, property: string): string {
  const escapedProp = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const propFirst = new RegExp(
    `<meta[^>]+property=["']${escapedProp}["'][^>]+content=["']([^"']*)["']`,
    'i'
  );
  const contentFirst = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${escapedProp}["']`,
    'i'
  );
  const match = html.match(propFirst) || html.match(contentFirst);
  return match && match[1] ? decodeHtmlEntities(match[1]).trim() : '';
}

function tokenizeForMatch(text: string): string[] {
  const raw = (text || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/['’`]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const filtered = raw.filter((tok) => tok.length >= 2 || /^\d+$/.test(tok) || raw.length <= 2);
  return Array.from(new Set(filtered.length > 0 ? filtered : raw));
}

interface SpotifyTrackMetadata {
  title: string;
  artist: string;
  artists: string[];
  durationSec: number;
}

async function resolveSpotifyTrackMetadata(
  trackId: string,
  rawUrl: string
): Promise<SpotifyTrackMetadata | null> {
  // 1. Primary: Spotify embed __NEXT_DATA__ JSON contains full title, artists[], and duration (ms)
  try {
    const embedRes = await fetch(`https://open.spotify.com/embed/track/${encodeURIComponent(trackId)}`, {
      headers: { 'User-Agent': SPOTIFY_BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(SPOTIFY_FETCH_TIMEOUT_MS),
    });
    if (embedRes.ok) {
      const html = await embedRes.text();
      const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      if (nextDataMatch && nextDataMatch[1]) {
        const parsed = JSON.parse(nextDataMatch[1]);
        const entity = parsed?.props?.pageProps?.state?.data?.entity;
        if (entity) {
          const title = String(entity.name || entity.title || '').trim();
          const artists: string[] = Array.isArray(entity.artists)
            ? entity.artists.map((a: any) => String(a?.name || '').trim()).filter(Boolean)
            : [];
          const artist = artists.length > 0
            ? artists.join(' ')
            : String(entity.subtitle || '').trim();
          const durationMs = Number(entity.duration || 0);
          const durationSec = Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs / 1000) : 0;
          if (title && artist) {
            return { title, artist, artists: artists.length > 0 ? artists : [artist], durationSec };
          }
        }
      }
    }
  } catch {}

  // 2. Fallback: Spotify track HTML <meta property="og:title"> + <meta property="og:description">
  try {
    const trackRes = await fetch(`https://open.spotify.com/track/${encodeURIComponent(trackId)}`, {
      headers: { 'User-Agent': 'curl/8.0.0' },
      signal: AbortSignal.timeout(SPOTIFY_FETCH_TIMEOUT_MS),
    });
    if (trackRes.ok) {
      const html = await trackRes.text();
      const ogTitle = extractHtmlMetaContent(html, 'og:title');
      const ogDesc = extractHtmlMetaContent(html, 'og:description');
      // og:description format: "Artist1, Artist2 · Album · Song · Year" or "Artist · Song · Year"
      const firstSegment = ogDesc.split(/\s*[·\u00b7]\s*/)[0]?.trim() || '';
      const artists = firstSegment
        ? firstSegment.split(/\s*,\s*/).map((a) => a.trim()).filter(Boolean)
        : [];
      const artist = artists.join(' ') || firstSegment;
      if (ogTitle && artist) {
        return { title: ogTitle, artist, artists, durationSec: 0 };
      }
    }
  } catch {}

  // 3. Last fallback: Spotify oEmbed
  try {
    const oembedRes = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(rawUrl)}`,
      { signal: AbortSignal.timeout(SPOTIFY_FETCH_TIMEOUT_MS) }
    );
    if (oembedRes.ok) {
      const oembedData: any = await oembedRes.json();
      const parsed = parseSpotifyTrackFromOembed(oembedData?.title, oembedData?.author_name);
      if (parsed && (parsed.title || parsed.artist)) {
        return parsed;
      }
    }
  } catch {}

  return null;
}

function pickBestSpotifyCandidate(
  candidates: SearchResult[],
  meta: SpotifyTrackMetadata
): SearchResult | undefined {
  if (candidates.length === 0) return undefined;
  const titleTokens = tokenizeForMatch(meta.title);
  const artistTokens = tokenizeForMatch(meta.artist);

  let best = candidates[0];
  let bestScore = -Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const candTitleSet = new Set(tokenizeForMatch(`${cand.title || ''} ${cand.rawTitle || ''}`));
    const candCombinedSet = new Set(
      tokenizeForMatch(
        `${cand.artist || ''} ${(cand.artists || []).join(' ')} ${cand.title || ''} ${cand.rawTitle || ''}`
      )
    );

    const titleMatches = titleTokens.filter((t) => candTitleSet.has(t)).length;
    const artistMatches = artistTokens.filter((t) => candCombinedSet.has(t)).length;
    const titleRatio = titleTokens.length > 0 ? titleMatches / titleTokens.length : 0;
    const artistRatio = artistTokens.length > 0 ? artistMatches / artistTokens.length : 0;

    const hasCandDur = typeof cand.durationSec === 'number' && cand.durationSec > 0;
    const durDiff =
      meta.durationSec > 0 && hasCandDur ? Math.abs(cand.durationSec - meta.durationSec) : 999;
    const withinDuration = meta.durationSec > 0 && hasCandDur && durDiff <= 10;

    let score = 0;
    if (withinDuration) score += 1000 - durDiff * 5;
    score += Math.round(titleRatio * 400);
    score += Math.round(artistRatio * 400);
    if (titleTokens.length > 0 && titleMatches === 0) score -= 500;
    if (artistTokens.length > 0 && artistMatches === 0) score -= 400;
    score -= i * 0.1;

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

class SongRequestService {
  private config: SongRequestConfig;
  private configPath: string | null = null;
  private callbacks: SongRequestCallbacks = {};
  private queueSnapshot: SongRequestQueueSnapshot = {
    nowPlaying: null,
    pendingRequests: [],
    upcomingTracks: [],
    totalUpcoming: 0,
  };
  private optimisticNowPlaying: {
    id: string;
    sourceId?: string;
    title: string;
    artist: string;
    durationSec: number;
    requestedBy: string;
    artworkUrl?: string;
    srRewardId?: string;
    srRedemptionId?: string;
    enqueuedAt: number;
  } | null = null;
  private optimisticPending: OptimisticPendingEntry[] = [];
  private inFlightUsers: Map<string, number> = new Map();

  constructor() {
    this.config = this.loadConfig();
  }

  private getConfigFilePath(): string {
    if (this.configPath) return this.configPath;
    let userDataDir = '';
    try {
      if (app && typeof app.getPath === 'function') {
        userDataDir = app.getPath('userData');
      }
    } catch {}
    if (!userDataDir) {
      userDataDir = os.tmpdir();
    }
    this.configPath = path.join(userDataDir, 'song-request-config.json');
    return this.configPath;
  }

  private normalizeConfig(raw: Partial<SongRequestConfig> | null | undefined): SongRequestConfig {
    const allowedSourcesRaw = Array.isArray(raw?.allowedSources)
      ? raw.allowedSources.filter((s): s is 'YT' | 'SC' => s === 'YT' || s === 'SC')
      : DEFAULT_CONFIG.allowedSources;
    const allowedSources: ('YT' | 'SC')[] =
      allowedSourcesRaw.length > 0 ? Array.from(new Set(allowedSourcesRaw)) : ['YT', 'SC'];

    const blacklistedKeywords = Array.isArray(raw?.blacklistedKeywords)
      ? raw.blacklistedKeywords
          .map((k) => String(k || '').trim())
          .filter(Boolean)
      : [...DEFAULT_CONFIG.blacklistedKeywords];

    const maxDurationRaw = Number(raw?.maxDurationSec);
    const maxQueueRaw = Number(raw?.maxQueueSize);
    const maxPerUserRaw = Number(raw?.maxPerUser);
    const crossfadeRaw = Number(raw?.crossfadeDurationSec);

    return {
      enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled,
      acceptingRequests:
        typeof raw?.acceptingRequests === 'boolean'
          ? raw.acceptingRequests
          : DEFAULT_CONFIG.acceptingRequests,
      apiToken:
        typeof raw?.apiToken === 'string' && raw.apiToken.trim().length >= 8
          ? raw.apiToken.trim()
          : generateToken(),
      maxDurationSec:
        Number.isFinite(maxDurationRaw) && maxDurationRaw >= 0
          ? Math.min(3600, Math.round(maxDurationRaw))
          : DEFAULT_CONFIG.maxDurationSec,
      maxQueueSize:
        Number.isFinite(maxQueueRaw) && maxQueueRaw >= 1
          ? Math.min(100, Math.round(maxQueueRaw))
          : DEFAULT_CONFIG.maxQueueSize,
      maxPerUser:
        Number.isFinite(maxPerUserRaw) && maxPerUserRaw >= 1
          ? Math.min(20, Math.round(maxPerUserRaw))
          : DEFAULT_CONFIG.maxPerUser,
      allowDuplicates:
        typeof raw?.allowDuplicates === 'boolean' ? raw.allowDuplicates : DEFAULT_CONFIG.allowDuplicates,
      interruptWithCrossfade:
        typeof raw?.interruptWithCrossfade === 'boolean'
          ? raw.interruptWithCrossfade
          : DEFAULT_CONFIG.interruptWithCrossfade,
      crossfadeDurationSec:
        Number.isFinite(crossfadeRaw) && crossfadeRaw >= 1
          ? Math.min(12, Math.round(crossfadeRaw))
          : DEFAULT_CONFIG.crossfadeDurationSec,
      allowedSources,
      blacklistedKeywords,
      obsTheme:
        raw?.obsTheme === 'adaptive'
          ? 'adaptive'
          : raw?.obsTheme === 'chrome'
          ? 'chrome'
          : raw?.obsTheme === 'editorial'
          ? 'editorial'
          : raw?.obsTheme === 'vinyl'
          ? 'vinyl'
          : '1bit',
      obsPromoEnabled: true,
    };
  }

  private loadConfig(): SongRequestConfig {
    const filePath = this.getConfigFilePath();
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const normalized = this.normalizeConfig(parsed);
        if (!parsed?.apiToken) {
          this.saveConfig(normalized);
        }
        return normalized;
      }
    } catch (err) {
      console.warn('[SongRequestService] Failed to read config, using defaults:', err);
    }
    const fresh = this.normalizeConfig(undefined);
    this.saveConfig(fresh);
    return fresh;
  }

  private saveConfig(cfg: SongRequestConfig): void {
    try {
      const filePath = this.getConfigFilePath();
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(filePath, JSON.stringify(cfg, null, 2), 'utf8');
    } catch (err) {
      console.warn('[SongRequestService] Failed to persist config:', err);
    }
  }

  public getConfig(): SongRequestConfig {
    return {
      ...this.config,
      allowedSources: [...this.config.allowedSources],
      blacklistedKeywords: [...this.config.blacklistedKeywords],
    };
  }

  public isEnabled(): boolean {
    return this.config.enabled;
  }

  public updateConfig(partial: Partial<SongRequestConfig>): SongRequestConfig {
    const prevEnabled = this.config.enabled;
    const prevAccepting = this.config.acceptingRequests;
    this.config = this.normalizeConfig({
      ...this.config,
      ...partial,
      // Prevent accidental clearing of token via empty partial
      apiToken: partial.apiToken || this.config.apiToken,
    });
    this.saveConfig(this.config);
    if (
      prevEnabled !== this.config.enabled ||
      prevAccepting !== this.config.acceptingRequests
    ) {
      this.emitQueueChanged();
    }
    return this.getConfig();
  }

  public isAcceptingRequests(): boolean {
    return this.config.acceptingRequests;
  }

  public toggleAcceptingRequests(accepting?: boolean): {
    ok: boolean;
    acceptingRequests: boolean;
  } {
    const next =
      typeof accepting === 'boolean' ? accepting : !this.config.acceptingRequests;
    this.updateConfig({ acceptingRequests: next });
    return {
      ok: true,
      acceptingRequests: this.config.acceptingRequests,
    };
  }

  public regenerateToken(): string {
    const nextToken = generateToken();
    this.config = { ...this.config, apiToken: nextToken };
    this.saveConfig(this.config);
    return nextToken;
  }

  public verifyToken(candidate?: string | null): boolean {
    const expected = this.config.apiToken;
    const provided = typeof candidate === 'string' ? candidate.trim() : '';
    if (!expected || !provided) return false;
    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }

  public setCallbacks(callbacks: SongRequestCallbacks): void {
    this.callbacks = callbacks;
  }

  private pruneOptimistic(): void {
    const now = Date.now();
    if (this.optimisticNowPlaying) {
      const syncedNowId = this.queueSnapshot.nowPlaying?.id;
      const syncedInPending = this.queueSnapshot.pendingRequests.some(
        (p) => p.id === this.optimisticNowPlaying?.id
      );
      if (
        syncedNowId === this.optimisticNowPlaying.id ||
        syncedInPending ||
        now - this.optimisticNowPlaying.enqueuedAt >= OPTIMISTIC_TTL_MS
      ) {
        this.optimisticNowPlaying = null;
      }
    }

    const knownIds = new Set<string>();
    if (this.queueSnapshot.nowPlaying?.id) {
      knownIds.add(this.queueSnapshot.nowPlaying.id);
    }
    for (const p of this.queueSnapshot.pendingRequests) {
      knownIds.add(p.id);
    }
    this.optimisticPending = this.optimisticPending.filter(
      (entry) => !knownIds.has(entry.item.id) && now - entry.enqueuedAt < OPTIMISTIC_TTL_MS
    );
  }

  private emitQueueChanged(): void {
    if (!this.callbacks.onQueueChanged) return;
    try {
      const snap = this.getQueueSnapshot();
      this.callbacks.onQueueChanged({
        ...snap,
        enabled: this.config.enabled,
        acceptingRequests: this.config.acceptingRequests,
      });
    } catch {}
  }

  public updateQueueSnapshot(snapshot: SongRequestQueueSnapshot): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    const upcomingTracks = Array.isArray(snapshot.upcomingTracks) ? snapshot.upcomingTracks : [];
    const totalUpcoming =
      typeof snapshot.totalUpcoming === 'number' && Number.isFinite(snapshot.totalUpcoming)
        ? Math.max(upcomingTracks.length, Math.round(snapshot.totalUpcoming))
        : upcomingTracks.length;
    this.queueSnapshot = {
      nowPlaying: snapshot.nowPlaying || null,
      pendingRequests: Array.isArray(snapshot.pendingRequests) ? snapshot.pendingRequests : [],
      upcomingTracks,
      totalUpcoming,
    };
    this.pruneOptimistic();
    this.emitQueueChanged();
  }

  public getQueueSnapshot(): SongRequestQueueSnapshot {
    this.pruneOptimistic();
    const basePending = this.queueSnapshot.pendingRequests.map((item, idx) => ({
      ...item,
      position: idx + 1,
    }));
    const optimisticExtras = this.optimisticPending.map((entry, idx) => ({
      ...entry.item,
      position: basePending.length + idx + 1,
    }));

    const baseUpcoming = Array.isArray(this.queueSnapshot.upcomingTracks)
      ? this.queueSnapshot.upcomingTracks
      : [];
    const baseUpcomingIds = new Set(baseUpcoming.map((item) => item.id));
    const optimisticUpcomingExtras = this.optimisticPending
      .filter((entry) => !baseUpcomingIds.has(entry.item.id))
      .map((entry) => ({
        id: entry.item.id,
        sourceId: entry.item.sourceId,
        title: entry.item.title,
        artist: entry.item.artist,
        durationSec: entry.item.durationSec,
        artworkUrl: entry.item.artworkUrl,
        isSongRequest: true,
        requestedBy: entry.item.requestedBy,
        srRewardId: entry.item.srRewardId,
        srRedemptionId: entry.item.srRedemptionId,
        position: 0,
      }));

    let combinedUpcoming: NonNullable<SongRequestQueueSnapshot['upcomingTracks']>;
    if (optimisticUpcomingExtras.length > 0) {
      const firstNonSrIdx = baseUpcoming.findIndex((item) => !item.isSongRequest);
      if (firstNonSrIdx >= 0) {
        combinedUpcoming = [
          ...baseUpcoming.slice(0, firstNonSrIdx),
          ...optimisticUpcomingExtras,
          ...baseUpcoming.slice(firstNonSrIdx),
        ];
      } else {
        combinedUpcoming = [...baseUpcoming, ...optimisticUpcomingExtras];
      }
    } else {
      combinedUpcoming = [...baseUpcoming];
    }

    const upcomingTracks = combinedUpcoming.slice(0, 60).map((item, idx) => ({
      ...item,
      isSongRequest: Boolean(item.isSongRequest),
      position: idx + 1,
    }));
    const baseTotal =
      typeof this.queueSnapshot.totalUpcoming === 'number'
        ? this.queueSnapshot.totalUpcoming
        : baseUpcoming.length;
    const totalUpcoming = baseTotal + optimisticUpcomingExtras.length;

    const effectiveNowPlaying = this.optimisticNowPlaying
      ? {
          id: this.optimisticNowPlaying.id,
          sourceId: this.optimisticNowPlaying.sourceId,
          title: this.optimisticNowPlaying.title,
          artist: this.optimisticNowPlaying.artist,
          durationSec: this.optimisticNowPlaying.durationSec,
          isPlaying: true,
          isSongRequest: true,
          requestedBy: this.optimisticNowPlaying.requestedBy,
          artworkUrl: this.optimisticNowPlaying.artworkUrl,
          srRewardId: this.optimisticNowPlaying.srRewardId,
          srRedemptionId: this.optimisticNowPlaying.srRedemptionId,
        }
      : this.queueSnapshot.nowPlaying
      ? { ...this.queueSnapshot.nowPlaying }
      : null;
    return {
      nowPlaying: effectiveNowPlaying,
      pendingRequests: [...basePending, ...optimisticExtras],
      upcomingTracks,
      totalUpcoming,
      acceptingRequests: this.config.acceptingRequests,
    };
  }

  private containsBlacklistedKeyword(text: string): string | null {
    if (!text || this.config.blacklistedKeywords.length === 0) return null;
    const lower = text.toLowerCase();
    for (const rawKw of this.config.blacklistedKeywords) {
      const kw = rawKw.trim().toLowerCase();
      if (kw && lower.includes(kw)) {
        return rawKw.trim();
      }
    }
    return null;
  }

  private checkDuplicate(track: SearchResult, snapshot: SongRequestQueueSnapshot): boolean {
    if (this.config.allowDuplicates) return false;
    const candidateSourceId = (track.sourceId || track.id || '').trim();
    const candidateKey = normalizeTrackKey(track.title, track.artist);

    const checkItem = (item?: { id: string; sourceId?: string; title: string; artist: string } | null): boolean => {
      if (!item) return false;
      if (candidateSourceId && item.sourceId && item.sourceId === candidateSourceId) {
        return true;
      }
      if (candidateSourceId && item.id === candidateSourceId) {
        return true;
      }
      if (candidateKey && normalizeTrackKey(item.title, item.artist) === candidateKey) {
        return true;
      }
      return false;
    };

    if (checkItem(snapshot.nowPlaying)) return true;
    return snapshot.pendingRequests.some((item) => checkItem(item));
  }

  private getEffectiveSourceFilter(): 'ALL' | 'YT' | 'SC' {
    const hasYt = this.config.allowedSources.includes('YT');
    const hasSc = this.config.allowedSources.includes('SC');
    if (hasYt && hasSc) return 'ALL';
    if (hasYt) return 'YT';
    if (hasSc) return 'SC';
    return 'ALL';
  }

  private async resolveQueryToSearchResult(
    query: string
  ): Promise<{ track?: SearchResult; reason?: string; message?: string }> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { reason: 'empty_query', message: 'Song query cannot be empty.' };
    }

    if (this.containsBlacklistedKeyword(trimmed)) {
      return { reason: 'blacklisted', message: 'This song request matches a blocked keyword.' };
    }

    const detected = detectMusicUrl(trimmed);
    const isHttpUrl = /^https?:\/\//i.test(trimmed);
    if (isHttpUrl && !detected) {
      return {
        reason: 'unsupported_url',
        message: 'Unsupported URL. Please provide a song name or YouTube, SoundCloud, or Spotify track link.',
      };
    }

    if (detected) {
      if (
        detected.type === 'yt_playlist' ||
        detected.type === 'yt_channel' ||
        detected.type === 'yt_handle'
      ) {
        return {
          reason: 'unsupported_url',
          message: 'Only single tracks are allowed, not playlists or channels.',
        };
      }

      if (detected.type === 'yt_track') {
        if (!this.config.allowedSources.includes('YT')) {
          return {
            reason: 'source_not_allowed',
            message: 'YouTube song requests are disabled in Otofy.',
          };
        }
        const targetVideoId = detected.videoId;
        const searchRes = await searchService.searchAll(trimmed, 'YT', 'raw');
        // Strict videoId check: NEVER accept an unrelated fuzzy search result for a direct YouTube URL!
        let best = searchRes.results.find(
          (r) => r.source === 'YT' && (r.sourceId === targetVideoId || r.id === targetVideoId)
        );
        if (!best) {
          // Direct oEmbed fallback for the exact videoId
          try {
            const oembedRes = await fetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${targetVideoId}`)}&format=json`,
              { signal: AbortSignal.timeout(4000) }
            );
            if (oembedRes.ok) {
              const oembed: any = await oembedRes.json();
              const rawArtist = String(oembed?.author_name || '').replace(/\s*-\s*Topic$/i, '').trim();
              const { title, artist } = cleanArtistAndTitle(String(oembed?.title || 'Untitled'), rawArtist);
              best = {
                id: targetVideoId,
                title,
                artist: artist || rawArtist || 'YouTube',
                album: `${artist || rawArtist || 'YouTube'} Single`,
                duration: '0:00',
                durationSec: 0,
                source: 'YT',
                sourceLabel: 'YouTube Music',
                artworkUrl: oembed?.thumbnail_url || `https://i.ytimg.com/vi/${targetVideoId}/hqdefault.jpg`,
                sourceId: targetVideoId,
                externalUrl: `https://music.youtube.com/watch?v=${targetVideoId}`,
              };
            }
          } catch {}
        }
        if (!best) {
          return { reason: 'not_found', message: 'Could not find or load that YouTube track.' };
        }
        return { track: best };
      }

      if (detected.type === 'sc_url') {
        if (!this.config.allowedSources.includes('SC')) {
          return {
            reason: 'source_not_allowed',
            message: 'SoundCloud song requests are disabled in Otofy.',
          };
        }

        let targetScUrl = detected.scUrl;
        if (/^https?:\/\/on\.soundcloud\.com\//i.test(targetScUrl)) {
          try {
            const redirectRes = await fetch(targetScUrl, {
              redirect: 'follow',
              signal: AbortSignal.timeout(SC_REDIRECT_TIMEOUT_MS),
            });
            if (redirectRes.url && redirectRes.url.includes('soundcloud.com')) {
              targetScUrl = redirectRes.url;
            }
          } catch {}
        }

        const resolved = await scResolver.resolveUrl(targetScUrl);
        if (!resolved) {
          return { reason: 'not_found', message: 'Could not resolve that SoundCloud link.' };
        }

        if (
          resolved.kind === 'playlist' ||
          Array.isArray(resolved.tracks) ||
          resolved.kind === 'user' ||
          (resolved.username && !resolved.title)
        ) {
          return {
            reason: 'unsupported_url',
            message: 'Only single tracks are allowed, not SoundCloud playlists or artist profiles.',
          };
        }

        if (resolved.policy === 'SNIP' || resolved.snipped === true) {
          return {
            reason: 'not_found',
            message: 'SoundCloud Go+ preview-only tracks cannot be requested.',
          };
        }

        const durSec = Math.round((resolved.duration || 0) / 1000);
        const rawArt = resolved.artwork_url || resolved.user?.avatar_url || '';
        const rawArtist =
          resolved.publisher_metadata?.artist ||
          resolved.publisher_metadata?.album_artist ||
          resolved.user?.username ||
          '';
        const { title, artist } = cleanArtistAndTitle(resolved.title || 'Untitled', rawArtist);

        const track: SearchResult = {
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
          artistBrowseId: resolved.user?.id ? String(resolved.user.id) : undefined,
          artistUrl: resolved.user?.permalink_url,
          externalUrl: resolved.permalink_url || targetScUrl,
          playbackCount: typeof resolved.playback_count === 'number' ? resolved.playback_count : undefined,
        };
        return { track };
      }

      if (detected.type === 'spotify_entity') {
        if (detected.entityType !== 'track') {
          return {
            reason: 'unsupported_url',
            message: 'Only single Spotify tracks are allowed, not playlists, albums, or artists.',
          };
        }

        const spMeta = await resolveSpotifyTrackMetadata(detected.id, detected.rawUrl);
        if (!spMeta || (!spMeta.title && !spMeta.artist)) {
          return { reason: 'not_found', message: 'Could not read track metadata from that Spotify link.' };
        }

        const spotifySearchQuery =
          spMeta.artist && spMeta.title
            ? `${spMeta.artist} - ${spMeta.title}`
            : spMeta.title || spMeta.artist;

        const sourceFilter = this.getEffectiveSourceFilter();
        const searchRes = await searchService.searchAll(spotifySearchQuery, sourceFilter, 'clean');
        let allowedResults = searchRes.results.filter((r) => this.config.allowedSources.includes(r.source));

        // If full multi-artist query yields nothing, retry with primary artist + title
        if (allowedResults.length === 0 && spMeta.artists.length > 1 && spMeta.title) {
          const fallbackQuery = `${spMeta.artists[0]} - ${spMeta.title}`;
          const fallbackRes = await searchService.searchAll(fallbackQuery, sourceFilter, 'clean');
          allowedResults = fallbackRes.results.filter((r) => this.config.allowedSources.includes(r.source));
        }

        const matched = pickBestSpotifyCandidate(allowedResults, spMeta);
        if (!matched) {
          return { reason: 'not_found', message: `No playable match found for "${spotifySearchQuery}".` };
        }
        return { track: matched };
      }
    }

    const sourceFilter = this.getEffectiveSourceFilter();
    const searchRes = await searchService.searchAll(trimmed, sourceFilter, 'clean');
    const best = searchRes.results.find((r) => this.config.allowedSources.includes(r.source));
    if (!best) {
      return { reason: 'not_found', message: `No tracks found for "${trimmed}".` };
    }
    return { track: best };
  }

  public async handleRequest(body: {
    query?: string;
    requestedBy?: string;
    source?: string;
    rewardId?: string;
    redemptionId?: string;
  }): Promise<SongRequestHandleResponse> {
    if (!this.config.enabled) {
      return {
        ok: false,
        reason: 'disabled',
        message: 'Song Requests are disabled in Otofy Settings.',
      };
    }

    if (!this.config.acceptingRequests) {
      return {
        ok: false,
        reason: 'paused',
        message: 'Song requests are temporarily paused by the streamer.',
      };
    }

    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    const requestedBy = sanitizeRequester(body?.requestedBy);
    const srRewardId =
      typeof body?.rewardId === 'string' && body.rewardId.trim()
        ? body.rewardId.trim().slice(0, 128)
        : undefined;
    const srRedemptionId =
      typeof body?.redemptionId === 'string' && body.redemptionId.trim()
        ? body.redemptionId.trim().slice(0, 128)
        : undefined;
    const userKey = requestedBy.toLowerCase();

    if (!query) {
      return { ok: false, reason: 'empty_query', message: 'Please include a song name or track URL.' };
    }

    // Fast pre-check for queue size and per-user limits before network resolution
    const preSnapshot = this.getQueueSnapshot();
    const inFlightTotal = Array.from(this.inFlightUsers.values()).reduce((sum, n) => sum + n, 0);
    const inFlightForUser = this.inFlightUsers.get(userKey) || 0;

    if (preSnapshot.pendingRequests.length + inFlightTotal >= this.config.maxQueueSize) {
      return {
        ok: false,
        reason: 'queue_full',
        message: `Song request queue is full (max ${this.config.maxQueueSize}).`,
      };
    }

    const existingUserCount = preSnapshot.pendingRequests.filter(
      (item) => item.requestedBy.toLowerCase() === userKey
    ).length;
    if (existingUserCount + inFlightForUser >= this.config.maxPerUser) {
      return {
        ok: false,
        reason: 'user_limit',
        message: `You already have ${this.config.maxPerUser} pending request(s) in queue.`,
      };
    }

    this.inFlightUsers.set(userKey, inFlightForUser + 1);
    try {
      const resolved = await this.resolveQueryToSearchResult(query);
      if (!resolved.track) {
        return {
          ok: false,
          reason: resolved.reason || 'not_found',
          message: resolved.message || 'Could not find a matching track.',
        };
      }

      const candidate = resolved.track;

      // Enrich missing YouTube duration or generic/Topic artist ("Release", "Unknown Artist") via getBasicInfo
      const needsArtistEnrich =
        !candidate.artist ||
        /^(release|unknown artist|unknown|various artists|topic)$/i.test(candidate.artist.trim());
      if (candidate.source === 'YT' && (!candidate.durationSec || candidate.durationSec <= 0 || needsArtistEnrich)) {
        try {
          const yt = await innertubeService.getInnertube();
          const info: any = await Promise.race([
            yt.getBasicInfo(candidate.sourceId || candidate.id),
            new Promise<null>((r) => setTimeout(() => r(null), 3500)),
          ]);
          if (info?.basic_info?.is_live && this.config.maxDurationSec > 0) {
            return {
              ok: false,
              reason: 'too_long',
              message: 'Livestreams exceed the maximum allowed track duration.',
            };
          }
          const exactDur = Number(info?.basic_info?.duration || 0);
          if (Number.isFinite(exactDur) && exactDur > 0 && (!candidate.durationSec || candidate.durationSec <= 0)) {
            candidate.durationSec = Math.round(exactDur);
            candidate.duration = formatDuration(candidate.durationSec);
          }

          if (needsArtistEnrich && info?.basic_info) {
            const desc = String(info.basic_info.short_description || '');
            // Parse YouTube auto-generated Art Track description:
            // "Provided to YouTube by ...\n\nTrack Title · Artist 1 · Artist 2"
            const lines = desc.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
            const artTrackLine = lines.find((l: string) => l.includes(' · ') && !/^provided to youtube/i.test(l));
            if (artTrackLine) {
              const parts = artTrackLine.split(' · ').map((p: string) => p.trim()).filter(Boolean);
              if (parts.length >= 2) {
                const parsedTitle = parts[0];
                const parsedArtists = parts.slice(1).join(', ');
                if (parsedArtists) {
                  candidate.artist = parsedArtists;
                }
                if (parsedTitle && (!candidate.title || candidate.title === 'Untitled')) {
                  candidate.title = parsedTitle;
                }
              }
            } else if (info.basic_info.author) {
              const cleaned = cleanArtistAndTitle(
                info.basic_info.title || candidate.title,
                info.basic_info.author
              );
              if (cleaned.artist && !/^(release|unknown artist|topic)$/i.test(cleaned.artist)) {
                candidate.artist = cleaned.artist;
                if (cleaned.title) candidate.title = cleaned.title;
              }
            }
          }
        } catch {}
      }

      // Post-resolution keyword blacklist check on resolved title + artist
      if (this.containsBlacklistedKeyword(`${candidate.title} ${candidate.artist}`)) {
        return {
          ok: false,
          reason: 'blacklisted',
          message: 'Resolved track matched a blocked keyword.',
        };
      }

      // Max duration check
      if (
        this.config.maxDurationSec > 0 &&
        candidate.durationSec > 0 &&
        candidate.durationSec > this.config.maxDurationSec
      ) {
        const maxMins = Math.round((this.config.maxDurationSec / 60) * 10) / 10;
        return {
          ok: false,
          reason: 'too_long',
          message: `Track is too long (${formatDuration(candidate.durationSec)}). Max allowed is ${maxMins} min.`,
        };
      }

      // Re-check queue size, per-user limit, and duplicates right before committing
      const latestSnapshot = this.getQueueSnapshot();
      if (latestSnapshot.pendingRequests.length >= this.config.maxQueueSize) {
        return {
          ok: false,
          reason: 'queue_full',
          message: `Song request queue is full (max ${this.config.maxQueueSize}).`,
        };
      }

      const latestUserCount = latestSnapshot.pendingRequests.filter(
        (item) => item.requestedBy.toLowerCase() === userKey
      ).length;
      if (latestUserCount >= this.config.maxPerUser) {
        return {
          ok: false,
          reason: 'user_limit',
          message: `You already have ${this.config.maxPerUser} pending request(s) in queue.`,
        };
      }

      if (this.checkDuplicate(candidate, latestSnapshot)) {
        return {
          ok: false,
          reason: 'duplicate',
          message: `"${candidate.artist} - ${candidate.title}" is already playing or in the queue.`,
        };
      }

      const sourceId = candidate.sourceId || candidate.id;
      const uniqueSrId = `sr-${candidate.source.toLowerCase()}-${sourceId}-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;

      const srTrack: SongRequestTrackPayload = {
        id: uniqueSrId,
        number: 1,
        title: candidate.title,
        artist: candidate.artist,
        artists: candidate.artists,
        album: candidate.album || '',
        duration: candidate.duration || formatDuration(candidate.durationSec),
        durationSec: candidate.durationSec || 0,
        dateAdded: new Date().toISOString(),
        source: candidate.source,
        sourceLabel: candidate.sourceLabel || (candidate.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
        iconName: 'radio',
        gradientFrom: '#1E293B',
        gradientTo: '#0F172A',
        artworkUrl: candidate.artworkUrl,
        thumbnail: candidate.artworkUrl,
        sourceId,
        externalUrl: candidate.externalUrl,
        isSongRequest: true,
        requestedBy,
        ...(srRewardId ? { srRewardId } : {}),
        ...(srRedemptionId ? { srRedemptionId } : {}),
      };

      const nowPlaying = latestSnapshot.nowPlaying;
      const shouldInterrupt =
        !nowPlaying ||
        !nowPlaying.isPlaying ||
        (this.config.interruptWithCrossfade && !nowPlaying.isSongRequest);

      const position = shouldInterrupt ? 0 : latestSnapshot.pendingRequests.length + 1;

      if (!this.callbacks.onEnqueue) {
        return {
          ok: false,
          reason: 'player_unavailable',
          message: 'Otofy player window is not ready.',
        };
      }

      const dispatched = this.callbacks.onEnqueue({
        track: srTrack,
        requestedBy,
        interruptWithCrossfade: this.config.interruptWithCrossfade,
        crossfadeDurationSec: this.config.crossfadeDurationSec,
      });

      if (dispatched === false) {
        return {
          ok: false,
          reason: 'player_unavailable',
          message: 'Otofy player window is not ready.',
        };
      }

      // Optimistically record in snapshot to protect against rapid duplicate / multi-redeem bursts
      if (shouldInterrupt && (!nowPlaying || !nowPlaying.isSongRequest)) {
        this.optimisticNowPlaying = {
          id: srTrack.id,
          sourceId: srTrack.sourceId,
          title: srTrack.title,
          artist: srTrack.artist,
          durationSec: srTrack.durationSec,
          requestedBy,
          artworkUrl: srTrack.artworkUrl,
          srRewardId,
          srRedemptionId,
          enqueuedAt: Date.now(),
        };
      } else {
        this.optimisticPending.push({
          item: {
            id: srTrack.id,
            sourceId: srTrack.sourceId,
            title: srTrack.title,
            artist: srTrack.artist,
            durationSec: srTrack.durationSec,
            requestedBy,
            position,
            artworkUrl: srTrack.artworkUrl,
            srRewardId,
            srRedemptionId,
          },
          enqueuedAt: Date.now(),
        });
      }
      this.emitQueueChanged();

      return {
        ok: true,
        message: shouldInterrupt
          ? `Playing "${srTrack.artist} - ${srTrack.title}" now.`
          : `Queued "${srTrack.artist} - ${srTrack.title}" at #${position}.`,
        track: {
          id: srTrack.id,
          title: srTrack.title,
          artist: srTrack.artist,
          duration: srTrack.duration,
          durationSec: srTrack.durationSec,
          source: srTrack.source,
          sourceId: srTrack.sourceId,
          artworkUrl: srTrack.artworkUrl,
          requestedBy,
        },
        position,
        immediate: shouldInterrupt,
      };
    } catch (err: any) {
      console.warn('[SongRequestService] handleRequest error:', err);
      return {
        ok: false,
        reason: 'internal_error',
        message: err?.message || 'Unexpected error while resolving song request.',
      };
    } finally {
      const remaining = (this.inFlightUsers.get(userKey) || 1) - 1;
      if (remaining <= 0) {
        this.inFlightUsers.delete(userKey);
      } else {
        this.inFlightUsers.set(userKey, remaining);
      }
    }
  }

  private async triggerStreamerbotRefund(payload: {
    rewardId: string;
    redemptionId: string;
    user: string;
    trackTitle: string;
  }): Promise<{ refunded: boolean; refundError?: string }> {
    try {
      const res = await fetch(STREAMERBOT_REFUND_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: { name: 'Otofy Refund' },
          args: {
            rewardId: payload.rewardId,
            redemptionId: payload.redemptionId,
            user: payload.user,
            trackTitle: payload.trackTitle,
          },
        }),
        signal: AbortSignal.timeout(STREAMERBOT_REFUND_TIMEOUT_MS),
      });
      if (!res.ok) {
        return {
          refunded: false,
          refundError: `Streamer.bot HTTP Server returned ${res.status}`,
        };
      }
      return { refunded: true };
    } catch (err: any) {
      return {
        refunded: false,
        refundError: err?.message || 'Streamer.bot HTTP Server (port 7474) unreachable.',
      };
    }
  }

  public handleControl(action: 'skip' | 'pause' | 'resume'): {
    ok: boolean;
    reason?: string;
    action: string;
    message: string;
  } {
    if (!this.config.enabled) {
      return {
        ok: false,
        reason: 'disabled',
        action,
        message: 'Song Requests are disabled in Otofy Settings.',
      };
    }
    if (!this.callbacks.onControl) {
      return {
        ok: false,
        reason: 'player_unavailable',
        action,
        message: 'Otofy player window is not ready.',
      };
    }
    const dispatched = this.callbacks.onControl({ action });
    if (dispatched === false) {
      return {
        ok: false,
        reason: 'player_unavailable',
        action,
        message: 'Otofy player window is not ready.',
      };
    }
    return {
      ok: true,
      action,
      message: `Executed ${action}.`,
    };
  }

  public async handleSkip(refund?: boolean): Promise<{
    ok: boolean;
    reason?: string;
    action: string;
    message: string;
    refunded?: boolean;
    refundError?: string;
  }> {
    const snapBefore = this.getQueueSnapshot();
    const active = snapBefore.nowPlaying;
    const base = this.handleControl('skip');
    if (!base.ok) return base;

    let refunded = false;
    let refundError: string | undefined;
    if (refund && active?.isSongRequest && active.srRewardId && active.srRedemptionId) {
      const refundRes = await this.triggerStreamerbotRefund({
        rewardId: active.srRewardId,
        redemptionId: active.srRedemptionId,
        user: active.requestedBy || 'Viewer',
        trackTitle: active.artist ? `${active.artist} - ${active.title}` : active.title,
      });
      refunded = refundRes.refunded;
      refundError = refundRes.refundError;
    } else if (refund) {
      refundError = 'No Twitch Channel Point redemption ID attached to this track.';
    }

    return {
      ...base,
      refunded,
      ...(refundError ? { refundError } : {}),
    };
  }

  public async removePendingRequest(
    trackId: string,
    refund?: boolean
  ): Promise<{
    ok: boolean;
    reason?: string;
    message: string;
    refunded?: boolean;
    refundError?: string;
  }> {
    if (!this.config.enabled) {
      return {
        ok: false,
        reason: 'disabled',
        message: 'Song Requests are disabled in Otofy Settings.',
      };
    }
    const cleanId = String(trackId || '').trim();
    if (!cleanId) {
      return {
        ok: false,
        reason: 'missing_track_id',
        message: 'trackId is required.',
      };
    }

    const snap = this.getQueueSnapshot();
    const upcomingList = Array.isArray(snap.upcomingTracks) ? snap.upcomingTracks : [];
    const targetFromUpcoming = upcomingList.find((item) => item.id === cleanId);
    const targetFromPending = snap.pendingRequests.find((p) => p.id === cleanId);
    const target =
      targetFromUpcoming ||
      (targetFromPending ? { ...targetFromPending, isSongRequest: true } : undefined);
    if (!target) {
      return {
        ok: false,
        reason: 'not_found',
        message: 'Track not found in upcoming queue.',
      };
    }

    if (!this.callbacks.onControl) {
      return {
        ok: false,
        reason: 'player_unavailable',
        message: 'Otofy player window is not ready.',
      };
    }

    const dispatched = this.callbacks.onControl({ action: 'remove', trackId: cleanId });
    if (dispatched === false) {
      return {
        ok: false,
        reason: 'player_unavailable',
        message: 'Otofy player window is not ready.',
      };
    }

    this.optimisticPending = this.optimisticPending.filter((entry) => entry.item.id !== cleanId);
    const prevUpcoming = this.queueSnapshot.upcomingTracks || [];
    const nextUpcoming = prevUpcoming.filter((item) => item.id !== cleanId);
    const prevTotal =
      typeof this.queueSnapshot.totalUpcoming === 'number'
        ? this.queueSnapshot.totalUpcoming
        : prevUpcoming.length;
    this.queueSnapshot = {
      ...this.queueSnapshot,
      pendingRequests: this.queueSnapshot.pendingRequests.filter((item) => item.id !== cleanId),
      upcomingTracks: nextUpcoming,
      totalUpcoming: Math.max(0, prevTotal - 1),
    };
    this.emitQueueChanged();

    let refunded = false;
    let refundError: string | undefined;
    if (refund) {
      if (target.isSongRequest && target.srRewardId && target.srRedemptionId) {
        const refundRes = await this.triggerStreamerbotRefund({
          rewardId: target.srRewardId,
          redemptionId: target.srRedemptionId,
          user: target.requestedBy || 'Viewer',
          trackTitle: target.artist ? `${target.artist} - ${target.title}` : target.title,
        });
        refunded = refundRes.refunded;
        refundError = refundRes.refundError;
      } else {
        refundError = target.isSongRequest
          ? 'No Twitch Channel Point redemption ID attached to this track.'
          : 'Channel point refunds are only available for viewer song requests.';
      }
    }

    return {
      ok: true,
      message: `Removed "${target.title}" from queue.`,
      refunded,
      ...(refundError ? { refundError } : {}),
    };
  }

  public playPendingNow(trackId: string): {
    ok: boolean;
    reason?: string;
    message: string;
  } {
    if (!this.config.enabled) {
      return {
        ok: false,
        reason: 'disabled',
        message: 'Song Requests are disabled in Otofy Settings.',
      };
    }
    const cleanId = String(trackId || '').trim();
    if (!cleanId) {
      return {
        ok: false,
        reason: 'missing_track_id',
        message: 'trackId is required.',
      };
    }

    const snap = this.getQueueSnapshot();
    const upcomingList = Array.isArray(snap.upcomingTracks) ? snap.upcomingTracks : [];
    const target =
      upcomingList.find((item) => item.id === cleanId) ||
      snap.pendingRequests.find((p) => p.id === cleanId);
    if (!target) {
      return {
        ok: false,
        reason: 'not_found',
        message: 'Track not found in upcoming queue.',
      };
    }

    if (!this.callbacks.onControl) {
      return {
        ok: false,
        reason: 'player_unavailable',
        message: 'Otofy player window is not ready.',
      };
    }

    const dispatched = this.callbacks.onControl({
      action: 'play-now',
      trackId: cleanId,
      crossfadeDurationSec: this.config.crossfadeDurationSec,
    });
    if (dispatched === false) {
      return {
        ok: false,
        reason: 'player_unavailable',
        message: 'Otofy player window is not ready.',
      };
    }

    return {
      ok: true,
      message: `Playing "${target.title}" now.`,
    };
  }

  public clearPendingRequests(): {
    ok: boolean;
    reason?: string;
    clearedCount: number;
    message: string;
  } {
    if (!this.config.enabled) {
      return {
        ok: false,
        reason: 'disabled',
        clearedCount: 0,
        message: 'Song Requests are disabled in Otofy Settings.',
      };
    }
    if (!this.callbacks.onControl) {
      return {
        ok: false,
        reason: 'player_unavailable',
        clearedCount: 0,
        message: 'Otofy player window is not ready.',
      };
    }

    const count = this.getQueueSnapshot().pendingRequests.length;
    const dispatched = this.callbacks.onControl({ action: 'clear' });
    if (dispatched === false) {
      return {
        ok: false,
        reason: 'player_unavailable',
        clearedCount: 0,
        message: 'Otofy player window is not ready.',
      };
    }

    this.optimisticPending = [];
    const prevUpcoming = this.queueSnapshot.upcomingTracks || [];
    const remainingUpcoming = prevUpcoming.filter((item) => !item.isSongRequest);
    const removedUpcomingCount = prevUpcoming.length - remainingUpcoming.length;
    const prevTotal =
      typeof this.queueSnapshot.totalUpcoming === 'number'
        ? this.queueSnapshot.totalUpcoming
        : prevUpcoming.length;
    this.queueSnapshot = {
      ...this.queueSnapshot,
      pendingRequests: [],
      upcomingTracks: remainingUpcoming,
      totalUpcoming: Math.max(0, prevTotal - Math.max(count, removedUpcomingCount)),
    };
    this.emitQueueChanged();

    return {
      ok: true,
      clearedCount: count,
      message: `Cleared ${count} pending song request(s).`,
    };
  }
}

export const songRequestService = new SongRequestService();
export default songRequestService;
