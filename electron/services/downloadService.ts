import fs from 'fs';
import path from 'path';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import installer from '@ffmpeg-installer/ffmpeg';
import { app, net } from 'electron';
import ytResolver from './ytResolver.js';
import scResolver from './scResolver.js';
import { getCachedCover } from './coverCacheService.js';

// Configure ffmpeg path safely for dev and packaged environments (Windows & Linux)
let ffmpegPath = installer.path;
if (app && app.isPackaged) {
  ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');
}
if (process.platform === 'linux') {
  // Prefer system ffmpeg if installed (linked against host glibc); otherwise use bundled static binary
  // (which works reliably for local file transcoding while Electron net.fetch handles all HTTPS I/O).
  if (fs.existsSync('/usr/bin/ffmpeg')) {
    ffmpegPath = '/usr/bin/ffmpeg';
  } else if (fs.existsSync('/usr/local/bin/ffmpeg')) {
    ffmpegPath = '/usr/local/bin/ffmpeg';
  } else {
    try {
      if (ffmpegPath && fs.existsSync(ffmpegPath)) {
        fs.chmodSync(ffmpegPath, 0o755);
      } else {
        ffmpegPath = 'ffmpeg';
      }
    } catch {
      // Non-fatal: bundled ffmpeg already has 0755 permissions in .deb/.AppImage
    }
  }
}
ffmpeg.setFfmpegPath(ffmpegPath);

export interface TrackMetadata {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration?: string;
  durationSec?: number;
  source: 'YT' | 'SC' | 'LOCAL';
  sourceId?: string;
  artworkUrl?: string;
}

export type DownloadFormat = 'mp3' | 'flac';

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getExpectedFilename(track: TrackMetadata, format: DownloadFormat = 'mp3'): string {
  const artist = sanitizeFilename(track.artist || 'Unknown Artist');
  const title = sanitizeFilename(track.title || 'Untitled');
  return `${artist} - ${title}.${format}`;
}

export function checkTrackDownloaded(
  track: TrackMetadata,
  downloadsPath: string
): { downloaded: boolean; format?: DownloadFormat; filePath?: string } {
  const directPath = (track as any)?.filePath;
  if (typeof directPath === 'string' && directPath.trim() && fs.existsSync(directPath)) {
    const ext = path.extname(directPath).toLowerCase() === '.flac' ? 'flac' : 'mp3';
    return { downloaded: true, format: ext, filePath: directPath };
  }

  if (!downloadsPath || !fs.existsSync(downloadsPath)) {
    return { downloaded: false };
  }

  const expectedMp3Name = getExpectedFilename(track, 'mp3');
  const expectedFlacName = getExpectedFilename(track, 'flac');

  const mp3File = path.join(downloadsPath, expectedMp3Name);
  if (fs.existsSync(mp3File)) {
    return { downloaded: true, format: 'mp3', filePath: mp3File };
  }

  const flacFile = path.join(downloadsPath, expectedFlacName);
  if (fs.existsSync(flacFile)) {
    return { downloaded: true, format: 'flac', filePath: flacFile };
  }

  // Fallback: check case-insensitive / normalized match in root and 1-level playlist subfolders
  const normalizeName = (s: string) =>
    s
      .toLowerCase()
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9а-яё]+/gi, ' ')
      .trim();
  const targetNorm = normalizeName(expectedMp3Name);
  const titleOnlyNorm = normalizeName(track.title || '');

  const searchDirs = [downloadsPath];
  try {
    const rootEntries = fs.readdirSync(downloadsPath, { withFileTypes: true });
    for (const entry of rootEntries) {
      if (entry.isDirectory()) {
        searchDirs.push(path.join(downloadsPath, entry.name));
      }
    }
  } catch {}

  for (const dir of searchDirs) {
    try {
      const files = fs.readdirSync(dir, { withFileTypes: true });
      for (const f of files) {
        if (!f.isFile()) continue;
        const lower = f.name.toLowerCase();
        if (!lower.endsWith('.mp3') && !lower.endsWith('.flac') && !lower.endsWith('.wav') && !lower.endsWith('.m4a') && !lower.endsWith('.ogg')) {
          continue;
        }
        const fNorm = normalizeName(f.name);
        if (
          fNorm === targetNorm ||
          (titleOnlyNorm.length >= 4 && fNorm.endsWith(titleOnlyNorm))
        ) {
          const full = path.join(dir, f.name);
          const format: DownloadFormat = lower.endsWith('.flac') ? 'flac' : 'mp3';
          return { downloaded: true, format, filePath: full };
        }
      }
    } catch {}
  }

  return { downloaded: false };
}

