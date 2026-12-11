import { app, BrowserWindow, ipcMain, globalShortcut, session, Tray, Menu, nativeImage, dialog, shell, protocol, net } from 'electron';
import path from 'path';
import fs from 'fs';
import dns from 'dns';
import { Readable } from 'stream';
import { exec } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {}
import ytResolver from './services/ytResolver.js';
import scResolver from './services/scResolver.js';
import searchService from './services/searchService.js';
import downloadService, { DownloadFormat, TrackMetadata } from './services/downloadService.js';
import { DownloadQueueManager } from './services/downloadQueue.js';
import localScanner from './services/localScanner.js';
import { cleanArtistAndTitle } from './services/trackParser.js';
import spotifyService from './services/spotifyService.js';
import authService from './services/authService.js';
import cloudSyncService from './services/cloudSyncService.js';
import updateService from './services/updateService.js';
import discordRpc from './services/discordRpcService.js';
import obsOverlayService from './services/obsOverlayService.js';
import { LRUCache } from './services/lruCache.js';
import { getCachedCover, getCoverCacheStats, clearCoverCache } from './services/coverCacheService.js';
import subgenreService from './services/subgenreService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.name = 'Otofy';
if (process.platform === 'win32') {
  app.setAppUserModelId('com.otofy.desktop');
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

// App persistent configuration (hardware acceleration, close to tray, downloads)
const configPath = path.join(app.getPath('userData'), 'otofy-config.json');

interface AppConfig {
  hardwareAcceleration?: boolean;
  closeToTray?: boolean;
  downloadsPath?: string;
  autoLaunch?: 'no' | 'yes' | 'minimized';
}

function loadAppConfig(): AppConfig {
  const defaults: AppConfig = { hardwareAcceleration: true, closeToTray: true, autoLaunch: 'yes' };
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return {
        ...defaults,
        ...parsed,
      };
    }
  } catch {}
  return defaults;
}

function saveAppConfig(cfg: Partial<AppConfig>) {
  try {
    const current = loadAppConfig();
    const updated = { ...current, ...cfg };
    fs.writeFileSync(configPath, JSON.stringify(updated, null, 2), 'utf8');
  } catch (err) {
    console.warn('Failed to save otofy-config.json:', err);
  }
}

const initialConfig = loadAppConfig();
let closeToTray = initialConfig.closeToTray ?? true;

function getDefaultDownloadsPath(): string {
  const cfg = loadAppConfig();
  if (cfg.downloadsPath && fs.existsSync(cfg.downloadsPath)) {
    return cfg.downloadsPath;
  }
  const defaultPath = path.join(app.getPath('userData'), 'Downloads');
  if (!fs.existsSync(defaultPath)) {
    try {
      fs.mkdirSync(defaultPath, { recursive: true });
    } catch {}
  }
  return defaultPath;
}

const downloadQueue = new DownloadQueueManager(getDefaultDownloadsPath());

// Apply hardware acceleration flag before app is ready
if (initialConfig.hardwareAcceleration === false) {
  app.disableHardwareAcceleration();
}

// Prevent black screen during Discord/OBS window streaming
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Enable native Windows System Media Transport Controls (SMTC) & hardware media keys
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');

