import { app, nativeImage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { LRUCache } from './lruCache.js';

export type CoverTier = 'thumb' | 'full';

export interface CachedCover {
  buffer: Buffer;
  contentType: string;
}

export interface CoverCacheStats {
  diskBytes: number;
  diskFiles: number;
  ramBytes: number;
  ramEntries: number;
  maxRamBytes: number;
  maxDiskBytes: number;
}

const MAX_RAM_BYTES = 25 * 1024 * 1024; // 25 MB L1 RAM cap
const MAX_DISK_BYTES = 300 * 1024 * 1024; // 300 MB L2 Disk cap
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CONCURRENT_DOWNLOADS = 8;
const FETCH_TIMEOUT_MS = 10_000;

const ramCache = new LRUCache<CachedCover>({
  maxEntries: 600,
  maxBytes: MAX_RAM_BYTES,
  getSize: (entry) => entry.buffer.byteLength,
});

// Stores failure expiry timestamps by `${tier}:${hash}`
const negativeCache = new LRUCache<number>({
  maxEntries: 1000,
  defaultTtlMs: NEGATIVE_CACHE_TTL_MS,
});

const inFlight = new Map<string, Promise<CachedCover | null>>();

let activeDownloads = 0;
const downloadWaiters: Array<() => void> = [];

function acquireDownloadSlot(): Promise<void> {
  if (activeDownloads < MAX_CONCURRENT_DOWNLOADS) {
    activeDownloads++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    downloadWaiters.push(() => {
      activeDownloads++;
      resolve();
    });
  });
}

function releaseDownloadSlot(): void {
  activeDownloads = Math.max(0, activeDownloads - 1);
  const next = downloadWaiters.shift();
  if (next) next();
}

let cacheDirPath: string | null = null;
let dirReadyPromise: Promise<string> | null = null;
let pruneTimer: NodeJS.Timeout | null = null;
let isPruning = false;
let estimatedDiskBytes = 0;
let diskEstimateInitialized = false;

function getCacheDir(): string {
  if (!cacheDirPath) {
    cacheDirPath = path.join(app.getPath('userData'), 'cover-cache');
  }
  return cacheDirPath;
}

async function ensureCacheDir(): Promise<string> {
  const dir = getCacheDir();
  if (!dirReadyPromise) {
    dirReadyPromise = fs.promises
      .mkdir(dir, { recursive: true })
      .then(() => dir)
      .catch((err) => {
        dirReadyPromise = null;
        throw err;
      });
  }
  return dirReadyPromise;
}