async function downloadArtworkToTemp(artworkUrl?: string): Promise<string | null> {
  if (!artworkUrl) return null;
  try {
    let buffer: Buffer | null = null;

    if (artworkUrl.startsWith('otofy-art://')) {
      const artUrl = new URL(artworkUrl);
      const parts = artUrl.pathname.replace(/^\/+/, '').split('/');
      const hash = parts[1] || undefined;
      const upstream = artUrl.searchParams.get('url') || undefined;
      const cached = await getCachedCover({ tier: 'full', url: upstream, hash });
      if (cached) buffer = cached.buffer;
    } else if (artworkUrl.startsWith('http')) {
      const cached = await getCachedCover({ tier: 'full', url: artworkUrl });
      if (cached) buffer = cached.buffer;
    }

    if (!buffer) return null;
    const tempPath = path.join(os.tmpdir(), `otofy-art-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`);
    await fs.promises.writeFile(tempPath, buffer);
    return tempPath;
  } catch (err) {
    console.warn('[DownloadService] Failed to download artwork to temp:', err);
    return null;
  }
}

// Map tracking active ffmpeg commands so downloads can be tracked or cancelled
const activeDownloads = new Map<string, ffmpeg.FfmpegCommand>();
const activeDownloadAborts = new Map<string, AbortController>();
const activeTempOutputs = new Map<string, string>();
const cancelledTracks = new Set<string>();

async function downloadHlsToTemp(
  trackId: string,
  playlistUrl: string,
  reqHeaders: Record<string, string>,
  controller: AbortController,
  onProgress: (percent: number) => void
): Promise<string> {
  const fetchText = async (u: string): Promise<string> => {
    const res = await net.fetch(u, { method: 'GET', headers: reqHeaders, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText || 'HLS fetch failed'}`.trim());
    return await res.text();
  };

  let activeUrl = playlistUrl;
  let manifest = await fetchText(activeUrl);

  // If master playlist, follow the first variant stream
  if (manifest.includes('#EXT-X-STREAM-INF')) {
    const lines = manifest.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF') && lines[i + 1] && !lines[i + 1].startsWith('#')) {
        activeUrl = new URL(lines[i + 1], activeUrl).toString();
        manifest = await fetchText(activeUrl);
        break;
      }
    }
  }

  const segmentUrls: string[] = [];
  for (const rawLine of manifest.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = line.match(/URI="([^"]+)"/i);
      if (m?.[1]) {
        segmentUrls.push(new URL(m[1], activeUrl).toString());
      }
      continue;
    }
    if (line.startsWith('#')) continue;
    segmentUrls.push(new URL(line, activeUrl).toString());
  }

  if (segmentUrls.length === 0) {
    throw new Error('HLS playlist contained no audio segments');
  }

  const tempRaw = path.join(
    os.tmpdir(),
    `otofy-hls-${Date.now()}-${Math.random().toString(36).slice(2)}.audio`
  );
  const writeStream = fs.createWriteStream(tempRaw);

  try {
    for (let i = 0; i < segmentUrls.length; i++) {
      if (cancelledTracks.has(trackId)) {
        throw new Error('DOWNLOAD_CANCELLED');
      }
      const segRes = await net.fetch(segmentUrls[i], {
        method: 'GET',
        headers: reqHeaders,
        signal: controller.signal,
      });
      if (!segRes.ok) {
        throw new Error(`HTTP ${segRes.status} while fetching HLS segment ${i + 1}/${segmentUrls.length}`);
      }
      const buf = Buffer.from(await segRes.arrayBuffer());
      if (!writeStream.write(buf)) {
        await new Promise<void>((r) => writeStream.once('drain', r));
      }
      const pct = Math.min(74, 8 + Math.round(((i + 1) / segmentUrls.length) * 66));
      onProgress(pct);
    }

    await new Promise<void>((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.on('error', reject);
    });
    return tempRaw;
  } catch (err) {
    try { writeStream.destroy(); } catch {}
    try { if (fs.existsSync(tempRaw)) fs.unlinkSync(tempRaw); } catch {}
    throw err;
  }
}

async function downloadStreamToTemp(
  trackId: string,
  streamUrl: string,
  onProgress: (percent: number) => void
): Promise<string> {
  const controller = new AbortController();
  activeDownloadAborts.set(trackId, controller);

  const isGoogleVideo = streamUrl.includes('googlevideo.com');
  const reqHeaders: Record<string, string> = {};
  if (isGoogleVideo) {
    const gvHeaders = ytResolver.getGoogleVideoHeaders(streamUrl);
    reqHeaders['User-Agent'] = gvHeaders['User-Agent'];
    if (gvHeaders.Referer) reqHeaders.Referer = gvHeaders.Referer;
  } else {
    reqHeaders['User-Agent'] =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
  }

  try {
    if (/\.m3u8(?:$|\?)/i.test(streamUrl) || streamUrl.includes('/playlist.m3u8')) {
      return await downloadHlsToTemp(trackId, streamUrl, reqHeaders, controller, onProgress);
    }

    const res = await net.fetch(streamUrl, {
      method: 'GET',
      headers: reqHeaders,
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText || 'Download denied'}`.trim());
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('mpegurl') || contentType.includes('x-mpegurl')) {
      try { await res.body.cancel(); } catch {}
      return await downloadHlsToTemp(trackId, streamUrl, reqHeaders, controller, onProgress);
    }

    const tempRaw = path.join(
      os.tmpdir(),
      `otofy-raw-${Date.now()}-${Math.random().toString(36).slice(2)}.audio`
    );
    const writeStream = fs.createWriteStream(tempRaw);

    try {
      const totalBytes = Number(res.headers.get('content-length')) || 0;
      let receivedBytes = 0;
      const reader = res.body.getReader();

      while (true) {
        if (cancelledTracks.has(trackId)) {
          throw new Error('DOWNLOAD_CANCELLED');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          receivedBytes += value.length;
          if (!writeStream.write(Buffer.from(value))) {
            await new Promise<void>((r) => writeStream.once('drain', r));
          }
          if (totalBytes > 0) {
            const pct = Math.min(74, 8 + Math.round((receivedBytes / totalBytes) * 66));
            onProgress(pct);
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });

      return tempRaw;
    } catch (err) {
      try { writeStream.destroy(); } catch {}
      try { if (fs.existsSync(tempRaw)) fs.unlinkSync(tempRaw); } catch {}
      throw err;
    }
  } finally {
    activeDownloadAborts.delete(trackId);
  }
}