// Register custom protocol for local audio streaming with Range support & Web Audio API graph
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'atom',
    privileges: {
      standard: true,
      secure: true,
      bypassCSP: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
  {
    scheme: 'otofy-art',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

function createTray() {
  if (tray) return;
  try {
    const iconPath = path.join(__dirname, '../public/icon.png');
    let icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
      icon = nativeImage.createFromPath(path.join(process.cwd(), 'public/icon.png'));
    }
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip('Otofy Music');

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Open Otofy',
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      { type: 'separator' },
      {
        label: 'Play / Pause',
        click: () => {
          mainWindow?.webContents.send('player:toggle-play');
          mainWindow?.webContents.send('media-key', 'play-pause');
        },
      },
      {
        label: 'Next Track',
        click: () => {
          mainWindow?.webContents.send('player:next');
          mainWindow?.webContents.send('media-key', 'next');
        },
      },
      {
        label: 'Previous Track',
        click: () => {
          mainWindow?.webContents.send('player:prev');
          mainWindow?.webContents.send('media-key', 'prev');
        },
      },
      { type: 'separator' },
      {
        label: 'Quit Otofy',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    tray.setContextMenu(contextMenu);
    tray.on('double-click', () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (err) {
    console.warn('Failed to create system tray:', err);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Otofy',
    icon: path.join(__dirname, '../public/icon.png'),
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
    titleBarStyle: 'hidden',
    frame: false,
    transparent: false,
    paintWhenInitiallyHidden: false,
    backgroundColor: '#142347',
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:state-change', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:state-change', false);
  });

  mainWindow.on('show', () => {
    mainWindow?.webContents.send('window:visibility-change', true);
  });

  mainWindow.on('restore', () => {
    mainWindow?.webContents.send('window:visibility-change', true);
  });

  mainWindow.on('hide', () => {
    mainWindow?.webContents.send('window:visibility-change', false);
  });

  mainWindow.on('minimize', () => {
    mainWindow?.webContents.send('window:visibility-change', false);
  });

  mainWindow.on('focus', () => {
    mainWindow?.webContents.send('window:focus-change', true);
  });

  mainWindow.on('blur', () => {
    mainWindow?.webContents.send('window:focus-change', false);
  });

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('close', (event) => {
    if (!isQuitting && closeToTray) {
      event.preventDefault();
      mainWindow?.hide();
      return;
    }
  });

  const isAutoStart =
    process.argv.includes('--autostart') ||
    process.argv.includes('--hidden') ||
    Boolean(app.getLoginItemSettings?.().wasOpenedAsHidden);

  const shouldStartMinimized = initialConfig.autoLaunch === 'minimized' && isAutoStart;
  if (shouldStartMinimized) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }

  mainWindow.on('closed', () => {
    downloadQueue.setSender(null);
    mainWindow = null;
  });

  downloadQueue.setSender(mainWindow.webContents);
}

// Bounded LRU IPC Cache with 30-minute TTL
const IPC_CACHE = new LRUCache<any>({
  maxEntries: 100,
  defaultTtlMs: 30 * 60 * 1000,
});

function getIpcCache<T>(key: string): T | null {
  const item = IPC_CACHE.get(key);
  return item !== undefined ? (item as T) : null;
}

function setIpcCache<T>(key: string, data: T): void {
  IPC_CACHE.set(key, data);
}

ipcMain.handle(
  'music:resolve-stream',
  async (
    _event,
    { trackId, source, title, artist, excludeIds, durationSec, forceRefresh }: { trackId: string; source: string; title?: string; artist?: string; excludeIds?: string[]; durationSec?: number; forceRefresh?: boolean }
  ) => {
    const normalizedSource = source?.toUpperCase();
    if (normalizedSource === 'YT' || source?.toLowerCase() === 'youtube') {
      return await ytResolver.resolve(trackId, title, artist, undefined, excludeIds, durationSec, Boolean(forceRefresh));
    }
    if (normalizedSource === 'SC' || source?.toLowerCase() === 'soundcloud') {
      return await scResolver.resolve(trackId, false, Boolean(forceRefresh));
    }
    throw new Error(`Unsupported music source: ${source}`);
  }
);

import innertubeService from './services/innertubeService.js';

ipcMain.handle(
  'music:search',
  async (
    _event,
    { query, source, filterMode }: { query: string; source?: 'YT' | 'SC' | 'ALL'; filterMode?: 'clean' | 'raw' }
  ) => {
    return await searchService.searchAll(query, source, filterMode);
  }
);

ipcMain.handle('music:search-playlists', async (_event, { query, source }: { query: string; source?: 'YT' | 'SC' | 'ALL' }) => {
  return await searchService.searchPlaylists(query, source);
});

ipcMain.handle('discord:update-presence', async (_event, payload: any) => {
  discordRpc.updatePresence(payload);
  obsOverlayService.updateState(payload);
  return true;
});

ipcMain.handle('discord:clear-presence', async () => {
  discordRpc.clearPresence();
  obsOverlayService.updateState({ isPlaying: false });
  return true;
});

ipcMain.handle('obs:update-state', async (_event, payload: any) => {
  obsOverlayService.updateState(payload);
  return true;
});

ipcMain.on('obs:spectrum', (_event, bars: number[]) => {
  obsOverlayService.broadcastSpectrum(bars);
});

ipcMain.handle('obs:set-enabled', async (_event, { enabled }: { enabled: boolean }) => {
  if (enabled) {
    obsOverlayService.start();
  } else {
    obsOverlayService.stop();
  }
  return true;
});

ipcMain.handle('obs:get-status', async () => {
  return {
    enabled: obsOverlayService.isRunning(),
    port: 19847,
    url: 'http://localhost:19847',
    clientsCount: obsOverlayService.getClientsCount(),
  };
});

ipcMain.handle('music:get-playlist-tracks', async (_event, { id, source }: { id: string; source: 'YT' | 'SC' }) => {
  if (source === 'SC') {
    return await scResolver.getAlbum(id);
  }
  return await innertubeService.getPlaylistTracks(id);
});

ipcMain.handle('music:get-artist-details', async (_event, { artistName, source, browseId }: { artistName: string; source?: 'YT' | 'SC'; browseId?: string }) => {
  const cleanBrowseId = (browseId || '').trim();
  const cleanName = (artistName || '').trim();
  const isDirectScUrl = cleanBrowseId.startsWith('http') && cleanBrowseId.includes('soundcloud.com');
  const ytTarget = cleanBrowseId.startsWith('UC') ? cleanBrowseId : (cleanName || cleanBrowseId);
  const cacheKey = `artist:${(ytTarget || cleanBrowseId).toLowerCase()}:${cleanName.toLowerCase()}`;
  const cached = getIpcCache(cacheKey);
  if (cached) return cached;

  if (isDirectScUrl && !cleanName) {
    const res = await scResolver.getArtistDetails(cleanBrowseId);
    if (res) setIpcCache(cacheKey, res);
    return res;
  }

  try {
    const ytDetails = await innertubeService.getArtist(ytTarget, cleanName || undefined);
    if (ytDetails && (ytDetails.topTracks.length > 0 || ytDetails.albums.length > 0 || ytDetails.singles.length > 0)) {
      if (!ytDetails.avatarUrl && ytDetails.topTracks.length > 0) {
        ytDetails.avatarUrl = ytDetails.topTracks[0].artworkUrl;
      }
      setIpcCache(cacheKey, ytDetails);
      return ytDetails;
    }
  } catch (err) {
    console.warn('[main] innertube getArtist failed, falling back to soundcloud:', err);
  }

  const scTarget = isDirectScUrl ? cleanBrowseId : (cleanName || cleanBrowseId);
  const fallback = await scResolver.getArtistDetails(scTarget);
  if (fallback) setIpcCache(cacheKey, fallback);
  return fallback;
});

ipcMain.handle('music:get-album', async (_event, { browseId, source }: { browseId: string; source?: 'YT' | 'SC' }) => {
  const cacheKey = `album:${browseId}:${source || 'ALL'}`;
  const cached = getIpcCache(cacheKey);
  if (cached) return cached;

  if (source === 'SC' || /^\d+$/.test(browseId)) {
    const res = await scResolver.getAlbum(browseId);
    if (res) setIpcCache(cacheKey, res);
    return res;
  }
  try {
    const ytAlbum = await innertubeService.getAlbum(browseId);
    if (ytAlbum) {
      setIpcCache(cacheKey, ytAlbum);
      return ytAlbum;
    }
  } catch (e) {
    // fallback
  }
  const fallback = await scResolver.getAlbum(browseId);
  if (fallback) setIpcCache(cacheKey, fallback);
  return fallback;
});

ipcMain.handle('music:get-artist-full-tracks', async (_event, { channelId, artistName }: { channelId: string; artistName?: string }) => {
  try {
    return await innertubeService.getArtistFullTracks(channelId, artistName);
  } catch (err) {
    console.error('[IPC music:get-artist-full-tracks] error:', err);
    return [];
  }
});

ipcMain.handle('music:get-lyrics', async (_event, { videoId }: { videoId: string }) => {
  const cacheKey = `lyrics:${videoId}`;
  const cached = getIpcCache(cacheKey);
  if (cached) return cached;

  const lyrics = await innertubeService.getLyrics(videoId);
  if (lyrics) setIpcCache(cacheKey, lyrics);
  return lyrics;
});

ipcMain.handle(
  'music:analyze-tracks-popularity',
  async (_event, tracks: Array<{ id: string; sourceId?: string; source?: 'YT' | 'SC' }>) => {
    if (!Array.isArray(tracks) || tracks.length === 0) return {};
    const ytTracks = tracks.filter((t) => (t.source || 'YT') === 'YT');
    const scTracks = tracks.filter((t) => t.source === 'SC');

    const [ytRes, scRes] = await Promise.allSettled([
      ytTracks.length > 0 ? innertubeService.getTracksPopularity(ytTracks) : Promise.resolve({}),
      scTracks.length > 0 ? scResolver.getTracksPopularity(scTracks) : Promise.resolve({}),
    ]);

    const result: Record<string, number> = {
      ...(ytRes.status === 'fulfilled' ? ytRes.value : {}),
      ...(scRes.status === 'fulfilled' ? scRes.value : {}),
    };
    return result;
  }
);

ipcMain.handle('app:open-external', async (_event, url: string) => {
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('music:get-genre-tracks', async (_event, { query }: { query: string }) => {
  const cacheKey = `genre:${query.toLowerCase().trim()}`;
  const cached = getIpcCache(cacheKey);
  if (cached) return cached;

  try {
    // 1. Try official YouTube Music playlist curation via InnerTube
    const ytTracks = await innertubeService.getGenreTracks(query);
    if (ytTracks && ytTracks.length >= 35) {
      setIpcCache(cacheKey, ytTracks);
      return ytTracks;
    }

    // 2. Supplement or fallback via SoundCloud full tracks if fewer tracks returned
    try {
      const scTracks = await scResolver.getGenreTracks(query);
      const existingTitles = new Set(ytTracks.map((t) => t.title.toLowerCase()));
      for (const st of scTracks) {
        if (!existingTitles.has(st.title.toLowerCase()) && st.durationSec > 45) {
          ytTracks.push({
            id: `sc-${st.id}`,
            title: st.title,
            artist: st.artist,
            album: st.album || query,
            duration: st.duration,
            durationSec: st.durationSec,
            source: 'SC',
            sourceLabel: 'SoundCloud',
            artworkUrl: st.artworkUrl,
            sourceId: st.sourceId,
          } as any);
          existingTitles.add(st.title.toLowerCase());
          if (ytTracks.length >= 50) break;
        }
      }
    } catch (scErr) {
      console.warn('[main] scResolver getGenreTracks fallback error:', scErr);
    }

    if (ytTracks && ytTracks.length > 0) {
      setIpcCache(cacheKey, ytTracks);
    }
    return ytTracks;
  } catch (err) {
    console.warn('[main] getGenreTracks error:', err);
    return [];
  }
});

ipcMain.handle(
  'music:get-subgenre-content',
  async (_event, { title, queries }: { title: string; queries: string[] }) => {
    try {
      return await subgenreService.getSubgenreContent(title, queries);
    } catch (err) {
      console.warn('[main] getSubgenreContent error:', err);
      return { tracks: [], playlists: [] };
    }
  }
);

ipcMain.handle('music:get-moods-and-genres', async (_event, args?: { lang?: string }) => {
  const lang = args?.lang || 'en';
  const cacheKey = `innertube_moods_and_genres_${lang}`;
  const cached = getIpcCache(cacheKey);
  if (cached) return cached;

  try {
    const sections = await innertubeService.getMoodsAndGenres(lang);
    if (sections && sections.length > 0) {
      setIpcCache(cacheKey, sections);
    }
    return sections;
  } catch (err) {
    console.warn('[main] getMoodsAndGenres error:', err);
    return [];
  }
});

ipcMain.handle('music:search-artists', async (_event, { query }: { query: string }) => {
  try {
    return await innertubeService.searchArtists(query);
  } catch (err) {
    console.warn('[main] searchArtists error:', err);
    return [];
  }
});

ipcMain.handle(
  'music:get-related-tracks',
  async (
    _event,
    {
      trackId,
      source,
      artist,
      title,
    }: { trackId: string; source: 'YT' | 'SC'; artist?: string; title?: string }
  ) => {
    const cacheKey = `related:${source}:${trackId}`;
    const cached = getIpcCache(cacheKey);
    if (cached) return cached;

    try {
      let results: any[] = [];
      if (source === 'SC') {
        results = await scResolver.getRelatedTracks(trackId);
        // Fallback if related returned empty
        if (results.length === 0 && (artist || title)) {
          results = await scResolver.getGenreTracks(artist || title || 'electronic');
        }
      } else {
        results = await innertubeService.getRelatedTracks(trackId, artist, title);
        // Fallback if related returned empty
        if (results.length === 0 && (artist || title)) {
          results = await innertubeService.getGenreTracks(`${artist || title} radio`);
        }
      }

      if (results && results.length > 0) {
        setIpcCache(cacheKey, results);
      }
      return results;
    } catch (err) {
      console.warn('[main] getRelatedTracks error:', err);
      return [];
    }
  }
);

ipcMain.handle('music:import-remote-playlist', async (_event, { source, url }: { source: string; url: string }) => {
  try {
    if (source === 'SC' || url.includes('soundcloud.com')) {
      const clientId = await scResolver.getClientId();
      const resolveRes = await fetch(
        `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(url)}&client_id=${clientId}`
      );
      if (!resolveRes.ok) throw new Error(`Failed to resolve SoundCloud playlist: ${resolveRes.statusText}`);
      const data: any = await resolveRes.json();

      let rawTracks: any[] = data.tracks || (data.kind === 'track' ? [data] : []);

      // SoundCloud only returns full track details for the first ~5 tracks in a set; the remaining are stubs
      const stubIds = rawTracks
        .filter((t: any) => t && t.id && (!t.title || typeof t.title !== 'string' || !t.duration))
        .map((t: any) => String(t.id));

      if (stubIds.length > 0) {
        try {
          const resolvedTrackMap = new Map<string, any>();
          for (let i = 0; i < stubIds.length; i += 50) {
            if (i > 0) {
              await new Promise((res) => setTimeout(res, 150));
            }
            const chunk = stubIds.slice(i, i + 50);
            const tracksRes = await fetch(
              `https://api-v2.soundcloud.com/tracks?ids=${chunk.join('%2C')}&client_id=${clientId}`
            );
            if (tracksRes.ok) {
              const list: any[] = await tracksRes.json();
              for (const rt of list) {
                if (rt && rt.id) {
                  resolvedTrackMap.set(String(rt.id), rt);
                }
              }
            }
          }
          rawTracks = rawTracks.map((t: any) => {
            if (t && t.id && resolvedTrackMap.has(String(t.id))) {
              return { ...t, ...resolvedTrackMap.get(String(t.id)) };
            }
            return t;
          });
        } catch (stubErr) {
          console.warn('[main] Failed to resolve SoundCloud stub tracks:', stubErr);
        }
      }

      const playlistArt = (data.artwork_url || (rawTracks[0]?.artwork_url) || '').replace('-large.', '-t500x500.');

      const validTracks = rawTracks.filter((t: any) => {
        if (!t || !t.id) return false;
        if (t.policy === 'SNIP' || t.snipped === true) return false;
        return true;
      });

      const tracks = validTracks.map((t: any) => {
        const durSec = Math.round((t.duration || 0) / 1000);
        
        // Exact SoundCloud metadata preservation
        const title = (t.title || 'Untitled').trim();
        const artist = (t.user?.username || t.publisher_metadata?.artist || data.user?.username || 'SoundCloud Artist').trim();

        // Artwork resolution with user avatar and playlist fallback
        let rawArt = t.artwork_url || t.user?.avatar_url || data.artwork_url || '';
        if (rawArt) {
          rawArt = rawArt.replace('-large.', '-t500x500.');
        }
        const artworkUrl = rawArt || playlistArt || undefined;

        return {
          id: String(t.id),
          title,
          artist,
          album: data.title || '',
          duration: scResolver.formatDuration(durSec),
          durationSec: durSec,
          source: 'SC',
          sourceLabel: 'SoundCloud',
          artworkUrl,
          sourceId: String(t.id),
        };
      });

      return {
        title: data.title || 'SoundCloud Playlist',
        author: data.user?.username || 'SoundCloud',
        artworkUrl: playlistArt,
        tracks,
      };
    } else {
      // YouTube Playlist with continuation pagination
      const listMatch = url.match(/[?&]list=([a-zA-Z0-9_-]+)/);
      const playlistId = listMatch ? listMatch[1] : url.trim();
      const cleanPlId = playlistId.replace(/^VL/, '');
      const ytResult = await innertubeService.getPlaylistTracks(cleanPlId);
      return {
        title: ytResult.title || 'YouTube Music Playlist',
        author: ytResult.author || 'YouTube Music',
        artworkUrl: ytResult.artworkUrl,
        tracks: ytResult.tracks,
      };
    }
  } catch (err: any) {
    console.error('Error importing remote playlist:', err);
    return { title: 'Imported Playlist', author: 'Unknown', tracks: [], error: err.message };
  }
});

ipcMain.handle('spotify:inspect-playlist', async (_event, { url }: { url: string }) => {
  return await spotifyService.inspectSpotifyPlaylist(url);
});

ipcMain.handle('spotify:import-and-match', async (event, { tracks, playlistTitle }: { tracks: any[]; playlistTitle: string }) => {
  return await spotifyService.matchSpotifyTracks(tracks, playlistTitle, (progress) => {
    try {
      event.sender.send('spotify:import-progress', progress);
    } catch {}
  });
});

ipcMain.handle('auth:login', async (_event, { platform }: { platform: 'youtube' | 'soundcloud' }) => {
  return new Promise((resolve) => {
    const authWin = new BrowserWindow({
      width: 560,
      height: 720,
      title: platform === 'youtube' ? 'Sign in with Google' : 'Sign in to SoundCloud',
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    // Set clean standard Chrome User-Agent matching current Chromium engine to prevent bot flags
    const rawUA = session.defaultSession.getUserAgent();
    const cleanUA = rawUA.replace(/Electron\/\S+\s?/, '').replace(/Otofy\/\S+\s?/, '');
    authWin.webContents.setUserAgent(cleanUA);

    const targetUrl =
      platform === 'youtube'
        ? 'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F'
        : 'https://soundcloud.com/signin';

    authWin.loadURL(targetUrl);

    let loggedIn = false;

    const checkInterval = setInterval(async () => {
      try {
        if (authWin.isDestroyed()) {
          clearInterval(checkInterval);
          return;
        }

        const cookies = await session.defaultSession.cookies.get({});
        if (platform === 'youtube') {
          const hasYtCookie = cookies.some(
            (c) => c.name === 'SAPISID' || c.name === 'SID' || c.name === 'LOGIN_INFO'
          );
          const currentUrl = authWin.webContents.getURL();

          // If Google redirects to account management after login, forward directly to YouTube Music
          if (currentUrl.includes('myaccount.google.com')) {
            authWin.loadURL('https://music.youtube.com/');
            return;
          }

          const isAtMusic =
            currentUrl.includes('music.youtube.com') &&
            !currentUrl.includes('ServiceLogin') &&
            !currentUrl.includes('accounts.google.com');

          const isAtYoutube =
            currentUrl.includes('youtube.com') &&
            !currentUrl.includes('accounts.youtube.com/accounts/SetSID') &&
            !currentUrl.includes('ServiceLogin') &&
            !currentUrl.includes('accounts.google.com');

          if (hasYtCookie && (isAtMusic || isAtYoutube)) {
            loggedIn = true;
            clearInterval(checkInterval);

            // Deduplicate cookies prioritizing youtube.com domain values
            const cookieMap = new Map<string, string>();
            for (const c of cookies) {
              if (c.domain?.includes('google.com') && !c.domain?.includes('youtube.com')) {
                cookieMap.set(c.name, c.value);
              }
            }
            for (const c of cookies) {
              if (c.domain?.includes('youtube.com')) {
                cookieMap.set(c.name, c.value);
              }
            }

            const ytCookies = Array.from(cookieMap.entries())
              .map(([name, value]) => `${name}=${value}`)
              .join('; ');

            authService.setYoutubeAuth(ytCookies, 'Google Account');
            ytResolver.resetClients();
            innertubeService.resetInnertubeInstance();
            mainWindow?.webContents.send('auth:session-updated', { platform: 'youtube', connected: true });

            authWin.close();
            resolve({ success: true, username: 'Google Account' });
          }
        } else {
          const oauthCookie = cookies.find((c) => c.name === 'oauth_token');
          const currentUrl = authWin.webContents.getURL();
          if (
            oauthCookie ||
            (currentUrl.includes('soundcloud.com/') && !currentUrl.includes('/signin'))
          ) {
            loggedIn = true;
            clearInterval(checkInterval);

            const scCookies = cookies
              .filter((c) => c.domain?.includes('soundcloud.com'))
              .map((c) => `${c.name}=${c.value}`)
              .join('; ');

            let username = 'SoundCloud User';
            if (oauthCookie?.value) {
              try {
                const uRes = await fetch('https://api-v2.soundcloud.com/me?client_id=y7xP5e50k2cT7Uo3n30zG6jPffV4d00B', {
                  headers: { Authorization: `OAuth ${oauthCookie.value}` },
                });
                if (uRes.ok) {
                  const uData = await uRes.json();
                  if (uData.username) username = uData.username;
                }
              } catch {}
            }

            authService.setSoundcloudAuth(scCookies, oauthCookie?.value, username);
            mainWindow?.webContents.send('auth:session-updated', { platform: 'soundcloud', connected: true });

            authWin.close();
            resolve({ success: true, username });
          }
        }
      } catch (err) {
        // continue polling
      }
    }, 1000);

    authWin.on('closed', () => {
      clearInterval(checkInterval);
      if (!loggedIn) {
        resolve({ success: false, error: 'Authorization window closed by user.' });
      }
    });
  });
});

ipcMain.handle('auth:logout', async (_event, { platform }: { platform: 'youtube' | 'soundcloud' }) => {
  authService.clearAuth(platform);
  if (platform === 'youtube') {
    ytResolver.resetClients();
    innertubeService.resetInnertubeInstance();
  }
  mainWindow?.webContents.send('auth:session-updated', { platform, connected: false });
  return { success: true };
});

ipcMain.handle('auth:get-status', async () => {
  return authService.getAccountStatus();
});

ipcMain.handle('auth:sync-library', async (event, { platform }: { platform: 'youtube' | 'soundcloud' }) => {
  return await cloudSyncService.sync(platform, event.sender);
});

ipcMain.handle(
  'cloud:add-track-to-playlist',
  async (
    _event,
    {
      platform,
      playlistId,
      track,
    }: {
      platform: 'youtube' | 'soundcloud';
      playlistId: string;
      track: { id: string; sourceId?: string; title?: string; artist?: string; source?: string };
    }
  ) => {
    return await cloudSyncService.addTrackToCloudPlaylist(platform, playlistId, track);
  }
);

ipcMain.handle(
  'cloud:remove-track-from-playlist',
  async (
    _event,
    {
      platform,
      playlistId,
      trackId,
      sourceId,
    }: {
      platform: 'youtube' | 'soundcloud';
      playlistId: string;
      trackId: string;
      sourceId?: string;
    }
  ) => {
    return await cloudSyncService.removeTrackFromCloudPlaylist(platform, playlistId, trackId, sourceId);
  }
);

// GitHub Release Updater IPC Channels
ipcMain.handle('app:get-version', () => {
  return app.getVersion();
});

ipcMain.handle('updater:check-for-updates', async () => {
  return await updateService.checkForUpdates();
});

ipcMain.handle('updater:download-and-install', async (event) => {
  return await updateService.downloadAndInstall(event.sender);
});

ipcMain.handle('updater:cancel-download', () => {
  updateService.cancelDownload();
  return { success: true };
});

ipcMain.handle('window:is-maximized', () => {
  return mainWindow?.isMaximized() ?? false;
});

ipcMain.handle('window:control', (_event, action: 'minimize' | 'maximize' | 'close') => {
  if (!mainWindow) return;
  if (action === 'minimize') {
    mainWindow.minimize();
  } else if (action === 'maximize') {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  } else if (action === 'close') {
    if (closeToTray) {
      mainWindow.hide();
    } else {
      mainWindow.close();
    }
  }
});

ipcMain.handle('window:expand-for-lyrics', (_event, { targetWidth = 1150 }: { targetWidth?: number } = {}) => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) return true;
  const bounds = mainWindow.getBounds();
  if (bounds.width < targetWidth) {
    mainWindow.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: targetWidth,
      height: bounds.height,
    });
  }
  return true;
});

ipcMain.handle('app:quit', () => {
  isQuitting = true;
  app.quit();
});

ipcMain.handle('app:relaunch', () => {
  isQuitting = true;
  app.relaunch();
  app.exit(0);
});

ipcMain.handle('app:get-config', () => {
  return loadAppConfig();
});

ipcMain.handle('app:set-autolaunch', (_event, mode: 'no' | 'yes' | 'minimized') => {
  saveAppConfig({ autoLaunch: mode });
  const openAtLogin = mode !== 'no';
  const openAsHidden = mode === 'minimized';
  try {
    app.setLoginItemSettings({
      openAtLogin,
      openAsHidden,
      path: process.execPath,
      args: openAsHidden ? ['--autostart', '--hidden', '--minimized'] : openAtLogin ? ['--autostart'] : [],
    });
  } catch (err) {
    console.warn('Failed to set login item settings:', err);
  }
  return true;
});

ipcMain.handle('app:set-close-to-tray', (_event, enabled: boolean) => {
  closeToTray = enabled;
  saveAppConfig({ closeToTray: enabled });
  if (enabled) {
    createTray();
  }
  return true;
});

ipcMain.handle('app:set-hardware-acceleration', (_event, enabled: boolean) => {
  saveAppConfig({ hardwareAcceleration: enabled });
  return true;
});

async function getDirectorySizeAsync(dirPath: string): Promise<number> {
  let size = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        size += await getDirectorySizeAsync(fullPath);
      } else if (entry.isFile()) {
        try {
          const st = await fs.promises.stat(fullPath);
          size += st.size;
        } catch {}
      }
    }
  } catch {}
  return size;
}