export function detectImageContentType(buf: Buffer, fallback = 'image/jpeg'): string {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (buf.length >= 3 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return 'image/gif';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  return fallback;
}

/**
 * Rewrites known CDN artwork URLs to request appropriately sized images on upstream servers.
 */
export function optimizeCoverUpstreamUrl(rawUrl: string, tier: CoverTier): string {
  if (!rawUrl || !rawUrl.startsWith('http')) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    if (host.includes('googleusercontent.com') || host.includes('ggpht.com')) {
      const targetSize = tier === 'thumb' ? 160 : 544;
      const replacement = `=w${targetSize}-h${targetSize}-l90-rj`;
      if (/=(?:w\d+-h\d+|s\d+)[^/?#]*$/i.test(parsed.pathname)) {
        parsed.pathname = parsed.pathname.replace(/=(?:w\d+-h\d+|s\d+)[^/?#]*$/i, replacement);
      } else if (/=(?:w\d+-h\d+|s\d+)/i.test(rawUrl)) {
        return rawUrl.replace(/=(?:w\d+-h\d+|s\d+)[^&#\s]*/i, replacement);
      }
      return parsed.toString();
    }

    if (host.includes('sndcdn.com')) {
      const targetToken = tier === 'thumb' ? '-t200x200' : '-t500x500';
      parsed.pathname = parsed.pathname.replace(
        /-(?:large|t\d+x\d+|crop|original|mini|small|tiny|badge)(\.[a-z0-9]+)$/i,
        `${targetToken}$1`
      );
      return parsed.toString();
    }

    if (host.includes('ytimg.com') && tier === 'thumb') {
      parsed.pathname = parsed.pathname.replace(
        /\/(?:maxresdefault|sddefault|hqdefault|hq720)\.(jpg|jpeg|webp)$/i,
        '/mqdefault.$1'
      );
      return parsed.toString();
    }

    return rawUrl;
  } catch {
    return rawUrl;
  }
}

function isCdnSizedUrl(url: string, tier: CoverTier): boolean {
  if (!url || !url.startsWith('http')) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    if (host.includes('googleusercontent.com') || host.includes('ggpht.com')) {
      if (tier === 'thumb') {
        return /=w(?:[1-9]\d?|1\d\d|2[0-4]\d)-h|=s(?:[1-9]\d?|1\d\d|2[0-4]\d)(?:[^0-9]|$)/i.test(url);
      }
      return /=w544-h544/i.test(url);
    }

    if (host.includes('sndcdn.com')) {
      if (tier === 'thumb') {
        return /-(?:t200x200|t120x120|large|small|mini|tiny)\.[a-z0-9]+$/i.test(parsed.pathname);
      }
      return /-t500x500\.[a-z0-9]+$/i.test(parsed.pathname);
    }

    if (host.includes('ytimg.com') && tier === 'thumb') {
      return /\/(?:mqdefault|default)\.(?:jpg|jpeg|webp)$/i.test(parsed.pathname);
    }

    return false;
  } catch {
    return false;
  }
}

export function hashCoverKey(tier: CoverTier, keyInput: string): string {
  return crypto.createHash('sha256').update(`${tier}:${keyInput}`).digest('hex').slice(0, 32);
}

function getDiskFilePath(tier: CoverTier, hash: string): string {
  return path.join(getCacheDir(), `${tier}_${hash}.img`);
}

const MAX_CDN_BYPASS_BYTES = 80 * 1024; // 80 KB
const SMALL_THUMB_BYTES = 25 * 1024; // 25 KB

async function resizeCoverIfNeeded(
  buf: Buffer,
  tier: CoverTier,
  rawContentType?: string,
  isCdnSized = false
): Promise<CachedCover> {
  const maxWidth = tier === 'thumb' ? 160 : 544;
  const jpegQuality = tier === 'thumb' ? 82 : 88;
  const detected = detectImageContentType(buf, rawContentType || 'image/jpeg');

  // Skip nativeImage decoding for small 5-25 KB thumbnails or CDN-sized covers <= 80 KB
  if (buf.byteLength <= SMALL_THUMB_BYTES || (isCdnSized && buf.byteLength <= MAX_CDN_BYPASS_BYTES)) {
    return { buffer: buf, contentType: detected };
  }

  // Yield to Node event loop before and after CPU-bound nativeImage decode/resize
  await new Promise<void>((r) => setImmediate(r));
  try {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      if (width > maxWidth || height > maxWidth || buf.byteLength > MAX_CDN_BYPASS_BYTES) {
        const resized =
          width >= height
            ? img.resize({ width: Math.min(width, maxWidth), quality: 'good' })
            : img.resize({ height: Math.min(height, maxWidth), quality: 'good' });
        const jpegBuf = resized.toJPEG(jpegQuality);
        if (jpegBuf && jpegBuf.byteLength > 0 && jpegBuf.byteLength < buf.byteLength) {
          return { buffer: jpegBuf, contentType: 'image/jpeg' };
        }
      }
    }
  } catch {
    // Fallback to raw buffer if format unsupported (e.g. WebP / AVIF)
  } finally {
    await new Promise<void>((r) => setImmediate(r));
  }

  return { buffer: buf, contentType: detected };
}

function scheduleDiskPrune(): void {
  if (pruneTimer) return;
  pruneTimer = setTimeout(() => {
    pruneTimer = null;
    void pruneDiskCacheIfNeeded();
  }, 5000);
}

async function pruneDiskCacheIfNeeded(): Promise<void> {
  if (isPruning) return;
  isPruning = true;
  try {
    const dir = await ensureCacheDir();
    const names = await fs.promises.readdir(dir);
    const statsList: Array<{ filePath: string; size: number; mtimeMs: number }> = [];
    let totalBytes = 0;

    for (const name of names) {
      if (!name.endsWith('.img')) continue;
      const fp = path.join(dir, name);
      try {
        const st = await fs.promises.stat(fp);
        if (st.isFile()) {
          totalBytes += st.size;
          statsList.push({ filePath: fp, size: st.size, mtimeMs: st.mtimeMs });
        }
      } catch {
        // ignore vanished file
      }
    }

    estimatedDiskBytes = totalBytes;
    diskEstimateInitialized = true;

    if (totalBytes <= MAX_DISK_BYTES) return;

    // Sort oldest modified first for LRU eviction
    statsList.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const targetBytes = Math.floor(MAX_DISK_BYTES * 0.8);

    for (const item of statsList) {
      if (totalBytes <= targetBytes) break;
      try {
        await fs.promises.unlink(item.filePath);
        totalBytes -= item.size;
      } catch {
        // ignore
      }
    }
    estimatedDiskBytes = Math.max(0, totalBytes);
  } catch (err) {
    console.warn('[CoverCache] Disk prune failed:', err);
  } finally {
    isPruning = false;
  }
}

async function readFromDisk(tier: CoverTier, hash: string): Promise<CachedCover | null> {
  const fp = getDiskFilePath(tier, hash);
  try {
    const buf = await fs.promises.readFile(fp);
    if (buf.byteLength === 0) return null;
    // Touch mtime asynchronously to reflect LRU usage
    const now = new Date();
    fs.promises.utimes(fp, now, now).catch(() => {});
    return {
      buffer: buf,
      contentType: detectImageContentType(buf),
    };
  } catch {
    return null;
  }
}

async function writeToDisk(tier: CoverTier, hash: string, buf: Buffer): Promise<void> {
  try {
    await ensureCacheDir();
    const fp = getDiskFilePath(tier, hash);
    const tmp = `${fp}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, fp);
    estimatedDiskBytes += buf.byteLength;
    if (!diskEstimateInitialized || estimatedDiskBytes > MAX_DISK_BYTES) {
      scheduleDiskPrune();
    }
  } catch (err) {
    console.warn('[CoverCache] Disk write error:', err);
  }
}

/**
 * Resolves a cover from L1 RAM -> L2 Disk -> Upstream Network (with dedupe & concurrency cap).
 */
export async function getCachedCover(options: {
  tier: CoverTier;
  url?: string;
  hash?: string;
}): Promise<CachedCover | null> {
  const tier: CoverTier = options.tier === 'full' ? 'full' : 'thumb';
  const rawUrl = options.url?.trim() || '';
  const optimizedUrl = rawUrl ? optimizeCoverUpstreamUrl(rawUrl, tier) : '';
  const hash =
    options.hash && /^[a-f0-9]{16,64}$/i.test(options.hash) && !optimizedUrl
      ? options.hash
      : optimizedUrl
      ? hashCoverKey(tier, optimizedUrl)
      : options.hash || '';

  if (!hash) return null;

  const cacheKey = `${tier}:${hash}`;

  // L1 RAM lookup
  const ramHit = ramCache.get(cacheKey);
  if (ramHit) return ramHit;

  // Negative cache check
  if (negativeCache.get(cacheKey) !== undefined) return null;

  // Deduplicate concurrent requests for identical tier + hash
  const existingFlight = inFlight.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async (): Promise<CachedCover | null> => {
    try {
      // L2 Disk lookup
      const diskHit = await readFromDisk(tier, hash);
      if (diskHit) {
        ramCache.set(cacheKey, diskHit);
        return diskHit;
      }

      // If thumb is requested for a local cover stored without URL, derive from full_ disk entry
      if (!optimizedUrl && tier === 'thumb') {
        const fullDisk = await readFromDisk('full', hash);
        if (fullDisk) {
          const thumbEntry = await resizeCoverIfNeeded(fullDisk.buffer, 'thumb', fullDisk.contentType, false);
          ramCache.set(cacheKey, thumbEntry);
          void writeToDisk('thumb', hash, thumbEntry.buffer);
          return thumbEntry;
        }
        return null;
      }

      if (!optimizedUrl || !optimizedUrl.startsWith('http')) {
        return null;
      }

      // Network download under concurrency semaphore
      await acquireDownloadSlot();
      try {
        // Re-check disk in case another request populated it while waiting for slot
        const raceDiskHit = await readFromDisk(tier, hash);
        if (raceDiskHit) {
          ramCache.set(cacheKey, raceDiskHit);
          return raceDiskHit;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        let res: Response;
        try {
          res = await fetch(optimizedUrl, {
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            },
          });
        } finally {
          clearTimeout(timer);
        }

        let fetchedUrl = optimizedUrl;
        if (!res.ok) {
          // If optimized size URL failed (e.g. missing preset), try raw URL once
          if (optimizedUrl !== rawUrl && rawUrl.startsWith('http')) {
            const fallbackController = new AbortController();
            const fallbackTimer = setTimeout(() => fallbackController.abort(), FETCH_TIMEOUT_MS);
            try {
              res = await fetch(rawUrl, { signal: fallbackController.signal });
              fetchedUrl = rawUrl;
            } finally {
              clearTimeout(fallbackTimer);
            }
          }
        }

        if (!res.ok) {
          negativeCache.set(cacheKey, Date.now());
          return null;
        }

        const arrBuf = await res.arrayBuffer();
        const rawBuf = Buffer.from(arrBuf);
        if (rawBuf.byteLength === 0) {
          negativeCache.set(cacheKey, Date.now());
          return null;
        }

        const processed = await resizeCoverIfNeeded(
          rawBuf,
          tier,
          res.headers.get('content-type') || undefined,
          isCdnSizedUrl(fetchedUrl, tier)
        );

        ramCache.set(cacheKey, processed);
        void writeToDisk(tier, hash, processed.buffer);
        return processed;
      } finally {
        releaseDownloadSlot();
      }
    } catch {
      negativeCache.set(cacheKey, Date.now());
      return null;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();

  inFlight.set(cacheKey, job);
  return job;
}

/**
 * Stores embedded cover art from local audio files directly into the cover cache
 * instead of embedding large base64 data URIs in IndexedDB / Zustand state.
 */
export async function storeLocalEmbeddedCover(
  data: Buffer | Uint8Array,
  mimeType?: string
): Promise<string | null> {
  try {
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (rawBuf.byteLength === 0) return null;

    const hash = crypto.createHash('sha256').update(rawBuf).digest('hex').slice(0, 32);
    const fullEntry = await resizeCoverIfNeeded(rawBuf, 'full', mimeType, false);
    const thumbEntry = await resizeCoverIfNeeded(fullEntry.buffer, 'thumb', fullEntry.contentType, false);

    ramCache.set(`full:${hash}`, fullEntry);
    ramCache.set(`thumb:${hash}`, thumbEntry);

    await Promise.all([
      writeToDisk('full', hash, fullEntry.buffer),
      writeToDisk('thumb', hash, thumbEntry.buffer),
    ]);

    return `otofy-art://img/full/${hash}`;
  } catch {
    return null;
  }
}

export async function getCoverCacheStats(): Promise<CoverCacheStats> {
  let diskBytes = 0;
  let diskFiles = 0;
  try {
    const dir = await ensureCacheDir();
    const names = await fs.promises.readdir(dir);
    for (const name of names) {
      if (!name.endsWith('.img')) continue;
      try {
        const st = await fs.promises.stat(path.join(dir, name));
        if (st.isFile()) {
          diskBytes += st.size;
          diskFiles++;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  estimatedDiskBytes = diskBytes;
  diskEstimateInitialized = true;

  return {
    diskBytes,
    diskFiles,
    ramBytes: ramCache.bytes,
    ramEntries: ramCache.size,
    maxRamBytes: MAX_RAM_BYTES,
    maxDiskBytes: MAX_DISK_BYTES,
  };
}

export async function clearCoverCache(): Promise<{ clearedFiles: number; freedBytes: number }> {
  ramCache.clear();
  negativeCache.clear();
  let clearedFiles = 0;
  let freedBytes = 0;

  try {
    const dir = await ensureCacheDir();
    const names = await fs.promises.readdir(dir);
    await Promise.all(
      names.map(async (name) => {
        const fp = path.join(dir, name);
        try {
          const st = await fs.promises.stat(fp);
          if (st.isFile()) {
            freedBytes += st.size;
            clearedFiles++;
            await fs.promises.unlink(fp);
          }
        } catch {
          // ignore
        }
      })
    );
  } catch {
    // ignore
  }

  estimatedDiskBytes = 0;
  return { clearedFiles, freedBytes };
}
