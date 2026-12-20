import { app, BrowserWindow, ipcMain, session, Tray, Menu, nativeImage, dialog, shell, protocol, net, powerSaveBlocker, clipboard } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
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
import lanConnectService from './services/lanConnectService.js';
import songRequestService, { SongRequestConfig, SongRequestQueueSnapshot } from './services/songRequestService.js';
import { LRUCache } from './services/lruCache.js';
import { getCachedCover, getCoverCacheStats, clearCoverCache } from './services/coverCacheService.js';
import subgenreService from './services/subgenreService.js';
import { resolverLogger } from './services/resolverLogger.js';
import { electronFetch } from './services/networkService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.name = 'Otofy';
if (process.platform === 'win32') {
  app.setAppUserModelId('com.otofy.desktop');
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let powerSaveBlockerId: number | null = null;
let powerSaveStopTimer: ReturnType<typeof setTimeout> | null = null;

const PLAYBACK_LOG_MAX_BYTES = 100 * 1024;
const PLAYBACK_LOG_TRIM_BYTES = 60 * 1024;

function getPlaybackLogPath(): string {
  return path.join(app.getPath('userData'), 'playback-debug.log');
}

function appendPlaybackLog(event: string, detail?: string): void {
  try {
    const logPath = getPlaybackLogPath();
    const safeEvent = String(event || 'unknown').replace(/[\r\n]+/g, ' ').slice(0, 120);
    const safeDetail = detail ? String(detail).replace(/[\r\n]+/g, ' ').slice(0, 400) : '';
    const line = `[${new Date().toISOString()}] ${safeEvent}${safeDetail ? ` | ${safeDetail}` : ''}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
    const stat = fs.statSync(logPath);
    if (stat.size > PLAYBACK_LOG_MAX_BYTES) {
      const fd = fs.openSync(logPath, 'r');
      try {
        const readStart = Math.max(0, stat.size - PLAYBACK_LOG_TRIM_BYTES);
        const len = stat.size - readStart;
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, readStart);
        let text = buf.toString('utf8');
        const firstNewline = text.indexOf('\n');
        if (firstNewline >= 0) {
          text = text.slice(firstNewline + 1);
        }
        fs.writeFileSync(logPath, text, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    // Non-critical diagnostic log
  }
}

interface TaskbarPlaybackState {
  hasTrack: boolean;
  isPlaying: boolean;
  isBuffering?: boolean;
  isLiked: boolean;
  title?: string;
  artist?: string;
}

let lastTaskbarState: TaskbarPlaybackState = {
  hasTrack: false,
  isPlaying: false,
  isLiked: false,
};

function updatePowerSaveBlocker(active: boolean, immediateStop = false): void {
  try {
    if (active) {
      if (powerSaveStopTimer) {
        clearTimeout(powerSaveStopTimer);
        powerSaveStopTimer = null;
      }
      if (powerSaveBlockerId === null || !powerSaveBlocker.isStarted(powerSaveBlockerId)) {
        powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
      }
    } else if (powerSaveBlockerId !== null) {
      if (immediateStop) {
        if (powerSaveStopTimer) {
          clearTimeout(powerSaveStopTimer);
          powerSaveStopTimer = null;
        }
        if (powerSaveBlocker.isStarted(powerSaveBlockerId)) {
          powerSaveBlocker.stop(powerSaveBlockerId);
        }
        powerSaveBlockerId = null;
      } else if (!powerSaveStopTimer) {
        powerSaveStopTimer = setTimeout(() => {
          powerSaveStopTimer = null;
          try {
            if (powerSaveBlockerId !== null) {
              if (powerSaveBlocker.isStarted(powerSaveBlockerId)) {
                powerSaveBlocker.stop(powerSaveBlockerId);
              }
              powerSaveBlockerId = null;
            }
          } catch {}
        }, 15000);
      }
    }
  } catch (err) {
    console.warn('[PowerSaveBlocker] Update failed:', err);
  }
}

// Anti-aliased 32x32 white-on-transparent bitmap icons for Windows Taskbar ThumbarButtons
function createTaskbarIcon(
  drawPixel: (x: number, y: number) => number
): Electron.NativeImage {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4, 0);
  // 2x2 subpixel supersampling for crisp edges at any DPI
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let coverage = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const ux = (px + (sx + 0.5) / 2) / size;
          const uy = (py + (sy + 0.5) / 2) / size;
          coverage += Math.max(0, Math.min(1, drawPixel(ux, uy)));
        }
      }
      coverage /= 4;
      if (coverage > 0.01) {
        const idx = (py * size + px) * 4;
        const a = Math.round(coverage * 255);
        // Premultiplied BGRA byte order expected by nativeImage.createFromBitmap on Windows/Skia
        buf[idx] = a;
        buf[idx + 1] = a;
        buf[idx + 2] = a;
        buf[idx + 3] = a;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const invDenom = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function heartSignedDistance(ux: number, uy: number): number {
  // Exact 2D heart SDF (Inigo Quilez), mapped cleanly into [0..1]x[0..1]
  const scale = 0.52;
  const px = Math.abs(ux - 0.5) / scale;
  const py = (0.78 - uy) / scale;
  if (px + py > 1.0) {
    const dx = px - 0.25;
    const dy = py - 0.75;
    return (Math.sqrt(dx * dx + dy * dy) - Math.SQRT2 / 4.0) * scale;
  }
  const d1x = px;
  const d1y = py - 1.0;
  const m = 0.5 * Math.max(px + py, 0.0);
  const d2x = px - m;
  const d2y = py - m;
  const d = Math.sqrt(Math.min(d1x * d1x + d1y * d1y, d2x * d2x + d2y * d2y));
  const s = px - py >= 0 ? 1 : -1;
  return d * s * scale;
}

let cachedTaskbarIcons: {
  likeOutline: Electron.NativeImage;
  likeFilled: Electron.NativeImage;
  prev: Electron.NativeImage;
  play: Electron.NativeImage;
  pause: Electron.NativeImage;
  next: Electron.NativeImage;
} | null = null;

function getTaskbarIcons() {
  if (cachedTaskbarIcons) return cachedTaskbarIcons;
  cachedTaskbarIcons = {
    likeOutline: createTaskbarIcon((x, y) => {
      const d = heartSignedDistance(x, y);
      const distToStroke = Math.abs(d + 0.025) - 0.028;
      return 1 - Math.max(0, Math.min(1, (distToStroke + 0.015) / 0.03));
    }),
    likeFilled: createTaskbarIcon((x, y) => {
      const d = heartSignedDistance(x, y);
      return 1 - Math.max(0, Math.min(1, (d + 0.015) / 0.03));
    }),
    prev: createTaskbarIcon((x, y) => {
      const inBar = x >= 0.22 && x <= 0.31 && y >= 0.24 && y <= 0.76;
      const inTri = pointInTriangle(x, y, 0.34, 0.5, 0.76, 0.24, 0.76, 0.76);
      return inBar || inTri ? 1 : 0;
    }),
    play: createTaskbarIcon((x, y) =>
      pointInTriangle(x, y, 0.31, 0.21, 0.31, 0.79, 0.78, 0.5) ? 1 : 0
    ),
    pause: createTaskbarIcon((x, y) => {
      const leftBar = x >= 0.27 && x <= 0.43 && y >= 0.22 && y <= 0.78;
      const rightBar = x >= 0.57 && x <= 0.73 && y >= 0.22 && y <= 0.78;
      return leftBar || rightBar ? 1 : 0;
    }),
    next: createTaskbarIcon((x, y) => {
      const inTri = pointInTriangle(x, y, 0.24, 0.24, 0.24, 0.76, 0.66, 0.5);
      const inBar = x >= 0.69 && x <= 0.78 && y >= 0.24 && y <= 0.76;
      return inBar || inTri ? 1 : 0;
    }),
  };
  return cachedTaskbarIcons;
}

type TaskbarAction = 'toggle-like' | 'prev' | 'play-pause' | 'next';

let windowReadyForTaskbar = false;
let thumbarButtonsApplied = false;
let thumbarNeedsReapply = true;
let thumbarRetryTimer: NodeJS.Timeout | null = null;
let thumbarRetryAttempt = 0;
let activeThumbarButtons: Electron.ThumbarButton[] = [];
let lastTaskbarDispatch: { action: TaskbarAction; source: 'click' | 'wm_command'; at: number } | null = null;

function clearThumbarRetry(): void {
  if (thumbarRetryTimer) {
    clearTimeout(thumbarRetryTimer);
    thumbarRetryTimer = null;
  }
}

function sendTaskbarAction(
  action: TaskbarAction,
  source: 'click' | 'wm_command' = 'click'
): void {
  const now = Date.now();
  if (
    lastTaskbarDispatch &&
    lastTaskbarDispatch.source !== source &&
    lastTaskbarDispatch.action === action &&
    now - lastTaskbarDispatch.at < 80
  ) {
    return;
  }
  lastTaskbarDispatch = { action, source, at: now };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('taskbar:action', action);
  }
}

function applyTaskbarState(state: TaskbarPlaybackState): void {
  lastTaskbarState = state;
  updatePowerSaveBlocker(Boolean(state.isPlaying || state.isBuffering));

  if (!mainWindow || mainWindow.isDestroyed()) return;

  const titleText =
    state.hasTrack && state.title
      ? state.artist
        ? `${state.artist} - ${state.title}`
        : state.title
      : 'Otofy';
  try {
    mainWindow.setTitle(titleText);
  } catch {}

  if (process.platform !== 'win32') return;
  if (!windowReadyForTaskbar) {
    thumbarNeedsReapply = true;
    return;
  }

  try {
    const icons = getTaskbarIcons();
    // Electron C++ GetThumbarButtonFlags rejects 'enabled' string and defaults empty flags to THBF_ENABLED
    const buttonFlags: string[] = state.hasTrack ? [] : ['disabled'];
    activeThumbarButtons = [
      {
        tooltip: state.isLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs',
        icon: state.isLiked ? icons.likeFilled : icons.likeOutline,
        flags: buttonFlags,
        click: () => sendTaskbarAction('toggle-like', 'click'),
      },
      {
        tooltip: 'Previous Track',
        icon: icons.prev,
        flags: buttonFlags,
        click: () => sendTaskbarAction('prev', 'click'),
      },
      {
        tooltip: state.isPlaying ? 'Pause' : 'Play',
        icon: state.isPlaying ? icons.pause : icons.play,
        flags: buttonFlags,
        click: () => sendTaskbarAction('play-pause', 'click'),
      },
      {
        tooltip: 'Next Track',
        icon: icons.next,
        flags: buttonFlags,
        click: () => sendTaskbarAction('next', 'click'),
      },
    ];
    const ok = mainWindow.setThumbarButtons(activeThumbarButtons);
    if (ok) {
      thumbarButtonsApplied = true;
      thumbarNeedsReapply = false;
      thumbarRetryAttempt = 0;
      clearThumbarRetry();
    } else if (thumbarRetryAttempt < 5) {
      const delayMs = 200 * Math.pow(2, thumbarRetryAttempt);
      thumbarRetryAttempt += 1;
      clearThumbarRetry();
      thumbarRetryTimer = setTimeout(() => {
        thumbarRetryTimer = null;
        if (mainWindow && !mainWindow.isDestroyed()) {
          applyTaskbarState(lastTaskbarState);
        }
      }, delayMs);
    }
  } catch (err) {
    console.warn('[Taskbar] Failed to update thumbar buttons:', err);
  }
}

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

// Protect background audio pipelines & timers under Exclusive Fullscreen games while keeping visual sleep strict
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch(
  'disable-features',
  'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,UseEcoQoSForBackgroundProcess'
);

// Enable native Windows System Media Transport Controls (SMTC) & hardware media keys
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');

app.on('child-process-gone', (_event, details) => {
  appendPlaybackLog(
    'child-process-gone',
    `type=${details.type} reason=${details.reason} exitCode=${details.exitCode} name=${details.name || ''}`
  );
});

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

// Register custom deep-link protocol otofy:// (for Listen Together & OAuth callbacks)
let pendingDeepLinkUrl: string | null = null;
function extractDeepLinkFromArgv(argv: string[]): string | null {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.startsWith('otofy://')) {
      return arg;
    }
  }
  return null;
}

function dispatchDeepLink(url: string): void {
  if (!url || !url.startsWith('otofy://')) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('app:deep-link', url);
  } else {
    pendingDeepLinkUrl = url;
  }
}

try {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('otofy', process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient('otofy');
  }
} catch {}

pendingDeepLinkUrl = extractDeepLinkFromArgv(process.argv);

app.on('open-url', (event, url) => {
  event.preventDefault();
  dispatchDeepLink(url);
});

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', (_event, argv) => {
  const deepLink = extractDeepLinkFromArgv(argv);
  if (deepLink) {
    dispatchDeepLink(deepLink);
    return;
  }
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
        },
      },
      {
        label: 'Next Track',
        click: () => {
          mainWindow?.webContents.send('player:next');
        },
      },
      {
        label: 'Previous Track',
        click: () => {
          mainWindow?.webContents.send('player:prev');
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

  mainWindow.once('ready-to-show', () => {
    windowReadyForTaskbar = true;
    applyTaskbarState(lastTaskbarState);
  });

  mainWindow.on('show', () => {
    mainWindow?.webContents.send('window:visibility-change', true);
    windowReadyForTaskbar = true;
    thumbarNeedsReapply = true;
    applyTaskbarState(lastTaskbarState);
  });

  mainWindow.on('restore', () => {
    mainWindow?.webContents.send('window:visibility-change', true);
    windowReadyForTaskbar = true;
    applyTaskbarState(lastTaskbarState);
  });

  mainWindow.on('hide', () => {
    mainWindow?.webContents.send('window:visibility-change', false);
    thumbarNeedsReapply = true;
  });

  mainWindow.on('minimize', () => {
    mainWindow?.webContents.send('window:visibility-change', false);
    if (!thumbarButtonsApplied || thumbarNeedsReapply) {
      applyTaskbarState(lastTaskbarState);
    }
  });

  if (process.platform === 'win32') {
    const WM_COMMAND = 0x0111;
    const THBN_CLICKED = 0x1800;
    const thumbarActions: TaskbarAction[] = ['toggle-like', 'prev', 'play-pause', 'next'];
    mainWindow.hookWindowMessage(WM_COMMAND, (wParam) => {
      if (!lastTaskbarState.hasTrack) return;
      const raw = wParam.readUInt32LE(0);
      const hiWord = (raw >>> 16) & 0xffff;
      if (hiWord !== THBN_CLICKED) return;
      const loWord = raw & 0xffff;
      // Electron TaskbarHost assigns button IDs starting at kButtonIdBase = 40001
      const idx = loWord >= 40001 && loWord <= 40004 ? loWord - 40001 : loWord;
      const action = thumbarActions[idx];
      if (action) {
        sendTaskbarAction(action, 'wm_command');
      }
    });
  }

  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  mainWindow.on('focus', () => {
    try {
      mainWindow?.flashFrame(false);
    } catch {}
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

  mainWindow.webContents.on('did-finish-load', () => {
    if (windowReadyForTaskbar) {
      applyTaskbarState(lastTaskbarState);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    appendPlaybackLog('render-process-gone', `reason=${details.reason} exitCode=${details.exitCode}`);
  });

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
    clearThumbarRetry();
    windowReadyForTaskbar = false;
    thumbarButtonsApplied = false;
    thumbarNeedsReapply = true;
    activeThumbarButtons = [];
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

let activePlaybackResolveController: AbortController | null = null;

ipcMain.handle(
  'music:resolve-stream',
  async (
    _event,
    {
      trackId,
      source,
      title,
      artist,
      excludeIds,
      durationSec,
      forceRefresh,
      isPrefetch,
    }: {
      trackId: string;
      source: string;
      title?: string;
      artist?: string;
      excludeIds?: string[];
      durationSec?: number;
      forceRefresh?: boolean;
      isPrefetch?: boolean;
    }
  ) => {
    const normalizedSource = source?.toUpperCase();
    if (normalizedSource === 'YT' || source?.toLowerCase() === 'youtube') {
      if (isPrefetch) {
        return await ytResolver.resolve(
          trackId,
          title,
          artist,
          undefined,
          excludeIds,
          durationSec,
          Boolean(forceRefresh)
        );
      }

      // Cancel any superseded active playback resolve so rapid skips never saturate the VPN
      if (activePlaybackResolveController) {
        try {
          activePlaybackResolveController.abort();
        } catch {}
      }
      const controller = new AbortController();
      activePlaybackResolveController = controller;
      try {
        return await ytResolver.resolve(
          trackId,
          title,
          artist,
          undefined,
          excludeIds,
          durationSec,
          Boolean(forceRefresh),
          controller.signal
        );
      } finally {
        if (activePlaybackResolveController === controller) {
          activePlaybackResolveController = null;
        }
      }
    }
    if (normalizedSource === 'SC' || source?.toLowerCase() === 'soundcloud') {
      const scReqId = resolverLogger.nextRequestId();
      const scStartedAt = Date.now();
      const scTrack = `SC:${trackId}${title ? ` "${title}"` : ''}${artist ? ` — ${artist}` : ''}`;
      resolverLogger.log('INFO', 'SC', 'START', `forceRefresh=${Boolean(forceRefresh)}`, {
        reqId: scReqId,
        track: scTrack,
      });
      try {
        const res = await scResolver.resolve(trackId, false, Boolean(forceRefresh), {
          title,
          artist,
          excludeIds,
        });
        resolverLogger.log(
          'OK',
          'SC',
          'RESOLVED',
          `elapsed=${Date.now() - scStartedAt}ms fmt=${res.format} ${resolverLogger.sanitizeStreamUrlForLog(res.url)}`,
          { reqId: scReqId, track: scTrack }
        );
        return res;
      } catch (err: any) {
        resolverLogger.log(
          'ERROR',
          'SC',
          'FAILED',
          `elapsed=${Date.now() - scStartedAt}ms err="${err?.message || err}"`,
          { reqId: scReqId, track: scTrack }
        );
        throw err;
      }
    }
    throw new Error(`Unsupported music source: ${source}`);
  }
);

ipcMain.handle(
  'music:invalidate-stream',
  (_event, { trackId, source }: { trackId: string; source: string }) => {
    const normalizedSource = source?.toUpperCase();
    if (normalizedSource === 'SC' || source?.toLowerCase() === 'soundcloud') {
      return scResolver.invalidateStreamCache(trackId);
    }
    if (normalizedSource === 'YT' || source?.toLowerCase() === 'youtube') {
      return ytResolver.invalidateStreamCache(trackId);
    }
    return false;
  }
);

ipcMain.handle(
  'music:resolve-track-url',
  async (_event, { trackId, source }: { trackId: string; source: string }) => {
    const normalizedSource = source?.toUpperCase();
    if (normalizedSource === 'SC' || source?.toLowerCase() === 'soundcloud') {
      return await scResolver.getTrackPermalink(trackId);
    }
    return null;
  }
);

ipcMain.on('taskbar:update-state', (_event, state: TaskbarPlaybackState) => {
  if (state && typeof state === 'object') {
    applyTaskbarState(state);
  }
});

ipcMain.on('playback:log', (_event, payload: { event?: string; detail?: string }) => {
  if (payload && typeof payload.event === 'string') {
    appendPlaybackLog(payload.event, payload.detail);
    const ev = payload.event;
    const isErr = /fatal|error|failed/i.test(ev);
    const isWarn = /stalled|watchdog|suspended|interrupted|fallback/i.test(ev);
    resolverLogger.log(
      isErr ? 'ERROR' : isWarn ? 'WARN' : 'INFO',
      'AUDIO',
      ev.toUpperCase().slice(0, 24),
      payload.detail || ''
    );
  }
});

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

let obsOverlayEnabledPref = true;

function syncLocalServerLifecycle(): void {
  const srCfg = songRequestService.getConfig();
  obsOverlayService.setTheme(srCfg.obsTheme);
  obsOverlayService.setPromoEnabled(srCfg.obsPromoEnabled);
  if (obsOverlayEnabledPref || srCfg.enabled) {
    obsOverlayService.start();
  } else {
    obsOverlayService.stop();
  }
}

ipcMain.handle('obs:set-enabled', async (_event, { enabled }: { enabled: boolean }) => {
  obsOverlayEnabledPref = Boolean(enabled);
  syncLocalServerLifecycle();
  return true;
});

ipcMain.handle('obs:set-theme', async (_event, { theme }: { theme: '1bit' | 'adaptive' }) => {
  const updated = songRequestService.updateConfig({ obsTheme: theme });
  syncLocalServerLifecycle();
  return updated.obsTheme;
});

ipcMain.handle('obs:set-promo-enabled', async (_event, { enabled }: { enabled: boolean }) => {
  const updated = songRequestService.updateConfig({ obsPromoEnabled: Boolean(enabled) });
  syncLocalServerLifecycle();
  return updated.obsPromoEnabled;
});

ipcMain.handle('obs:get-status', async () => {
  const srCfg = songRequestService.getConfig();
  return {
    enabled: obsOverlayService.isRunning(),
    port: 19847,
    url: 'http://127.0.0.1:19847',
    clientsCount: obsOverlayService.getClientsCount(),
    theme: srCfg.obsTheme,
    promoEnabled: srCfg.obsPromoEnabled,
  };
});

ipcMain.handle('sr:get-config', async () => {
  return songRequestService.getConfig();
});

ipcMain.handle('sr:update-config', async (_event, partial: Partial<SongRequestConfig>) => {
  const updated = songRequestService.updateConfig(partial || {});
  syncLocalServerLifecycle();
  return updated;
});

ipcMain.handle('sr:regenerate-token', async () => {
  return songRequestService.regenerateToken();
});

ipcMain.on('sr:sync-queue-snapshot', (_event, snapshot: SongRequestQueueSnapshot) => {
  songRequestService.updateQueueSnapshot(snapshot);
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

ipcMain.handle(
  'music:resolve-tracks-duration',
  async (_event, tracks: Array<{ id: string; sourceId?: string; source?: 'YT' | 'SC' }>) => {
    if (!Array.isArray(tracks) || tracks.length === 0) return {};
    try {
      return await innertubeService.getTracksDuration(tracks);
    } catch {
      return {};
    }
  }
);

ipcMain.handle('app:open-external', async (_event, url: string) => {
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('app:consume-pending-deep-link', () => {
  const url = pendingDeepLinkUrl;
  pendingDeepLinkUrl = null;
  return url;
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

ipcMain.handle('app:get-computer-name', () => {
  try {
    return os.hostname();
  } catch {
    return 'Desktop';
  }
});

// Otofy Connect (LAN Wi-Fi bidirectional control & playback transfer) IPC channels
ipcMain.handle('connect:get-status', () => {
  return lanConnectService.getStatusSnapshot();
});

ipcMain.handle('connect:set-enabled', async (_event, enabled: boolean) => {
  return await lanConnectService.setEnabled(Boolean(enabled));
});

ipcMain.handle('connect:regenerate-pin', () => {
  return lanConnectService.regeneratePin();
});

ipcMain.handle('connect:revoke-devices', () => {
  return lanConnectService.revokePairedDevices();
});

ipcMain.on('connect:update-desktop-state', (_event, partial: any) => {
  if (partial && typeof partial === 'object') {
    lanConnectService.updateDesktopState(partial);
  }
});

ipcMain.handle('connect:send-command', (_event, cmd: any) => {
  return lanConnectService.dispatchCommand(cmd);
});

ipcMain.handle('connect:transfer-playback', (_event, toDeviceId: string) => {
  return lanConnectService.transferPlayback(String(toDeviceId || ''));
});

ipcMain.handle('updater:check-for-updates', async () => {
  return await updateService.checkForUpdates();
});

ipcMain.handle('updater:download-and-install', async (event, theme?: 'light' | 'dark') => {
  return await updateService.downloadAndInstall(event.sender, theme === 'light' ? 'light' : 'dark');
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
    const engineCacheDirs = [
      path.join(userData, 'Cache'),
      path.join(userData, 'Code Cache'),
      path.join(userData, 'GPUCache'),
      path.join(userData, 'DawnGraphiteCache'),
      path.join(userData, 'DawnWebGPUCache'),
    ];
    const sizes = await Promise.all(engineCacheDirs.map((dir) => getDirectorySizeAsync(dir)));
    const totalBytes = sizes.reduce((sum, n) => sum + n, 0);
    const mb = (totalBytes / (1024 * 1024)).toFixed(1);
    return { bytes: totalBytes, formatted: `${mb} MB` };
  } catch {
    return { bytes: 0, formatted: '0 MB' };
  }
});

ipcMain.handle('app:clear-cache', async () => {
  try {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearCodeCaches({});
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
    let targetExists = false;

    if (targetPath) {
      try {
        await fs.promises.access(targetPath);
        targetExists = true;
      } catch {
        targetPath = undefined;
      }
    }

    if (!targetExists && payload?.track) {
      const status = downloadService.checkTrackDownloaded(payload.track, downloadsPath);
      if (status.downloaded && status.filePath) {
        targetPath = status.filePath;
        try {
          await fs.promises.access(targetPath);
          targetExists = true;
        } catch {}
      }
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

async function resolveFullCoverAsset(rawUrl: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:image/')) {
    const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;
    return { contentType: match[1], buffer: Buffer.from(match[2], 'base64') };
  }

  let lookupUrl: string | undefined = trimmed;
  let lookupHash: string | undefined;
  if (trimmed.startsWith('otofy-art://')) {
    try {
      const parsed = new URL(trimmed);
      const parts = parsed.pathname.replace(/^\/+/, '').split('/');
      lookupHash = parts[1] || undefined;
      lookupUrl = parsed.searchParams.get('url') || undefined;
    } catch {
      lookupUrl = undefined;
    }
  }

  const cached = await getCachedCover({ tier: 'full', url: lookupUrl, hash: lookupHash });
  if (cached?.buffer && cached.buffer.byteLength > 0) {
    return { buffer: cached.buffer, contentType: cached.contentType || 'image/jpeg' };
  }
  return null;
}

ipcMain.handle('cover:copy-to-clipboard', async (_event, { url }: { url: string }) => {
  try {
    const asset = await resolveFullCoverAsset(url);
    if (!asset) {
      return { success: false, error: 'Could not load cover image.' };
    }
    const img = nativeImage.createFromBuffer(asset.buffer);
    if (img.isEmpty()) {
      return { success: false, error: 'Unsupported cover image format.' };
    }
    clipboard.writeImage(img);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to copy cover image.' };
  }
});

ipcMain.handle(
  'cover:save-to-disk',
  async (_event, { url, suggestedName }: { url: string; suggestedName?: string }) => {
    try {
      const asset = await resolveFullCoverAsset(url);
      if (!asset) {
        return { success: false, error: 'Could not load cover image.' };
      }

      const ct = asset.contentType.toLowerCase();
      const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
      const safeBase = (suggestedName || 'cover')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80) || 'cover';

      const defaultPath = path.join(app.getPath('pictures'), `${safeBase}.${ext}`);
      const saveRes = await dialog.showSaveDialog(mainWindow ?? undefined as any, {
        title: 'Save Cover Artwork',
        defaultPath,
        filters: [
          { name: 'Image', extensions: [ext, 'png', 'jpg', 'jpeg', 'webp'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });

      if (saveRes.canceled || !saveRes.filePath) {
        return { success: false, canceled: true };
      }

      let outBuffer = asset.buffer;
      const chosenExt = path.extname(saveRes.filePath).toLowerCase();
      if (chosenExt === '.png' && !ct.includes('png')) {
        const img = nativeImage.createFromBuffer(asset.buffer);
        if (!img.isEmpty()) outBuffer = img.toPNG();
      } else if ((chosenExt === '.jpg' || chosenExt === '.jpeg') && !ct.includes('jpeg') && !ct.includes('jpg')) {
        const img = nativeImage.createFromBuffer(asset.buffer);
        if (!img.isEmpty()) outBuffer = img.toJPEG(95);
      }

      await fs.promises.writeFile(saveRes.filePath, outBuffer);
      return { success: true, filePath: saveRes.filePath };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to save cover image.' };
    }
  }
);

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
      const gvHeaders = ytResolver.getGoogleVideoHeaders(details.url);
      requestHeaders['User-Agent'] = gvHeaders['User-Agent'];
      if (gvHeaders.Referer) {
        requestHeaders['Referer'] = gvHeaders.Referer;
      } else {
        delete requestHeaders['Referer'];
      }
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

  // Self-heal stale IP-bound YouTube CDN URLs if user switches/reconnects VPN mid-session
  let lastGv403FlushAt = 0;
  session.defaultSession.webRequest.onCompleted(
    { urls: ['*://*.googlevideo.com/*'] },
    (details) => {
      if (details.statusCode === 403 || details.statusCode === 410) {
        resolverLogger.log(
          'ERROR',
          'NET',
          'GV_403',
          `HTTP ${details.statusCode} ${resolverLogger.sanitizeStreamUrlForLog(details.url)}`
        );
        const now = Date.now();
        if (now - lastGv403FlushAt >= 5000) {
          lastGv403FlushAt = now;
          ytResolver.invalidateAllStreams();
          console.warn(
            `[Main] Detected googlevideo HTTP ${details.statusCode} — cleared stale IP-bound stream cache`
          );
        }
      }
    }
  );

  // Resolver Diagnostics Logs IPC
  ipcMain.handle('diagnostics:get-resolver-logs', (_event, limit?: number) => {
    return {
      entries: resolverLogger.getEntries(typeof limit === 'number' ? limit : 120),
      stats: resolverLogger.getStats(),
    };
  });

  ipcMain.handle('diagnostics:clear-resolver-logs', () => {
    resolverLogger.clear();
    return true;
  });

  ipcMain.handle('diagnostics:export-resolver-logs', async () => {
    try {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
      const defaultPath = path.join(app.getPath('desktop'), `otofy-resolver-logs-${stamp}.log`);
      const saveOptions = {
        title: 'Export Otofy Resolver Logs',
        defaultPath,
        filters: [
          { name: 'Log Files', extensions: ['log', 'txt'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      };
      const dialogResult = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (dialogResult.canceled || !dialogResult.filePath) {
        return { saved: false, canceled: true };
      }
      const report = await resolverLogger.formatDiagnosticReport(app.getVersion(), {
        resolveProxy: (targetUrl: string) => session.defaultSession.resolveProxy(targetUrl),
        probeFetch: electronFetch,
      });
      await fs.promises.writeFile(dialogResult.filePath, report, 'utf8');
      return { saved: true, filePath: dialogResult.filePath };
    } catch (err: any) {
      return { saved: false, error: err?.message || 'Failed to export resolver logs' };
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
          'Cache-Control': 'private, max-age=300',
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
  songRequestService.setCallbacks({
    onEnqueue: (payload) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      mainWindow.webContents.send('sr:enqueue', payload);
      return true;
    },
    onControl: (payload) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      mainWindow.webContents.send('sr:control', payload);
      return true;
    },
    onQueueChanged: (snapshot) => {
      obsOverlayService.broadcastSrQueue(snapshot);
    },
  });
  syncLocalServerLifecycle();

  lanConnectService.init({
    onLocalCommand: (cmd) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('connect:command', cmd);
      }
    },
    onStatusChange: (snapshot) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('connect:status-changed', snapshot);
      }
    },
  });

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

let activeLtSession: { role: 'host' | 'guest'; token: string; clientId: string } | null = null;
let ltCloseFlushStarted = false;

ipcMain.on('window:flash-frame', (_event, flash: boolean) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (flash) {
      if (!mainWindow.isFocused()) {
        mainWindow.flashFrame(true);
      }
    } else {
      mainWindow.flashFrame(false);
    }
  } catch {}
});

ipcMain.on(
  'lt:set-active-session',
  (_event, session: { role: 'host' | 'guest'; token: string; clientId: string } | null) => {
    if (session && session.token && session.clientId) {
      activeLtSession = {
        role: session.role === 'host' ? 'host' : 'guest',
        token: String(session.token),
        clientId: String(session.clientId),
      };
    } else {
      activeLtSession = null;
    }
  }
);

app.on('before-quit', (event) => {
  isQuitting = true;
  if (activeLtSession?.role === 'host' && !ltCloseFlushStarted) {
    ltCloseFlushStarted = true;
    const { token, clientId } = activeLtSession;
    activeLtSession = null;
    event.preventDefault();
    const closeUrl = `https://otofy-cloud.otofy.workers.dev/v1/room/${encodeURIComponent(token)}/close`;
    void fetch(closeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
      signal: AbortSignal.timeout(1500),
    })
      .catch(() => {})
      .finally(() => {
        app.quit();
      });
  }
});

app.on('will-quit', () => {
  updatePowerSaveBlocker(false, true);
  obsOverlayService.stop();
  lanConnectService.stop();
  discordRpc.destroy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