ipcMain.handle('app:get-cache-size', async () => {
  try {
    const userData = app.getPath('userData');
    const cacheDir = path.join(userData, 'Cache');
    const codeCacheDir = path.join(userData, 'Code Cache');
    const [cBytes, ccBytes] = await Promise.all([
      getDirectorySizeAsync(cacheDir),
      getDirectorySizeAsync(codeCacheDir),
    ]);
    const totalBytes = cBytes + ccBytes;
    const mb = (totalBytes / (1024 * 1024)).toFixed(1);
    return { bytes: totalBytes, formatted: `${mb} MB` };
  } catch {
    return { bytes: 0, formatted: '0 MB' };
  }
});

ipcMain.handle('app:clear-cache', async () => {
  try {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearStorageData({
      storages: ['cachestorage', 'shadercache', 'serviceworkers'],
    });
    return true;
  } catch (err) {
    console.warn('Failed to clear cache:', err);
    return false;
  }
});

ipcMain.handle('cache:getCoverStats', async () => {
  try {
    return await getCoverCacheStats();
  } catch {
    return {
      diskBytes: 0,
      diskFiles: 0,
      ramBytes: 0,
      ramEntries: 0,
      maxRamBytes: 25 * 1024 * 1024,
      maxDiskBytes: 300 * 1024 * 1024,
    };
  }
});