export function cancelActiveDownload(trackId: string): boolean {
  cancelledTracks.add(trackId);
  const controller = activeDownloadAborts.get(trackId);
  if (controller) {
    try {
      controller.abort();
    } catch {}
    activeDownloadAborts.delete(trackId);
  }
  const cmd = activeDownloads.get(trackId);
  const tempPath = activeTempOutputs.get(trackId);

  activeDownloads.delete(trackId);
  activeTempOutputs.delete(trackId);

  if (cmd) {
    try {
      cmd.kill('SIGKILL');
    } catch {}
  }

  if (tempPath && fs.existsSync(tempPath)) {
    try {
      fs.unlinkSync(tempPath);
    } catch {}
  }

  return true;
}

export function isDownloadActive(trackId: string): boolean {
  return activeDownloads.has(trackId);
}

export async function downloadTrack(
  track: TrackMetadata,
  format: DownloadFormat = 'mp3',
  downloadsPath: string,
  onProgress: (progress: number, status: 'downloading' | 'completed' | 'error', error?: string, filePath?: string) => void
): Promise<string> {
  const trackId = track.id;
  if (activeDownloads.has(trackId)) {
    throw new Error('Track is already downloading');
  }

  if (!fs.existsSync(downloadsPath)) {
    fs.mkdirSync(downloadsPath, { recursive: true });
  }

  const filename = getExpectedFilename(track, format);
  const targetFilePath = path.join(downloadsPath, filename);
  const tempOutput = path.join(os.tmpdir(), `otofy-dl-${Date.now()}-${filename}`);
  activeTempOutputs.set(trackId, tempOutput);

  // Resolve audio stream URL
  const rawId = track.sourceId || track.id;
  const cleanId = rawId
    .replace(/^dm-(?:yt-|sc-)?\d+-\d+-/, '')
    .replace(/^dm-(?:yt-|sc-)?\d+-/, '')
    .replace(/^artist-(?:yt|sc)-[^-]+-\d+-/, '')
    .replace(/^album-(?:yt|sc)-\d+-/, '')
    .replace(/^(?:sc-|yt-|dm-)/, '');

  let streamUrl = '';
  if (track.source === 'SC') {
    const scRes = await scResolver.resolve(cleanId);
    streamUrl = scRes.url;
  } else {
    const ytRes = await ytResolver.resolve(cleanId, track.title, track.artist);
    streamUrl = ytRes.url;
  }

  if (!streamUrl) {
    throw new Error('Unable to resolve audio stream URL');
  }

  onProgress(5, 'downloading');

  let artworkTempPath: string | null = null;
  if (track.artworkUrl) {
    artworkTempPath = await downloadArtworkToTemp(track.artworkUrl);
  }

  // Fetch ALL HTTP(S) audio streams (YouTube, SoundCloud progressive, SoundCloud HLS .m3u8)
  // through Electron's net.fetch into a local temp file before handing off to ffmpeg.
  // This avoids SIGSEGV in the bundled static Linux ffmpeg during glibc DNS/TLS lookups
  // and ensures VPN/proxy routing matches playback on every OS.
  let rawAudioTempPath: string | null = null;
  const isHttpStream = /^https?:\/\//i.test(streamUrl);
  if (isHttpStream) {
    try {
      rawAudioTempPath = await downloadStreamToTemp(trackId, streamUrl, (pct) => {
        onProgress(pct, 'downloading');
      });
    } catch (dlErr: any) {
      const msg = dlErr?.message || String(dlErr);
      if (msg === 'DOWNLOAD_CANCELLED' || cancelledTracks.has(trackId)) {
        cancelledTracks.delete(trackId);
        if (artworkTempPath && fs.existsSync(artworkTempPath)) {
          try { fs.unlinkSync(artworkTempPath); } catch {}
        }
        throw new Error('DOWNLOAD_CANCELLED');
      }
      if (track.source !== 'SC') {
        // Retry once with fresh YT resolution (invalidates cached 403 URL)
        ytResolver.invalidateStreamCache(cleanId);
        const retryRes = await ytResolver.resolve(cleanId, track.title, track.artist);
        if (!retryRes?.url) {
          if (artworkTempPath && fs.existsSync(artworkTempPath)) {
            try { fs.unlinkSync(artworkTempPath); } catch {}
          }
          throw dlErr;
        }
        streamUrl = retryRes.url;
        rawAudioTempPath = await downloadStreamToTemp(trackId, streamUrl, (pct) => {
          onProgress(pct, 'downloading');
        });
      } else {
        if (artworkTempPath && fs.existsSync(artworkTempPath)) {
          try { fs.unlinkSync(artworkTempPath); } catch {}
        }
        throw dlErr;
      }
    }
    onProgress(76, 'downloading');
  }

  const cleanupTemps = () => {
    try {
      if (artworkTempPath && fs.existsSync(artworkTempPath)) fs.unlinkSync(artworkTempPath);
    } catch {}
    try {
      if (rawAudioTempPath && fs.existsSync(rawAudioTempPath)) fs.unlinkSync(rawAudioTempPath);
    } catch {}
  };

  return new Promise<string>((resolve, reject) => {
    const command = ffmpeg(rawAudioTempPath || streamUrl);
    activeDownloads.set(trackId, command);

    if (!rawAudioTempPath) {
      const ua = streamUrl.includes('googlevideo.com')
        ? ytResolver.getGoogleVideoHeaders(streamUrl)['User-Agent']
        : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
      command.inputOptions(['-user_agent', ua]);
    }

    const title = track.title || 'Untitled';
    const artist = track.artist || 'Unknown Artist';
    const album = track.album || '';

    if (artworkTempPath && format === 'mp3') {
      command.input(artworkTempPath);
      command.outputOptions(
        '-map', '0:a',
        '-map', '1:0',
        '-c:v', 'copy',
        '-id3v2_version', '3',
        '-metadata', `title=${title}`,
        '-metadata', `artist=${artist}`,
        '-metadata', `album=${album}`,
        '-metadata:s:v', 'title=Album cover',
        '-metadata:s:v', 'comment=Cover (front)'
      );
    } else {
      command.outputOptions(
        '-metadata', `title=${title}`,
        '-metadata', `artist=${artist}`,
        '-metadata', `album=${album}`
      );
    }

    if (format === 'mp3') {
      command.audioCodec('libmp3lame').audioBitrate(320);
    } else if (format === 'flac') {
      command.audioCodec('flac');
    }

    command.output(tempOutput);

    command.on('progress', (p) => {
      const rawPct = Math.round(p.percent || 0);
      const percent = rawAudioTempPath
        ? Math.min(98, 76 + Math.round((rawPct / 100) * 22))
        : Math.max(10, Math.min(98, rawPct));
      onProgress(percent, 'downloading');
    });

    command.on('end', () => {
      activeDownloads.delete(trackId);
      activeTempOutputs.delete(trackId);
      cancelledTracks.delete(trackId);
      cleanupTemps();

      try {
        // Atomic move from tempOutput to final target path
        if (fs.existsSync(targetFilePath)) {
          fs.unlinkSync(targetFilePath);
        }
        fs.copyFileSync(tempOutput, targetFilePath);
        fs.unlinkSync(tempOutput);

        onProgress(100, 'completed', undefined, targetFilePath);

        // Save track to persistent downloads index
        try {
          const index = readDownloadedIndex();
          index[track.id] = {
            track,
            filePath: targetFilePath,
            format,
            downloadedAt: Date.now(),
          };
          writeDownloadedIndex(index);
        } catch (idxErr) {
          console.warn('[DownloadService] Failed to update downloaded index:', idxErr);
        }

        resolve(targetFilePath);
      } catch (copyErr: any) {
        onProgress(0, 'error', copyErr?.message || 'Failed to finalize downloaded file');
        reject(copyErr);
      }
    });

    command.on('error', (err: any) => {
      activeDownloads.delete(trackId);
      activeTempOutputs.delete(trackId);
      const wasCancelled = cancelledTracks.has(trackId);
      cancelledTracks.delete(trackId);
      cleanupTemps();
      try {
        if (fs.existsSync(tempOutput)) {
          fs.unlinkSync(tempOutput);
        }
      } catch {}

      if (wasCancelled) {
        return reject(new Error('DOWNLOAD_CANCELLED'));
      }

      onProgress(0, 'error', err?.message || 'FFmpeg conversion failed');
      reject(err);
    });

    command.run();
  });
}

