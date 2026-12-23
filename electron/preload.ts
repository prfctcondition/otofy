import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  resolveStream: (trackId: string, source: string, title?: string, artist?: string, excludeIds?: string[], durationSec?: number, forceRefresh?: boolean, isPrefetch?: boolean) =>
    ipcRenderer.invoke('music:resolve-stream', { trackId, source, title, artist, excludeIds, durationSec, forceRefresh, isPrefetch }),
  invalidateStreamCache: (trackId: string, source: string) =>
    ipcRenderer.invoke('music:invalidate-stream', { trackId, source }),
  resolveTrackUrl: (trackId: string, source: string) =>
    ipcRenderer.invoke('music:resolve-track-url', { trackId, source }),
  searchMusic: (query: string, source?: 'YT' | 'SC' | 'ALL', filterMode?: 'clean' | 'raw') =>
    ipcRenderer.invoke('music:search', { query, source, filterMode }),
  updateDiscordPresence: (payload: any) =>
    ipcRenderer.invoke('discord:update-presence', payload),
  clearDiscordPresence: () =>
    ipcRenderer.invoke('discord:clear-presence'),
  setObsOverlayEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('obs:set-enabled', { enabled }),
  getObsOverlayStatus: () =>
    ipcRenderer.invoke('obs:get-status'),
  setObsTheme: (theme: '1bit' | 'adaptive') =>
    ipcRenderer.invoke('obs:set-theme', { theme }),
  setObsPromoEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('obs:set-promo-enabled', { enabled }),
  sendObsSpectrum: (bars: number[]) =>
    ipcRenderer.send('obs:spectrum', bars),
  onObsClientsChanged: (callback: (count: number) => void) => {
    const handler = (_event: unknown, count: number) => callback(count);
    ipcRenderer.on('obs:clients-changed', handler);
    return () => ipcRenderer.removeListener('obs:clients-changed', handler);
  },
  getSongRequestConfig: () =>
    ipcRenderer.invoke('sr:get-config'),
  updateSongRequestConfig: (partial: any) =>
    ipcRenderer.invoke('sr:update-config', partial),
  regenerateSongRequestToken: () =>
    ipcRenderer.invoke('sr:regenerate-token'),
  syncSongRequestQueueSnapshot: (snapshot: any) =>
    ipcRenderer.send('sr:sync-queue-snapshot', snapshot),
  onSongRequestEnqueue: (
    callback: (payload: {
      track: any;
      requestedBy: string;
      interruptWithCrossfade: boolean;
      crossfadeDurationSec: number;
    }) => void
  ) => {
    const handler = (_event: unknown, payload: any) => callback(payload);
    ipcRenderer.on('sr:enqueue', handler);
    return () => ipcRenderer.removeListener('sr:enqueue', handler);
  },
  onSongRequestControl: (callback: (payload: any) => void) => {
    const handler = (_event: unknown, payload: any) => callback(payload);
    ipcRenderer.on('sr:control', handler);
    return () => ipcRenderer.removeListener('sr:control', handler);
  },
  getArtistDetails: (artistName: string, source?: 'YT' | 'SC', browseId?: string) =>
    ipcRenderer.invoke('music:get-artist-details', { artistName, source, browseId }),
  getArtistFullTracks: (channelId: string, artistName?: string, source?: 'YT' | 'SC') =>
    ipcRenderer.invoke('music:get-artist-full-tracks', { channelId, artistName, source }),
  getAlbum: (browseId: string, source?: 'YT' | 'SC') =>
    ipcRenderer.invoke('music:get-album', { browseId, source }),
  getLyrics: (videoId: string) =>
    ipcRenderer.invoke('music:get-lyrics', { videoId }),
  analyzeTracksPopularity: (tracks: Array<{ id: string; sourceId?: string; source?: 'YT' | 'SC' }>) =>
    ipcRenderer.invoke('music:analyze-tracks-popularity', tracks),
  resolveTracksDuration: (tracks: Array<{ id: string; sourceId?: string; source?: 'YT' | 'SC' }>) =>
    ipcRenderer.invoke('music:resolve-tracks-duration', tracks),
  openExternal: (url: string) =>
    ipcRenderer.invoke('app:open-external', url),
  getGenreTracks: (query: string) =>
    ipcRenderer.invoke('music:get-genre-tracks', { query }),
  getMoodsAndGenres: (lang?: string) =>
    ipcRenderer.invoke('music:get-moods-and-genres', { lang }),
  getSubgenreContent: (payload: { title: string; queries: string[] }) =>
    ipcRenderer.invoke('music:get-subgenre-content', payload),
  searchArtists: (query: string) =>
    ipcRenderer.invoke('music:search-artists', { query }),
  getRelatedTracks: (trackId: string, source: 'YT' | 'SC', artist?: string, title?: string) =>
    ipcRenderer.invoke('music:get-related-tracks', { trackId, source, artist, title }),
  importRemotePlaylist: (source: string, url: string) =>
    ipcRenderer.invoke('music:import-remote-playlist', { source, url }),
  inspectSpotifyPlaylist: (url: string) =>
    ipcRenderer.invoke('spotify:inspect-playlist', { url }),
  importAndMatchSpotify: (payload: { tracks: any[]; playlistTitle: string }) =>
    ipcRenderer.invoke('spotify:import-and-match', payload),
  reResolveTrack: (payload: {
    title: string;
    artist: string;
    artists?: string[];
    durationSec?: number;
    durationMs?: number;
    excludeSourceIds?: string[];
  }) => ipcRenderer.invoke('music:re-resolve-track', payload),
  onSpotifyImportProgress: (
    callback: (data: {
      current: number;
      total: number;
      matched: number;
      skipped: number;
      currentTrackTitle: string;
    }) => void
  ) => {
    const handler = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('spotify:import-progress', handler);
    return () => ipcRenderer.removeListener('spotify:import-progress', handler);
  },
  loginAccount: (platform: 'youtube' | 'soundcloud' | 'spotify') =>
    ipcRenderer.invoke('auth:login', { platform }),
  logoutAccount: (platform: 'youtube' | 'soundcloud' | 'spotify') =>
    ipcRenderer.invoke('auth:logout', { platform }),
  getAccountStatus: () =>
    ipcRenderer.invoke('auth:get-status'),
  syncAccountLibrary: (platform: 'youtube' | 'soundcloud' | 'spotify') =>
    ipcRenderer.invoke('auth:sync-library', { platform }),
  syncCloudLibrary: (platform: 'youtube' | 'soundcloud' | 'spotify') =>
    ipcRenderer.invoke('auth:sync-library', { platform }),
  cloudAddTrackToPlaylist: (payload: {
    platform: 'youtube' | 'soundcloud';
    playlistId: string;
    track: { id: string; sourceId?: string; title?: string; artist?: string; source?: string };
  }) => ipcRenderer.invoke('cloud:add-track-to-playlist', payload),
  cloudRemoveTrackFromPlaylist: (payload: {
    platform: 'youtube' | 'soundcloud';
    playlistId: string;
    trackId: string;
    sourceId?: string;
  }) => ipcRenderer.invoke('cloud:remove-track-from-playlist', payload),
  onCloudSyncProgress: (
    callback: (data: {
      platform: 'youtube' | 'soundcloud' | 'spotify';
      current: number;
      total: number;
      message: string;
    }) => void
  ) => {
    const handler = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('account:sync-progress', handler);
    return () => ipcRenderer.removeListener('account:sync-progress', handler);
  },
  onAuthSessionUpdated: (
    callback: (data: { platform: 'youtube' | 'soundcloud' | 'spotify'; connected: boolean }) => void
  ) => {
    const handler = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('auth:session-updated', handler);
    return () => ipcRenderer.removeListener('auth:session-updated', handler);
  },
  getAppVersion: () =>
    ipcRenderer.invoke('app:get-version'),
  checkForUpdates: () =>
    ipcRenderer.invoke('updater:check-for-updates'),
  downloadAndInstallUpdate: (theme?: 'light' | 'dark') =>
    ipcRenderer.invoke('updater:download-and-install', theme),
  cancelUpdateDownload: () =>
    ipcRenderer.invoke('updater:cancel-download'),
  onUpdateDownloadProgress: (
    callback: (data: {
      percent: number;
      transferred: number;
      total: number;
    }) => void
  ) => {
    const handler = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('updater:download-progress', handler);
    return () => ipcRenderer.removeListener('updater:download-progress', handler);
  },
  windowControl: (action: 'minimize' | 'maximize' | 'close') =>
    ipcRenderer.invoke('window:control', action),
  expandWindowForLyrics: (targetWidth?: number) =>
    ipcRenderer.invoke('window:expand-for-lyrics', { targetWidth }),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowState: (callback: (isMaximized: boolean) => void) => {
    const handler = (_event: unknown, isMax: boolean) => callback(isMax);
    ipcRenderer.on('window:state-change', handler);
    return () => ipcRenderer.removeListener('window:state-change', handler);
  },
  onWindowVisibility: (callback: (visible: boolean) => void) => {
    const handler = (_event: unknown, visible: boolean) => callback(visible);
    ipcRenderer.on('window:visibility-change', handler);
    return () => ipcRenderer.removeListener('window:visibility-change', handler);
  },
  onWindowFocus: (callback: (focused: boolean) => void) => {
    const handler = (_event: unknown, focused: boolean) => callback(focused);
    ipcRenderer.on('window:focus-change', handler);
    return () => ipcRenderer.removeListener('window:focus-change', handler);
  },
  onMediaKey: (callback: (key: string) => void) => {
    const handler = (_event: unknown, key: string) => callback(key);
    ipcRenderer.on('media-key', handler);
    return () => ipcRenderer.removeListener('media-key', handler);
  },
  onPlayerCommand: (callback: (command: 'toggle-play' | 'next' | 'prev') => void) => {
    const playHandler = () => callback('toggle-play');
    const nextHandler = () => callback('next');
    const prevHandler = () => callback('prev');
    ipcRenderer.on('player:toggle-play', playHandler);
    ipcRenderer.on('player:next', nextHandler);
    ipcRenderer.on('player:prev', prevHandler);
    return () => {
      ipcRenderer.removeListener('player:toggle-play', playHandler);
      ipcRenderer.removeListener('player:next', nextHandler);
      ipcRenderer.removeListener('player:prev', prevHandler);
    };
  },
  updateTaskbarState: (state: {
    hasTrack: boolean;
    isPlaying: boolean;
    isBuffering?: boolean;
    isLiked: boolean;
    title?: string;
    artist?: string;
  }) => {
    ipcRenderer.send('taskbar:update-state', state);
  },
  logPlaybackEvent: (event: string, detail?: string) => {
    ipcRenderer.send('playback:log', { event, detail });
  },
  onTaskbarAction: (
    callback: (action: 'toggle-like' | 'prev' | 'play-pause' | 'next') => void
  ) => {
    const handler = (_event: unknown, action: 'toggle-like' | 'prev' | 'play-pause' | 'next') =>
      callback(action);
    ipcRenderer.on('taskbar:action', handler);
    return () => ipcRenderer.removeListener('taskbar:action', handler);
  },
  getUserProfile: () => ipcRenderer.invoke('app:get-user-profile'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  relaunchApp: () => ipcRenderer.invoke('app:relaunch'),
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  setAutoLaunch: (mode: 'no' | 'yes' | 'minimized') => ipcRenderer.invoke('app:set-autolaunch', mode),
  setCloseToTray: (enabled: boolean) => ipcRenderer.invoke('app:set-close-to-tray', enabled),
  setHardwareAcceleration: (enabled: boolean) => ipcRenderer.invoke('app:set-hardware-acceleration', enabled),
  getCacheSize: () => ipcRenderer.invoke('app:get-cache-size'),
  clearCache: () => ipcRenderer.invoke('app:clear-cache'),
  getCoverCacheStats: () => ipcRenderer.invoke('cache:getCoverStats'),
  clearCoverCache: () => ipcRenderer.invoke('cache:clearCovers'),
  copyCoverToClipboard: (url: string) => ipcRenderer.invoke('cover:copy-to-clipboard', { url }),
  saveCoverToDisk: (url: string, suggestedName?: string) =>
    ipcRenderer.invoke('cover:save-to-disk', { url, suggestedName }),
  getDownloadsPath: () => ipcRenderer.invoke('storage:get-downloads-path'),
  selectDownloadsFolder: () => ipcRenderer.invoke('storage:select-downloads-folder'),
  openFolder: (folderPath?: string) => ipcRenderer.invoke('storage:open-folder', folderPath),
  searchPlaylists: (query: string, source?: 'YT' | 'SC' | 'ALL') =>
    ipcRenderer.invoke('music:search-playlists', { query, source }),
  getPlaylistTracks: (payload: { id: string; source: 'YT' | 'SC' }) =>
    ipcRenderer.invoke('music:get-playlist-tracks', payload),
  downloadTrack: (track: any, format?: 'mp3' | 'flac') =>
    ipcRenderer.invoke('download:track', { track, format }),
  downloadBatch: (payload: { tracks: any[]; format?: 'mp3' | 'flac'; playlistTitle?: string }) =>
    ipcRenderer.invoke('download:batch', payload),
  pauseDownload: (trackId: string) =>
    ipcRenderer.invoke('download:pause-track', { trackId }),
  resumeDownload: (trackId: string) =>
    ipcRenderer.invoke('download:resume-track', { trackId }),
  cancelDownload: (trackId: string) =>
    ipcRenderer.invoke('download:cancel-track', { trackId }),
  pauseAllDownloads: () =>
    ipcRenderer.invoke('download:pause-all'),
  resumeAllDownloads: () =>
    ipcRenderer.invoke('download:resume-all'),
  cancelAllDownloads: () =>
    ipcRenderer.invoke('download:cancel-all'),
  scanLocalFiles: () =>
    ipcRenderer.invoke('download:scan-local-files'),
  checkDownloadStatus: (tracks: any[]) =>
    ipcRenderer.invoke('download:check-status', { tracks }),
  showDownloadedFile: (payload: { filePath?: string; track?: any }) =>
    ipcRenderer.invoke('download:show-in-folder', payload),
  removeDownloadedTrack: (track: any) =>
    ipcRenderer.invoke('download:remove-track', { track }),
  getDownloadedTracks: () =>
    ipcRenderer.invoke('download:get-tracks'),
  onDownloadProgress: (
    callback: (data: {
      trackId: string;
      progress: number;
      status: 'idle' | 'queued' | 'downloading' | 'paused' | 'completed' | 'error';
      error?: string;
      filePath?: string;
    }) => void
  ) => {
    const handler = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('download:progress', handler);
    return () => ipcRenderer.removeListener('download:progress', handler);
  },
  onBatchProgress: (
    callback: (data: {
      active: boolean;
      batchId?: string;
      playlistTitle: string;
      total: number;
      completed: number;
      failed: number;
      currentTrackTitle?: string;
      isPaused: boolean;
    }) => void
  ) => {
    const handler = (_event: unknown, data: any) => callback(data);
    ipcRenderer.on('download:batch-progress', handler);
    return () => ipcRenderer.removeListener('download:batch-progress', handler);
  },
  saveBackupFile: (defaultFilename: string, content: string) =>
    ipcRenderer.invoke('backup:save-file', defaultFilename, content),
  openBackupFile: () =>
    ipcRenderer.invoke('backup:open-file'),
  consumePendingDeepLink: () =>
    ipcRenderer.invoke('app:consume-pending-deep-link'),
  getComputerName: () =>
    ipcRenderer.invoke('app:get-computer-name'),
  flashFrame: (flash: boolean) =>
    ipcRenderer.send('window:flash-frame', Boolean(flash)),
  setActiveListenTogetherSession: (session: { role: 'host' | 'guest'; token: string; clientId: string } | null) =>
    ipcRenderer.send('lt:set-active-session', session),
  getResolverLogs: (limit?: number) =>
    ipcRenderer.invoke('diagnostics:get-resolver-logs', limit),
  exportResolverLogs: () =>
    ipcRenderer.invoke('diagnostics:export-resolver-logs'),
  clearResolverLogs: () =>
    ipcRenderer.invoke('diagnostics:clear-resolver-logs'),
  getConnectStatus: () =>
    ipcRenderer.invoke('connect:get-status'),
  setConnectEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('connect:set-enabled', enabled),
  regenerateConnectPin: () =>
    ipcRenderer.invoke('connect:regenerate-pin'),
  revokeConnectDevices: () =>
    ipcRenderer.invoke('connect:revoke-devices'),
  updateConnectDesktopState: (partial: any) =>
    ipcRenderer.send('connect:update-desktop-state', partial),
  sendConnectCommand: (cmd: any) =>
    ipcRenderer.invoke('connect:send-command', cmd),
  transferConnectPlayback: (toDeviceId: string) =>
    ipcRenderer.invoke('connect:transfer-playback', toDeviceId),
  onConnectStatusChanged: (callback: (snapshot: any) => void) => {
    const handler = (_event: unknown, snapshot: any) => callback(snapshot);
    ipcRenderer.on('connect:status-changed', handler);
    return () => ipcRenderer.removeListener('connect:status-changed', handler);
  },
  onConnectCommand: (callback: (cmd: any) => void) => {
    const handler = (_event: unknown, cmd: any) => callback(cmd);
    ipcRenderer.on('connect:command', handler);
    return () => ipcRenderer.removeListener('connect:command', handler);
  },
  onDeepLink: (callback: (url: string) => void) => {
    const handler = (_event: unknown, url: string) => callback(url);
    ipcRenderer.on('app:deep-link', handler);
    return () => ipcRenderer.removeListener('app:deep-link', handler);
  },
});