ipcMain.handle('cache:clearCovers', async () => {
  try {
    return await clearCoverCache();
  } catch {
    return { clearedFiles: 0, freedBytes: 0 };
  }
});

ipcMain.handle('storage:get-downloads-path', () => {
  return getDefaultDownloadsPath();
});

ipcMain.handle('storage:select-downloads-folder', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Downloads Folder',
    defaultPath: getDefaultDownloadsPath(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (!res.canceled && res.filePaths.length > 0) {
    const selected = res.filePaths[0];
    saveAppConfig({ downloadsPath: selected });
    downloadQueue.setDownloadsPath(selected);
    return selected;
  }
  return null;
});

ipcMain.handle('storage:open-folder', async (_event, folderPath?: string) => {
  const target = folderPath || getDefaultDownloadsPath();
  try {
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    await shell.openPath(target);
    return true;
  } catch (err) {
    console.warn('Failed to open folder:', target, err);
    return false;
  }
});

ipcMain.handle('backup:save-file', async (_event, defaultFilename: string, content: string) => {
  if (!mainWindow) return null;
  try {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Otofy Export (.oto)',
      defaultPath: defaultFilename || 'Otofy-Export.oto',
      filters: [
        { name: 'Otofy Export (.oto)', extensions: ['oto'] },
      ],
    });
    if (!res.canceled && res.filePath) {
      await fs.promises.writeFile(res.filePath, content, 'utf-8');
      return res.filePath;
    }
  } catch (err) {
    console.error('Failed to save export file:', err);
  }
  return null;
});