function getMetadataIndexPath(): string {
  try {
    return path.join(app.getPath('userData'), 'downloaded_tracks.json');
  } catch {
    return path.join(os.homedir(), '.otofy-downloads.json');
  }
}

export function readDownloadedIndex(): Record<
  string,
  { track: TrackMetadata; filePath: string; format: DownloadFormat; downloadedAt: number }
> {
  try {
    const metaPath = getMetadataIndexPath();
    if (fs.existsSync(metaPath)) {
      const content = fs.readFileSync(metaPath, 'utf8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.warn('[DownloadService] readDownloadedIndex error:', err);
  }
  return {};
}

export function writeDownloadedIndex(
  data: Record<string, { track: TrackMetadata; filePath: string; format: DownloadFormat; downloadedAt: number }>
): void {
  try {
    const metaPath = getMetadataIndexPath();
    const dir = path.dirname(metaPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(metaPath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.warn('[DownloadService] writeDownloadedIndex error:', err);
  }
}

export function removeDownloadedTrack(
  track: TrackMetadata,
  downloadsPath: string
): { removed: boolean; filePath?: string } {
  let removed = false;
  let targetPath: string | undefined;

  const status = checkTrackDownloaded(track, downloadsPath);
  if (status.downloaded && status.filePath && fs.existsSync(status.filePath)) {
    try {
      fs.unlinkSync(status.filePath);
      targetPath = status.filePath;
      removed = true;
    } catch (err) {
      console.warn('[DownloadService] Failed to unlink file:', status.filePath, err);
    }
  }

  // Also check direct index
  const index = readDownloadedIndex();
  if (index[track.id]) {
    const idxPath = index[track.id].filePath;
    if (idxPath && fs.existsSync(idxPath)) {
      try {
        fs.unlinkSync(idxPath);
        targetPath = idxPath;
        removed = true;
      } catch {}
    }
    delete index[track.id];
    writeDownloadedIndex(index);
  }

  return { removed, filePath: targetPath };
}

export function getDownloadedTracks(downloadsPath: string): TrackMetadata[] {
  const index = readDownloadedIndex();
  const validTracks: TrackMetadata[] = [];
  let indexModified = false;

  for (const [id, item] of Object.entries(index)) {
    if (item.filePath && fs.existsSync(item.filePath)) {
      validTracks.push(item.track);
    } else {
      delete index[id];
      indexModified = true;
    }
  }

  if (indexModified) {
    writeDownloadedIndex(index);
  }

  return validTracks;
}

export default {
  downloadTrack,
  checkTrackDownloaded,
  removeDownloadedTrack,
  getDownloadedTracks,
  getExpectedFilename,
  sanitizeFilename,
  cancelActiveDownload,
  isDownloadActive,
};