ipcMain.handle('backup:open-file', async () => {
  if (!mainWindow) return null;
  try {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Otofy Import (.oto)',
      properties: ['openFile'],
      filters: [
        { name: 'Otofy Export (.oto, .json)', extensions: ['oto', 'json'] },
      ],
    });
    if (!res.canceled && res.filePaths.length > 0) {
      const filePath = res.filePaths[0];
      const content = await fs.promises.readFile(filePath, 'utf-8');
      const filename = path.basename(filePath);
      return { filename, content };
    }
  } catch (err) {
    console.error('Failed to open export file:', err);
  }
  return null;
});

// Download IPC Handlers
ipcMain.handle(
  'download:track',
  async (event, { track, format }: { track: TrackMetadata; format?: DownloadFormat }) => {
    downloadQueue.setSender(event.sender);
    downloadQueue.enqueueTrack(track, format || 'mp3');
    return { started: true };
  }
);

ipcMain.handle(
  'download:batch',
  async (
    event,
    {
      tracks,
      format,
      playlistTitle,
    }: { tracks: TrackMetadata[]; format?: DownloadFormat; playlistTitle?: string }
  ) => {
    downloadQueue.setSender(event.sender);
    downloadQueue.enqueueBatch(tracks, format || 'mp3', playlistTitle || 'Playlist');
    return { started: true };
  }
);

ipcMain.handle('download:pause-track', async (_event, { trackId }: { trackId: string }) => {
  downloadQueue.pauseTrack(trackId);
  return { success: true };
});

ipcMain.handle('download:resume-track', async (_event, { trackId }: { trackId: string }) => {
  downloadQueue.resumeTrack(trackId);
  return { success: true };
});

ipcMain.handle('download:cancel-track', async (_event, { trackId }: { trackId: string }) => {
  downloadQueue.cancelTrack(trackId);
  return { success: true };
});

ipcMain.handle('download:pause-all', async () => {
  downloadQueue.pauseAll();
  return { success: true };
});

ipcMain.handle('download:resume-all', async () => {
  downloadQueue.resumeAll();
  return { success: true };
});

ipcMain.handle('download:cancel-all', async () => {
  downloadQueue.cancelAll();
  return { success: true };
});

ipcMain.handle('download:scan-local-files', async () => {
  const downloadsPath = getDefaultDownloadsPath();
  return await localScanner.scanLocalFiles(downloadsPath);
});

ipcMain.handle('download:check-status', async (_event, { tracks }: { tracks: TrackMetadata[] }) => {
  const downloadsPath = getDefaultDownloadsPath();
  const results: Record<string, { downloaded: boolean; format?: DownloadFormat; filePath?: string }> = {};

  if (!tracks || !Array.isArray(tracks)) return results;

  for (const track of tracks) {
    results[track.id] = downloadService.checkTrackDownloaded(track, downloadsPath);
  }
  return results;
});

ipcMain.handle(
  'download:show-in-folder',
  async (_event, payload: { filePath?: string; track?: TrackMetadata }) => {
    const downloadsPath = getDefaultDownloadsPath();
    let targetPath = payload?.filePath;

    if (!targetPath && payload?.track) {
      const status = downloadService.checkTrackDownloaded(payload.track, downloadsPath);
      if (status.downloaded && status.filePath) {
        targetPath = status.filePath;
      } else {
        const expectedMp3 = path.join(downloadsPath, downloadService.getExpectedFilename(payload.track, 'mp3'));
        try {
          await fs.promises.access(expectedMp3);
          targetPath = expectedMp3;
        } catch {}
        if (!targetPath) {
          const expectedFlac = path.join(downloadsPath, downloadService.getExpectedFilename(payload.track, 'flac'));
          try {
            await fs.promises.access(expectedFlac);
            targetPath = expectedFlac;
          } catch {}
        }
      }
    }

    let targetExists = false;
    if (targetPath) {
      try {
        await fs.promises.access(targetPath);
        targetExists = true;
      } catch {}
    }
    if (targetPath && targetExists) {
      shell.showItemInFolder(path.resolve(targetPath));
      return { success: true, filePath: targetPath };
    }

    return { success: false, notFound: true };
  }
);

ipcMain.handle('download:remove-track', async (_event, { track }: { track: TrackMetadata }) => {
  const downloadsPath = getDefaultDownloadsPath();
  return downloadService.removeDownloadedTrack(track, downloadsPath);
});

ipcMain.handle('download:get-tracks', async () => {
  const downloadsPath = getDefaultDownloadsPath();
  return downloadService.getDownloadedTracks(downloadsPath);
});

let cachedUserProfile: { username: string; avatarUrl: string | null } | null = null;

ipcMain.handle('app:get-user-profile', async () => {
  if (cachedUserProfile) return cachedUserProfile;

  const username = process.env.USERNAME || 'Alex';
  const bmpPath = path.join(process.env.LOCALAPPDATA || '', 'Temp.bmp');

  if (fs.existsSync(bmpPath)) {
    try {
      const buf = fs.readFileSync(bmpPath);
      if (buf.length > 1000) {
        cachedUserProfile = {
          username,
          avatarUrl: `data:image/bmp;base64,${buf.toString('base64')}`,
        };
        return cachedUserProfile;
      }
    } catch {}
  }

  try {
    const psCmd = `powershell -NoProfile -Command "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; using System.Text; public class UserPic { [DllImport(\\\"shell32.dll\\\", EntryPoint=\\\"#261\\\", CharSet=CharSet.Unicode)] public static extern void GetUserTilePath(string u, uint f, StringBuilder p, int m); }'; \\$s=New-Object System.Text.StringBuilder 260; [UserPic]::GetUserTilePath(\\$null,[Convert]::ToUInt32(\\\"80000000\\\",16),\\$s,260);"`;
    await new Promise<void>((resolve) => {
      exec(psCmd, { timeout: 3000 }, () => resolve());
    });
    if (fs.existsSync(bmpPath)) {
      const buf = fs.readFileSync(bmpPath);
      if (buf.length > 1000) {
        cachedUserProfile = {
          username,
          avatarUrl: `data:image/bmp;base64,${buf.toString('base64')}`,
        };
        return cachedUserProfile;
      }
    }
  } catch {}

  cachedUserProfile = { username, avatarUrl: null };
  return cachedUserProfile;
});

app.whenReady().then(() => {
  session.defaultSession.setProxy({ mode: 'system' }).catch((err) => {
    console.warn('[main] Failed to set system proxy mode:', err);
  });

  // Normalize request headers strictly for audio CDNs (strip file:// origin, attach standard desktop browser headers)
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = { ...details.requestHeaders };
    if (details.url.includes('googlevideo.com')) {
      delete requestHeaders['Origin'];
      requestHeaders['Referer'] = 'https://www.youtube.com/';
      requestHeaders['User-Agent'] =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
      callback({ requestHeaders });
    } else if (
      details.url.includes('sndcdn.com') ||
      details.url.includes('cf-hls-media.sndcdn.com') ||
      details.url.includes('soundcloud.cloud') ||
      details.url.includes('media-streaming.soundcloud.cloud') ||
      (details.resourceType === 'media' && details.url.includes('soundcloud.com'))
    ) {
      requestHeaders['Referer'] = 'https://soundcloud.com/';
      requestHeaders['Origin'] = 'https://soundcloud.com';
      requestHeaders['User-Agent'] =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
      callback({ requestHeaders });
    } else {
      callback({ requestHeaders });
    }
  });

  // Enable CORS bypass for Web Audio API audio streaming strictly from CDNs
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isAudioCdn =
      details.url.includes('googlevideo.com') ||
      details.url.includes('sndcdn.com') ||
      details.url.includes('cf-hls-media.sndcdn.com') ||
      details.url.includes('soundcloud.cloud') ||
      details.url.includes('media-streaming.soundcloud.cloud') ||
      (details.resourceType === 'media' && details.url.includes('soundcloud.com'));

    if (isAudioCdn) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Access-Control-Allow-Origin': ['*'],
          'Access-Control-Allow-Headers': ['*'],
          'Access-Control-Allow-Methods': ['GET, POST, OPTIONS'],
          'Access-Control-Expose-Headers': ['Content-Range, Content-Length, Accept-Ranges'],
        },
      });
    } else {
      callback({ responseHeaders: details.responseHeaders });
    }
  });

  // Handle local file streaming for downloaded audio via atom:// protocol with RFC 7233 Range support
  protocol.handle('atom', async (request) => {
    try {
      let pathname = request.url.replace(/^atom:\/\/(local\/)?/, '');
      pathname = decodeURIComponent(pathname);
      if (process.platform === 'win32' && pathname.startsWith('/')) {
        pathname = pathname.slice(1);
      }
      pathname = path.normalize(pathname);

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(pathname);
      } catch {
        return new Response('File not found', { status: 404 });
      }
      const fileSize = stat.size;
      const ext = path.extname(pathname).toLowerCase();
      const mimeType = ext === '.flac' ? 'audio/flac' : ext === '.wav' ? 'audio/wav' : ext === '.ogg' ? 'audio/ogg' : 'audio/mpeg';

      const origin = request.headers.get('origin') || 'http://localhost:3000';
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const parts = rangeHeader.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
        const safeStart = Number.isFinite(start) ? Math.max(0, start) : 0;
        const safeEnd = Number.isFinite(end) ? Math.min(fileSize - 1, end) : fileSize - 1;
        const chunkSize = safeEnd - safeStart + 1;

        const stream = fs.createReadStream(pathname, { start: safeStart, end: safeEnd });
        const webStream = Readable.toWeb(stream) as ReadableStream;

        return new Response(webStream, {
          status: 206,
          statusText: 'Partial Content',
          headers: {
            'Content-Range': `bytes ${safeStart}-${safeEnd}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': mimeType,
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'Range, Content-Type',
          },
        });
      }

      const stream = fs.createReadStream(pathname);
      const webStream = Readable.toWeb(stream) as ReadableStream;

      return new Response(webStream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fileSize),
          'Content-Type': mimeType,
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type',
        },
      });
    } catch (err) {
      console.warn('[Protocol atom] Failed to stream file:', err);
      return new Response('Error streaming file', { status: 500 });
    }
  });

  protocol.handle('otofy-art', async (request) => {
    try {
      const parsed = new URL(request.url);
      const pathParts = parsed.pathname.replace(/^\/+/, '').split('/');
      const tier = pathParts[0] === 'full' ? 'full' : 'thumb';
      const hashParam = pathParts[1] || undefined;
      const upstreamUrl = parsed.searchParams.get('url') || undefined;

      const cached = await getCachedCover({
        tier,
        url: upstreamUrl,
        hash: hashParam,
      });

      if (!cached) {
        return new Response('Cover not found', {
          status: 404,
          headers: {
            'Cache-Control': 'no-store',
          },
        });
      }

      return new Response(new Uint8Array(cached.buffer), {
        status: 200,
        headers: {
          'Content-Type': cached.contentType,
          'Content-Length': String(cached.buffer.byteLength),
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    } catch {
      return new Response('Invalid cover request', { status: 400 });
    }
  });

  createWindow();
  obsOverlayService.setClientCountListener((count) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('obs:clients-changed', count);
    }
  });
  obsOverlayService.start();

  if (closeToTray) {
    createTray();
  }

  if (app.isPackaged && initialConfig.autoLaunch !== 'no') {
    try {
      const loginSettings = app.getLoginItemSettings();
      if (!loginSettings.openAtLogin) {
        const openAsHidden = initialConfig.autoLaunch === 'minimized';
        app.setLoginItemSettings({
          openAtLogin: true,
          openAsHidden,
          path: process.execPath,
          args: openAsHidden ? ['--autostart', '--hidden', '--minimized'] : ['--autostart'],
        });
      }
    } catch (err) {
      console.warn('Failed to ensure initial login item settings:', err);
    }
  }

  // Hardware media keys are natively handled by Chromium HardwareMediaKeyHandling and Windows SMTC.
  // Registering globalShortcut for MediaPlayPause overrides and suppresses native Windows 11 SMTC overlay.

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      mainWindow?.show();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  obsOverlayService.stop();
  discordRpc.destroy();
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
