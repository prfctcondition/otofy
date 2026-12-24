import { startTransition } from 'react';
import { create } from 'zustand';
import {
  isSystemPlaylist,
  isUserPlaylist,
  type Track,
  type Playlist,
  type ArtistDetails,
  type FollowedArtist,
  type SavedAlbum,
  type UpdateCheckResult,
} from '../types';
import repo, { formatDurationSec } from '../db/repository';
import { usePlayerStore, cleanTrackId } from './playerStore';
import { useDownloadStore } from './downloadStore';
import { useToastStore } from './toastStore';
import { useSettingsStore } from './settingsStore';
import { areTracksDuplicate, filterUniqueTracks } from '../utils/trackUtils';
import {
  getCachedWave,
  removeTrackFromCachedWave,
  saveCachedWaveTracks,
  WAVE_PLAYLIST_ID,
} from '../services/waveService';

type TracklistSortBy = 'custom' | 'dateAdded' | 'title' | 'artist' | 'duration' | 'popularity';
type TracklistSortOrder = 'asc' | 'desc';

const durationBackfillAttempted = new Set<string>();

interface PersistedTracklistSort {
  sortBy: TracklistSortBy;
  sortOrder: TracklistSortOrder;
}

const PLAYLIST_SORT_STORAGE_KEY = 'otofy_playlist_sort_pref';
const PLAYLIST_SORT_DB_KEY = 'playlist_sort_pref';
const LIBRARY_SORT_STORAGE_KEY = 'otofy_library_sort_pref';
const LIBRARY_SORT_DB_KEY = 'library_sort_pref';
const VALID_SORT_KEYS: ReadonlySet<string> = new Set([
  'custom',
  'dateAdded',
  'title',
  'artist',
  'duration',
  'popularity',
]);
const VALID_LIBRARY_SORT_KEYS: ReadonlySet<string> = new Set([
  'recents',
  'recentlyAdded',
  'alphabetical',
]);

function parsePersistedPlaylistSort(raw: string | null | undefined): PersistedTracklistSort | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const sortBy = VALID_SORT_KEYS.has(parsed?.sortBy)
      ? (parsed.sortBy as TracklistSortBy)
      : null;
    if (!sortBy) return null;
    const sortOrder: TracklistSortOrder =
      sortBy === 'custom'
        ? 'asc'
        : parsed?.sortOrder === 'desc'
        ? 'desc'
        : 'asc';
    return { sortBy, sortOrder };
  } catch {
    return null;
  }
}

let cachedPlaylistSort: PersistedTracklistSort | null = null;
let userChangedSortThisSession = false;

function loadPersistedPlaylistSort(): PersistedTracklistSort {
  if (cachedPlaylistSort) return cachedPlaylistSort;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const parsed = parsePersistedPlaylistSort(
        window.localStorage.getItem(PLAYLIST_SORT_STORAGE_KEY)
      );
      if (parsed) {
        cachedPlaylistSort = parsed;
        return parsed;
      }
    } catch {}
  }
  return { sortBy: 'custom', sortOrder: 'asc' };
}

function savePersistedPlaylistSort(sortBy: TracklistSortBy, sortOrder: TracklistSortOrder): void {
  const payload: PersistedTracklistSort = { sortBy, sortOrder };
  cachedPlaylistSort = payload;
  userChangedSortThisSession = true;
  const serialized = JSON.stringify(payload);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PLAYLIST_SORT_STORAGE_KEY, serialized);
    } catch {}
  }
  void repo.setSetting(PLAYLIST_SORT_DB_KEY, serialized).catch(() => {});
}

function loadPersistedLibrarySort(): 'recents' | 'recentlyAdded' | 'alphabetical' {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(LIBRARY_SORT_STORAGE_KEY);
      if (raw && VALID_LIBRARY_SORT_KEYS.has(raw)) {
        return raw as 'recents' | 'recentlyAdded' | 'alphabetical';
      }
    } catch {}
  }
  return 'recents';
}

function savePersistedLibrarySort(sortBy: 'recents' | 'recentlyAdded' | 'alphabetical'): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(LIBRARY_SORT_STORAGE_KEY, sortBy);
    } catch {}
  }
  void repo.setSetting(LIBRARY_SORT_DB_KEY, sortBy).catch(() => {});
}

function resolveSortForPlaylist(
  pl: Playlist | null | undefined,
  id?: string | null
): PersistedTracklistSort {
  const targetId = id || pl?.id || '';
  const isAlbum = pl?.type === 'Album' || targetId.startsWith('album-');
  const isArtist = pl?.type === 'Artist' || targetId.startsWith('artist-');
  const isWave = targetId === 'view-my-wave' || targetId === WAVE_PLAYLIST_ID;

  if (isAlbum || isWave) {
    return { sortBy: 'custom', sortOrder: 'asc' };
  }
  if (isArtist) {
    return { sortBy: 'popularity', sortOrder: 'desc' };
  }
  return loadPersistedPlaylistSort();
}

const INITIAL_PLAYLIST_SORT = loadPersistedPlaylistSort();
const INITIAL_LIBRARY_SORT = loadPersistedLibrarySort();

export const DEFAULT_INITIAL_PLAYLISTS: Playlist[] = [
  {
    id: 'pl-liked',
    title: 'Liked Songs',
    type: 'Playlist',
    creator: 'You',
    songCount: 0,
    duration: '0m',
    isPinned: true,
    iconName: 'heart',
    gradientFrom: '#2C303B',
    gradientTo: '#13151A',
    description: 'Your personal collection of saved and favorite songs.',
  },
  {
    id: 'pl-downloads',
    title: 'Downloads',
    type: 'Playlist',
    creator: 'System',
    songCount: 0,
    duration: '0m',
    isPinned: true,
    iconName: 'download',
    gradientFrom: '#10B981',
    gradientTo: '#059669',
    description: 'Tracks downloaded to your local device for offline listening.',
  },
];

export interface NavigationSnapshot {
  currentView: 'home' | 'playlist' | 'search' | 'catalog' | 'settings' | 'stats';
  selectedPlaylistId: string;
  viewingPlaylist: Playlist | null;
  currentPlaylistTracks: Track[];
  currentArtistDetails: ArtistDetails | null;
  scrollTop?: number;
  cachedAt?: number;
}

const MAX_HISTORY_ENTRIES = 15;
// Smart LRU memory cache: keep up to 6 recent screens instant in RAM (zero DB/network reload on Back),
// capped at 6000 track refs and 10 min TTL so huge playlists never sit around as dead memory.
const MAX_CACHED_TRACK_SNAPSHOTS = 6;
const MAX_CACHED_TRACK_BUDGET = 6000;
const HISTORY_CACHE_TTL_MS = 10 * 60 * 1000;
let selectPlaylistRequestSeq = 0;
let restoreScrollSeq = 0;
let activeScrollGetter: (() => number) | null = null;

export function registerScrollGetter(getter: (() => number) | null): void {
  activeScrollGetter = getter;
}

const readLiveScrollTop = (): number => {
  try {
    const val = activeScrollGetter?.() ?? 0;
    return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  } catch {
    return 0;
  }
};

const stampLeavingScroll = (entries: NavigationSnapshot[], activeIdx: number): NavigationSnapshot[] => {
  if (activeIdx < 0 || activeIdx >= entries.length) return entries;
  const scrollTop = readLiveScrollTop();
  const next = [...entries];
  next[activeIdx] = {
    ...next[activeIdx],
    scrollTop,
    cachedAt: next[activeIdx].cachedAt ?? Date.now(),
  };
  return next;
};

const trimHistorySnapshots = (entries: NavigationSnapshot[], activeIndex?: number): NavigationSnapshot[] => {
  const sliced =
    entries.length > MAX_HISTORY_ENTRIES
      ? entries.slice(entries.length - MAX_HISTORY_ENTRIES)
      : [...entries];
  const shift = entries.length - sliced.length;
  const keepIdx =
    typeof activeIndex === 'number'
      ? Math.max(0, Math.min(sliced.length - 1, activeIndex - shift))
      : sliced.length - 1;

  const now = Date.now();
  // Sort non-active entries with cached data from newest (most recently visited) to oldest
  const cachedCandidates = sliced
    .map((entry, idx) => ({ entry, idx }))
    .filter(
      ({ entry, idx }) =>
        idx !== keepIdx && (entry.currentPlaylistTracks.length > 0 || Boolean(entry.currentArtistDetails))
    )
    .sort((a, b) => (b.entry.cachedAt ?? 0) - (a.entry.cachedAt ?? 0));

  let keptCount = 0;
  let keptTracks = sliced[keepIdx]?.currentPlaylistTracks.length ?? 0;

  for (const { entry, idx } of cachedCandidates) {
    const ageMs = now - (entry.cachedAt ?? now);
    const trackCount = entry.currentPlaylistTracks.length;
    const withinLimits =
      keptCount < MAX_CACHED_TRACK_SNAPSHOTS &&
      keptTracks + trackCount <= MAX_CACHED_TRACK_BUDGET &&
      ageMs <= HISTORY_CACHE_TTL_MS;

    if (withinLimits) {
      keptCount++;
      keptTracks += trackCount;
    } else {
      // Evict heavy track arrays while preserving metadata & scrollTop for seamless Back reload
      sliced[idx] = {
        ...entry,
        currentPlaylistTracks: [],
        currentArtistDetails: null,
        cachedAt: undefined,
      };
    }
  }
  return sliced;
};

const pushHistoryEntry = (
  state: LibraryState,
  newSnapshot: NavigationSnapshot
): { history: NavigationSnapshot[]; historyIndex: number } => {
  const stampedSnapshot: NavigationSnapshot = {
    ...newSnapshot,
    scrollTop: 0,
    cachedAt: Date.now(),
  };
  const current = state.history[state.historyIndex];
  const isSameEntry =
    current &&
    current.currentView === stampedSnapshot.currentView &&
    ((current.currentView !== 'playlist' && stampedSnapshot.currentView !== 'playlist') ||
      current.selectedPlaylistId === stampedSnapshot.selectedPlaylistId ||
      (current.viewingPlaylist?.id && current.viewingPlaylist.id === stampedSnapshot.viewingPlaylist?.id) ||
      (current.viewingPlaylist?.title &&
        stampedSnapshot.viewingPlaylist?.title &&
        current.viewingPlaylist.title.toLowerCase() === stampedSnapshot.viewingPlaylist.title.toLowerCase()));

  if (isSameEntry) {
    const updated = [...state.history];
    updated[state.historyIndex] = {
      ...stampedSnapshot,
      // Keep current scrollTop when enriching the same view in place (e.g. optimistic -> loaded artist tracks)
      scrollTop: current.scrollTop ?? readLiveScrollTop(),
    };
    const trimmed = trimHistorySnapshots(updated, state.historyIndex);
    const shift = updated.length - trimmed.length;
    return {
      history: trimmed,
      historyIndex: Math.max(0, state.historyIndex - shift),
    };
  }

  // Save the scroll position of the screen we are leaving right before pushing the new entry
  const withLeavingScroll = stampLeavingScroll(state.history, state.historyIndex);
  const combined = [...withLeavingScroll.slice(0, state.historyIndex + 1), stampedSnapshot];
  const nextHistory = trimHistorySnapshots(combined, combined.length - 1);
  return {
    history: nextHistory,
    historyIndex: nextHistory.length - 1,
  };
};

interface LibraryState {
  playlists: Playlist[];
  selectedPlaylistId: string;
  currentPlaylistTracks: Track[];
  viewingPlaylist: Playlist | null;
  currentView: 'home' | 'playlist' | 'search' | 'catalog' | 'settings' | 'stats';
  viewportMode: 'desktop' | 'mobile';
  isSidebarCollapsed: boolean;
  isRightPanelOpen: boolean;
  selectedFilter: string;
  globalSearch: string;
  playlistSearch: string;
  isPlaylistSearchVisible: boolean;
  mobileActiveTab: 'home' | 'search' | 'library';
  isDbReady: boolean;
  currentArtistDetails: ArtistDetails | null;
  isLoadingTracks: boolean;

  // Followed artists & Saved albums
  followedArtists: FollowedArtist[];
  savedAlbums: SavedAlbum[];

  // Tracklist Sorting
  tracklistSortBy: 'custom' | 'dateAdded' | 'title' | 'artist' | 'duration' | 'popularity';
  tracklistSortOrder: 'asc' | 'desc';

  // Library Sidebar Sorting
  librarySortBy: 'recents' | 'recentlyAdded' | 'alphabetical';

  // Navigation History
  history: NavigationSnapshot[];
  historyIndex: number;
  pendingRestoreScroll: { scrollTop: number; seq: number } | null;

  // Modal states
  isEqModalOpen: boolean;
  isShareModalOpen: boolean;
  isImportModalOpen: boolean;
  importModalInitialTab: 'oto' | 'spotify' | 'yt' | 'sc' | 'otofy' | null;
  isCreatePlaylistModalOpen: boolean;
  createPlaylistInitialTracks: Track[] | null;
  isSyncModalOpen: boolean;
  isLyricsModalOpen: boolean;
  isQueueOpen: boolean;
  isFullscreenLyrics: boolean;
  isUpdateModalOpen: boolean;
  updateInfo: UpdateCheckResult | null;
}

interface LibraryActions {
  loadLibrary: () => Promise<void>;
  selectPlaylist: (id: string) => Promise<void>;
  toggleLike: (trackId: string, trackData?: Track) => Promise<void>;
  setTracksLiked: (tracks: Track[], liked: boolean) => Promise<number>;
  createPlaylist: (data: { title: string; creator?: string; iconName?: string; gradientFrom?: string; gradientTo?: string; description?: string; artworkUrl?: string }) => Promise<Playlist>;
  deletePlaylist: (id: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, track: Track) => Promise<boolean>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  updatePlaylistTracks: (playlistId: string, updatedTracks: Track[]) => Promise<void>;
  setCurrentView: (view: 'home' | 'playlist' | 'search' | 'catalog' | 'settings' | 'stats') => void;
  openStats: () => void;
  openCatalog: () => void;
  openSettings: () => void;
  navigateBack: () => void;
  navigateForward: () => void;
  clearPendingRestoreScroll: () => void;
  setViewportMode: (mode: 'desktop' | 'mobile') => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleRightPanel: () => void;
  setSelectedFilter: (filter: string) => void;
  setGlobalSearch: (query: string) => void;
  setPlaylistSearch: (query: string) => void;
  togglePlaylistSearch: () => void;
  setMobileActiveTab: (tab: 'home' | 'search' | 'library') => void;
  refreshPlaylistTracks: () => Promise<void>;
  setCustomPlaylistView: (title: string, tracks: Track[], options?: Partial<Playlist>) => void;
  setCurrentArtistDetails: (details: ArtistDetails | null) => void;
  setIsLoadingTracks: (loading: boolean) => void;
  saveViewingPlaylistToLibrary: () => Promise<void>;
  toggleFollowArtist: (artist: { name: string; avatarUrl?: string; browseId?: string; source?: 'YT' | 'SC' }) => Promise<boolean>;
  syncWaveArtists: (artists: string[], avatars?: Record<string, string>, newlyAddedNames?: string[]) => Promise<void>;
  isArtistFollowed: (name: string) => boolean;
  toggleSaveAlbum: (album: {
    id: string;
    title: string;
    artist: string;
    artworkUrl?: string;
    year?: string;
    source?: 'YT' | 'SC';
    playlistId?: string;
    totalTracks?: number;
    tracks?: Track[];
  }) => Promise<boolean>;
  isAlbumSaved: (id: string, title?: string, artist?: string) => boolean;
  recordEntityPlayed: (id: string, type: 'playlist' | 'artist' | 'album') => Promise<void>;
  recordEntityOpened: (id: string, type: 'playlist' | 'artist' | 'album') => Promise<void>;
  updateTracksPopularity: (popularityMap: Record<string, number>) => Promise<void>;
  patchTrackDuration: (trackId: string, durationSec: number) => Promise<void>;
  clearListeningHistory: () => Promise<void>;
  refreshHistoryTracks: () => Promise<void>;
  setTracklistSort: (sortBy: 'custom' | 'dateAdded' | 'title' | 'artist' | 'duration' | 'popularity', order?: 'asc' | 'desc') => void;
  reorderCurrentPlaylistTracks: (sourceIds: string | string[], targetId: string, position?: 'above' | 'below') => Promise<void>;
  setLibrarySortBy: (sortBy: 'recents' | 'recentlyAdded' | 'alphabetical') => void;
  createPlaylistFromTracks: (title: string, tracks: Track[]) => Promise<Playlist>;
  importMatchedPlaylistBatch: (
    playlistMeta: Partial<Playlist> & { title: string },
    tracks: Track[]
  ) => Promise<{ playlist: Playlist; tracks: Track[] }>;
  renamePlaylist: (id: string, newTitle: string) => Promise<void>;
  updatePlaylistDetails: (
    id: string,
    updates: {
      title?: string;
      description?: string;
      gradientFrom?: string;
      gradientTo?: string;
      artworkUrl?: string | null;
    }
  ) => Promise<void>;
  togglePinPlaylist: (id: string) => Promise<void>;
  reorderPlaylists: (sourceId: string, targetId: string) => Promise<void>;
  clearAndRefreshAllCollections: () => Promise<void>;
  syncCloudLibrary: (options?: { silent?: boolean }) => Promise<void>;

  // Modal toggles
  toggleEqModal: () => void;
  toggleShareModal: () => void;
  toggleImportModal: () => void;
  openImportModal: (initialTab?: 'oto' | 'spotify' | 'yt' | 'sc' | 'otofy') => void;
  closeImportModal: () => void;
  toggleCreatePlaylistModal: () => void;
  openCreatePlaylistModal: (initialTracks?: Track[]) => void;
  closeCreatePlaylistModal: () => void;
  toggleSyncModal: () => void;
  toggleLyricsModal: () => void;
  setIsLyricsModalOpen: (val: boolean) => void;
  toggleQueue: () => void;
  toggleFullscreenLyrics: () => void;
  setFullscreenLyrics: (val: boolean) => void;
  openUpdateModal: (info: UpdateCheckResult) => void;
  closeUpdateModal: () => void;
}

export const useLibraryStore = create<LibraryState & LibraryActions>()((set, get) => ({
  playlists: DEFAULT_INITIAL_PLAYLISTS,
  followedArtists: [],
  savedAlbums: [],
  selectedPlaylistId: 'pl-liked',
  currentPlaylistTracks: [],
  viewingPlaylist: null,
  currentView: 'home',
  viewportMode: 'desktop',
  isSidebarCollapsed: false,
  isRightPanelOpen: false,
  selectedFilter: 'All',
  globalSearch: '',
  playlistSearch: '',
  isPlaylistSearchVisible: false,
  mobileActiveTab: 'home',
  isDbReady: false,
  currentArtistDetails: null,
  isLoadingTracks: false,
  setIsLoadingTracks: (isLoadingTracks) => set({ isLoadingTracks }),

  // Tracklist & Library sorting
  tracklistSortBy: INITIAL_PLAYLIST_SORT.sortBy,
  tracklistSortOrder: INITIAL_PLAYLIST_SORT.sortOrder,
  librarySortBy: INITIAL_LIBRARY_SORT,

  history: [
    {
      currentView: 'home',
      selectedPlaylistId: 'pl-liked',
      viewingPlaylist: null,
      currentPlaylistTracks: [],
      currentArtistDetails: null,
      scrollTop: 0,
      cachedAt: Date.now(),
    },
  ],
  historyIndex: 0,
  pendingRestoreScroll: null,
  clearPendingRestoreScroll: () => set({ pendingRestoreScroll: null }),

  isEqModalOpen: false,
  isShareModalOpen: false,
  isImportModalOpen: false,
  importModalInitialTab: null,
  isCreatePlaylistModalOpen: false,
  createPlaylistInitialTracks: null,
  isSyncModalOpen: false,
  isLyricsModalOpen: true,
  isQueueOpen: false,
  isFullscreenLyrics: false,
  isUpdateModalOpen: false,
  updateInfo: null,
  openUpdateModal: (info) => set({ isUpdateModalOpen: true, updateInfo: info }),
  closeUpdateModal: () => set({ isUpdateModalOpen: false }),

  loadLibrary: async () => {
    try {
      let [playlists, followedArtists, savedAlbums, savedOrderJson, savedPlaylistSortJson, savedLibrarySort] = await Promise.all([
        repo.getPlaylists(),
        repo.getFollowedArtists(),
        repo.getSavedAlbums(),
        repo.getSetting('playlist_order'),
        repo.getSetting(PLAYLIST_SORT_DB_KEY),
        repo.getSetting(LIBRARY_SORT_DB_KEY),
      ]);

      const dbPlaylistSort = parsePersistedPlaylistSort(savedPlaylistSortJson);
      if (dbPlaylistSort && !userChangedSortThisSession) {
        cachedPlaylistSort = dbPlaylistSort;
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            window.localStorage.setItem(PLAYLIST_SORT_STORAGE_KEY, JSON.stringify(dbPlaylistSort));
          } catch {}
        }
      }
      const hydratedLibrarySort =
        savedLibrarySort && VALID_LIBRARY_SORT_KEYS.has(savedLibrarySort)
          ? (savedLibrarySort as 'recents' | 'recentlyAdded' | 'alphabetical')
          : get().librarySortBy;

      if (playlists.length === 0) {
        await repo.createPlaylist(DEFAULT_INITIAL_PLAYLISTS[0]);
        await repo.createPlaylist(DEFAULT_INITIAL_PLAYLISTS[1]);
        playlists = await repo.getPlaylists();
      } else {
        const hasDownloads = playlists.some((p) => p.id === 'pl-downloads');
        if (!hasDownloads) {
          await repo.createPlaylist(DEFAULT_INITIAL_PLAYLISTS[1]);
          playlists = await repo.getPlaylists();
        }
      }

      // Migrate legacy Artist/Album entries in db.playlists into followedArtists / savedAlbums
      let migratedAny = false;
      const cleanPlaylists: Playlist[] = [];
      for (const pl of playlists) {
        if (pl.type === 'Artist') {
          migratedAny = true;
          if (!followedArtists.some((a) => a.name.toLowerCase() === pl.title.toLowerCase())) {
            followedArtists.push({
              id: pl.id,
              name: pl.title,
              avatarUrl: pl.artworkUrl,
              followedAt: typeof pl.createdAt === 'number' ? pl.createdAt : Date.now(),
              lastOpenedAt: typeof pl.lastOpenedAt === 'number' ? pl.lastOpenedAt : undefined,
            });
          }
          await repo.deletePlaylist(pl.id);
        } else if (pl.type === 'Album') {
          migratedAny = true;
          if (!savedAlbums.some((a) => a.id === pl.id || a.title.toLowerCase() === pl.title.toLowerCase())) {
            savedAlbums.push({
              id: pl.id,
              title: pl.title,
              artist: pl.creator || 'Unknown Artist',
              artworkUrl: pl.artworkUrl || '',
              source: 'YT',
              savedAt: typeof pl.createdAt === 'number' ? pl.createdAt : Date.now(),
              lastOpenedAt: typeof pl.lastOpenedAt === 'number' ? pl.lastOpenedAt : undefined,
            });
          }
          await repo.deletePlaylist(pl.id);
        } else if (pl.id === 'pl-yt-liked' || pl.id === 'pl-sc-likes') {
          migratedAny = true;
          await repo.deletePlaylist(pl.id);
        } else {
          cleanPlaylists.push(pl);
        }
      }
      if (migratedAny) {
        playlists = cleanPlaylists;
        await repo.setFollowedArtists(followedArtists);
        await repo.setSavedAlbums(savedAlbums);
      }


      const likedPl = playlists.find((p) => p.id === 'pl-liked');
      if (likedPl && (likedPl.gradientFrom === '#4F46E5' || likedPl.gradientTo === '#9333EA')) {
        await repo.updatePlaylist('pl-liked', { gradientFrom: '#2C303B', gradientTo: '#13151A' });
        likedPl.gradientFrom = '#2C303B';
        likedPl.gradientTo = '#13151A';
      }

      // Restore custom playlist order if saved
      if (savedOrderJson) {
        try {
          const order: string[] = JSON.parse(savedOrderJson);
          playlists.sort((a, b) => {
            const idxA = order.indexOf(a.id);
            const idxB = order.indexOf(b.id);
            if (idxA !== -1 && idxB !== -1) return idxA - idxB;
            if (idxA !== -1) return -1;
            if (idxB !== -1) return 1;
            return 0;
          });
        } catch {}
      }

      // Ensure pinned items are always at top
      playlists.sort((a, b) => {
        if (a.isPinned && !b.isPinned) return -1;
        if (!a.isPinned && b.isPinned) return 1;
        return 0;
      });

      // Heal any legacy corruptions in savedAlbums
      let albumsChanged = false;
      const healedAlbums: SavedAlbum[] = savedAlbums.map((alb) => {
        let id = alb.id;
        let title = alb.title;
        let changed = false;

        if (id.startsWith('album-')) {
          const stripped = id.replace(/^album[-_]/i, '');
          if (stripped.toLowerCase().startsWith('mpreb_') || stripped.startsWith('OLAK') || stripped.startsWith('FEmusic_')) {
            id = stripped;
            changed = true;
          }
        }
        if (id.toLowerCase().startsWith('mpreb_') && !id.startsWith('MPREb_')) {
          id = 'MPREb_' + id.slice(6);
          changed = true;
        }

        if (
          title.toLowerCase().startsWith('album-mpreb_') ||
          title.toLowerCase().startsWith('mpreb_') ||
          title.toLowerCase().startsWith('album-olak') ||
          title.toLowerCase().startsWith('olak')
        ) {
          title = 'Album';
          changed = true;
        }

        if (changed) albumsChanged = true;
        return {
          ...alb,
          id,
          title,
          artworkUrl: alb.artworkUrl || '',
          source: alb.source || 'YT',
        };
      });

      if (albumsChanged) {
        await repo.setSavedAlbums(healedAlbums);
      }

      // Sync My Wave favorite artists into Library -> Artists (idempotent, respects manual unfollows)
      const { favoriteArtists: waveFavArtists = [], favoriteArtistAvatars: waveFavAvatars = {} } = useSettingsStore.getState();
      if (waveFavArtists.length > 0) {
        const merged = mergeWaveArtistsIntoFollowed(followedArtists, waveFavArtists, waveFavAvatars);
        if (merged.changed) {
          followedArtists = merged.next;
          await repo.setFollowedArtists(followedArtists);
        }
      }

      const resolvedStartupSort = resolveSortForPlaylist(get().viewingPlaylist, get().selectedPlaylistId);
      set({
        playlists,
        followedArtists,
        savedAlbums: healedAlbums,
        isDbReady: true,
        tracklistSortBy: resolvedStartupSort.sortBy,
        tracklistSortOrder: resolvedStartupSort.sortOrder,
        librarySortBy: hydratedLibrarySort,
      });
      await get().refreshPlaylistTracks();

      // Seamless background sync on startup if accounts are connected
      if (window.electronAPI?.getAccountStatus) {
        window.electronAPI.getAccountStatus().then((status) => {
          if (status?.youtube?.connected || status?.soundcloud?.connected) {
            setTimeout(() => {
              get().syncCloudLibrary({ silent: true });
            }, 1200);
          }
        }).catch(() => {});
      }
    } catch (err) {
      console.warn('[Library] Failed to load from DB:', err);
      set({ playlists: DEFAULT_INITIAL_PLAYLISTS, followedArtists: [], savedAlbums: [], currentPlaylistTracks: [], isDbReady: true });
    }
  },

  selectPlaylist: async (id) => {
    const reqSeq = ++selectPlaylistRequestSeq;
    let pl = get().playlists.find((p) => p.id === id) || null;
    let tracks: Track[] = [];

    if (id === 'pl-downloads') {
      tracks = await useDownloadStore.getState().loadDownloadedTracks();
      if (!pl) {
        pl = DEFAULT_INITIAL_PLAYLISTS.find((p) => p.id === 'pl-downloads') || null;
      }
      if (pl) {
        pl = { ...pl, songCount: tracks.length };
      }
    } else if (id === 'pl-cached') {
      tracks = usePlayerStore.getState().getCachedTracks();
      pl = {
        id: 'pl-cached',
        title: 'Cached Songs',
        type: 'Playlist',
        creator: 'System',
        songCount: tracks.length,
        duration: `${tracks.length} tracks`,
        isPinned: true,
        iconName: 'music',
        gradientFrom: '#06B6D4',
        gradientTo: '#0284C7',
        description: 'Songs cached during your current session for offline playback.',
      };
    } else if (id === 'pl-history') {
      try {
        tracks = await repo.getHistoryTracks();
      } catch {
        tracks = [];
      }
      pl = {
        id: 'pl-history',
        title: 'Listening History',
        type: 'Playlist',
        creator: 'You',
        songCount: tracks.length,
        duration: `${tracks.length} tracks`,
        isPinned: false,
        iconName: 'history',
        gradientFrom: '#334155',
        gradientTo: '#142347',
        description: 'Your last 100 played tracks',
      };
    } else if (id === 'view-my-wave' || id === WAVE_PLAYLIST_ID) {
      const favArtists = useSettingsStore.getState().favoriteArtists || [];
      tracks = getCachedWave(favArtists) || [];
      pl = {
        id: 'view-my-wave',
        title: 'Моя волна',
        type: 'Playlist',
        creator: 'Otofy',
        songCount: tracks.length,
        duration: `${tracks.length} tracks`,
        isPinned: false,
        iconName: 'waves',
        gradientFrom: '#1E293B',
        gradientTo: '#142347',
        description: favArtists.length > 0 ? `На основе: ${favArtists.join(', ')}` : 'Бесконечный поток музыки',
      };
    } else {
      try {
        tracks = await repo.getPlaylistTracks(id);
      } catch {
        tracks = [];
      }
    }

    if (reqSeq !== selectPlaylistRequestSeq) return;

    const state = get();
    const { sortBy: nextSortBy, sortOrder: nextSortOrder } = resolveSortForPlaylist(pl, id);

    const snapshot: NavigationSnapshot = {
      currentView: 'playlist',
      selectedPlaylistId: id,
      viewingPlaylist: pl,
      currentPlaylistTracks: tracks,
      currentArtistDetails: null,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);

    startTransition(() => {
      set({
        selectedPlaylistId: id,
        viewingPlaylist: pl,
        currentPlaylistTracks: tracks,
        currentView: 'playlist',
        currentArtistDetails: null,
        tracklistSortBy: nextSortBy,
        tracklistSortOrder: nextSortOrder,
        ...historyUpdate,
      });
    });

    // Silently backfill any tracks that were saved with 0:00 duration
    const missingDurationTracks = tracks.filter(
      (t) =>
        (!t.durationSec || t.durationSec <= 0 || t.duration === '0:00') &&
        t.source === 'YT' &&
        !durationBackfillAttempted.has(t.id)
    );
    if (missingDurationTracks.length > 0 && window.electronAPI?.resolveTracksDuration) {
      missingDurationTracks.forEach((t) => durationBackfillAttempted.add(t.id));
      const payload = missingDurationTracks.slice(0, 40).map((t) => ({
        id: t.id,
        sourceId: t.sourceId,
        source: t.source as 'YT' | 'SC',
      }));
      void window.electronAPI
        .resolveTracksDuration(payload)
        .then(async (durMap) => {
          if (!durMap || Object.keys(durMap).length === 0) return;

          // Persist to IndexedDB
          const toPersist: Track[] = [];
          for (const t of missingDurationTracks) {
            const vid = t.sourceId || t.id;
            const resolvedSec = durMap[t.id] || (vid ? durMap[vid] : 0);
            if (typeof resolvedSec === 'number' && resolvedSec > 0) {
              toPersist.push({
                ...t,
                durationSec: Math.round(resolvedSec),
                duration: formatDurationSec(resolvedSec),
              });
            }
          }
          if (toPersist.length === 0) return;
          await repo.putTracks(toPersist).catch(() => {});

          // Patch in-memory currentPlaylistTracks if still viewing
          const cur = get().currentPlaylistTracks;
          let changed = false;
          const next = cur.map((t) => {
            const vid = t.sourceId || t.id;
            const resolvedSec = durMap[t.id] || (vid ? durMap[vid] : 0);
            if (
              typeof resolvedSec === 'number' &&
              resolvedSec > 0 &&
              (!t.durationSec || t.durationSec <= 0 || t.duration === '0:00')
            ) {
              changed = true;
              return {
                ...t,
                durationSec: Math.round(resolvedSec),
                duration: formatDurationSec(resolvedSec),
              };
            }
            return t;
          });
          if (changed) {
            set({ currentPlaylistTracks: next });
          }
        })
        .catch(() => {});
    }
  },

  setCustomPlaylistView: (title: string, tracks: Track[], options?: Partial<Playlist>) => {
    const customId = options?.id || `view-${Date.now()}`;
    const customPlaylist: Playlist = {
      id: customId,
      title,
      type: options?.type || 'Playlist',
      creator: options?.creator || 'Otofy Mix',
      songCount: options?.songCount ?? tracks.length,
      duration: options?.duration || `${tracks.length} tracks`,
      iconName: options?.iconName || 'music',
      gradientFrom: options?.gradientFrom || '#3B82F6',
      gradientTo: options?.gradientTo || '#8B5CF6',
      artworkUrl: options?.artworkUrl,
      description: options?.description,
      // Preserve external profile/release links, source, releaseType, and sync metadata
      externalUrl: options?.externalUrl,
      playlistId: options?.playlistId,
      source: options?.source,
      releaseType: options?.releaseType,
      isSynced: options?.isSynced,
      syncSource: options?.syncSource,
      isPinned: options?.isPinned,
    };

    const state = get();
    const { sortBy: nextSortBy, sortOrder: nextSortOrder } = resolveSortForPlaylist(customPlaylist, customId);

    const currentArtistDetails = options?.type === 'Artist' ? state.currentArtistDetails : null;
    const snapshot: NavigationSnapshot = {
      currentView: 'playlist',
      selectedPlaylistId: customId,
      viewingPlaylist: customPlaylist,
      currentPlaylistTracks: tracks,
      currentArtistDetails,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);

    // ONLY set viewing state; do NOT insert into playlists (sidebar)
    set({
      viewingPlaylist: customPlaylist,
      selectedPlaylistId: customId,
      currentPlaylistTracks: tracks,
      currentView: 'playlist',
      currentArtistDetails,
      tracklistSortBy: nextSortBy,
      tracklistSortOrder: nextSortOrder,
      ...historyUpdate,
    });

    // Silently backfill any tracks with missing 0:00 duration on artist/album/custom views
    const missingDurationTracks = tracks.filter(
      (t) =>
        (!t.durationSec || t.durationSec <= 0 || t.duration === '0:00') &&
        t.source === 'YT' &&
        !durationBackfillAttempted.has(t.id)
    );
    if (missingDurationTracks.length > 0 && window.electronAPI?.resolveTracksDuration) {
      missingDurationTracks.forEach((t) => durationBackfillAttempted.add(t.id));
      const payload = missingDurationTracks.slice(0, 40).map((t) => ({
        id: t.id,
        sourceId: t.sourceId,
        source: t.source as 'YT' | 'SC',
      }));
      void window.electronAPI
        .resolveTracksDuration(payload)
        .then((durMap) => {
          if (!durMap || Object.keys(durMap).length === 0) return;
          if (get().selectedPlaylistId !== customId) return;
          const cur = get().currentPlaylistTracks;
          let changed = false;
          const next = cur.map((t) => {
            const vid = t.sourceId || t.id;
            const resolvedSec = durMap[t.id] || (vid ? durMap[vid] : 0);
            if (
              typeof resolvedSec === 'number' &&
              resolvedSec > 0 &&
              (!t.durationSec || t.durationSec <= 0 || t.duration === '0:00')
            ) {
              changed = true;
              return {
                ...t,
                durationSec: Math.round(resolvedSec),
                duration: formatDurationSec(resolvedSec),
              };
            }
            return t;
          });
          if (changed) {
            set({ currentPlaylistTracks: next });
          }
        })
        .catch(() => {});
    }
  },

  setCurrentArtistDetails: (details) => set({ currentArtistDetails: details }),

  saveViewingPlaylistToLibrary: async () => {
    const { viewingPlaylist, currentPlaylistTracks, playlists } = get();
    if (!viewingPlaylist) return;

    if (viewingPlaylist.type === 'Artist') {
      const currentArtist = get().currentArtistDetails;
      await get().toggleFollowArtist({
        name: viewingPlaylist.title,
        avatarUrl: viewingPlaylist.artworkUrl || currentArtist?.avatarUrl,
        browseId: currentArtist?.channelId || currentArtist?.browseId,
        source: currentArtist?.source || 'YT',
      });
      return;
    }

    if (viewingPlaylist.type === 'Album') {
      const cleanId = viewingPlaylist.id.replace(/^album[-_]/i, '').trim();
      const cleanTitle = viewingPlaylist.title.trim();
      const artist = viewingPlaylist.creator?.split('•')[0]?.trim() || viewingPlaylist.creator || 'Artist';
      const yearMatch = viewingPlaylist.creator?.match(/•\s*(\d{4})/);
      const year = yearMatch ? yearMatch[1] : undefined;

      await get().toggleSaveAlbum({
        id: cleanId,
        playlistId: (viewingPlaylist as any).playlistId,
        title: cleanTitle,
        artist,
        artworkUrl: viewingPlaylist.artworkUrl || currentPlaylistTracks[0]?.artworkUrl || '',
        year,
        totalTracks: currentPlaylistTracks.length,
        tracks: currentPlaylistTracks,
      });
      return;
    }

    const existing = playlists.find(
      (p) =>
        p.id === viewingPlaylist.id ||
        (p.title && viewingPlaylist.title && p.title.toLowerCase().trim() === viewingPlaylist.title.toLowerCase().trim())
    );

    if (existing) {
      if (existing.id !== 'pl-liked') {
        await repo.deletePlaylist(existing.id);
        const updated = await repo.getPlaylists();
        set({ playlists: updated });
        useToastStore.getState().info('Playlist Removed', `"${viewingPlaylist.title}" was removed from your library.`);
      }
      return;
    }

    const saved = await repo.createPlaylist({
      id: `pl-${Date.now()}`,
      title: viewingPlaylist.title,
      type: 'Playlist',
      creator: viewingPlaylist.creator || 'Otofy',
      songCount: currentPlaylistTracks.length,
      duration: viewingPlaylist.duration || `${currentPlaylistTracks.length} tracks`,
      iconName: viewingPlaylist.iconName || 'music',
      gradientFrom: viewingPlaylist.gradientFrom || '#6366F1',
      gradientTo: viewingPlaylist.gradientTo || '#9333EA',
      artworkUrl: viewingPlaylist.artworkUrl || currentPlaylistTracks[0]?.artworkUrl,
      description: viewingPlaylist.description,
    });

    const uniqueTracks = filterUniqueTracks(currentPlaylistTracks);
    await repo.putTracks(uniqueTracks);
    await repo.addTracksToPlaylist(saved.id, uniqueTracks.map((t) => t.id));

    const updated = await repo.getPlaylists();
    set({
      playlists: updated,
      selectedPlaylistId: saved.id,
      viewingPlaylist: saved,
    });
    useToastStore.getState().success('Saved to Library', `"${saved.title}" was added to your library.`);
  },

  toggleFollowArtist: async (artist) => {
    const cleanName = artist.name.trim();
    const id = artist.browseId?.startsWith('UC') ? artist.browseId : cleanName.toLowerCase().replace(/\s+/g, '-');
    const existing = get().followedArtists;
    const isFollowed = existing.some(
      (a) =>
        a.id === id ||
        (artist.browseId && a.browseId === artist.browseId) ||
        a.name.toLowerCase() === cleanName.toLowerCase()
    );
    let nextArtists: FollowedArtist[];
    const unfollowedSet = loadUnfollowedWaveArtists();
    const lowerName = cleanName.toLowerCase();
    if (isFollowed) {
      nextArtists = existing.filter(
        (a) =>
          a.id !== id &&
          (!artist.browseId || a.browseId !== artist.browseId) &&
          a.name.toLowerCase() !== lowerName
      );
      unfollowedSet.add(lowerName);
      saveUnfollowedWaveArtists(unfollowedSet);
      useToastStore.getState().info('Unfollowed', `Removed "${cleanName}" from your followed artists.`);
    } else {
      const newArtist: FollowedArtist = {
        id,
        name: cleanName,
        avatarUrl: artist.avatarUrl,
        browseId: artist.browseId,
        source: artist.source || 'YT',
        followedAt: Date.now(),
        lastOpenedAt: Date.now(),
      };
      nextArtists = [newArtist, ...existing];
      if (unfollowedSet.delete(lowerName)) {
        saveUnfollowedWaveArtists(unfollowedSet);
      }
      useToastStore.getState().success('Following', `"${cleanName}" added to your followed artists.`);
    }
    await repo.setFollowedArtists(nextArtists);
    set({ followedArtists: nextArtists });
    return !isFollowed;
  },

  syncWaveArtists: async (artists, avatars, newlyAddedNames) => {
    if (!artists || artists.length === 0) return;
    if (newlyAddedNames && newlyAddedNames.length > 0) {
      const unfollowedSet = loadUnfollowedWaveArtists();
      let setChanged = false;
      for (const n of newlyAddedNames) {
        if (unfollowedSet.delete(n.trim().toLowerCase())) setChanged = true;
      }
      if (setChanged) saveUnfollowedWaveArtists(unfollowedSet);
    }
    const merged = mergeWaveArtistsIntoFollowed(get().followedArtists, artists, avatars);
    if (!merged.changed) return;
    await repo.setFollowedArtists(merged.next);
    set({ followedArtists: merged.next });
  },

  isArtistFollowed: (name) => {
    const clean = name.trim().toLowerCase();
    return get().followedArtists.some((a) => a.name.toLowerCase() === clean || a.id === clean.replace(/\s+/g, '-'));
  },

  toggleSaveAlbum: async (album) => {
    const cleanId = album.id.replace(/^album[-_]/i, '').trim();
    const cleanTitle = album.title.trim();
    const cleanArtist = album.artist.trim();
    const existing = get().savedAlbums;
    const isSaved = existing.some((a) => {
      const savedCleanId = a.id.replace(/^album[-_]/i, '').trim();
      if (cleanId && (savedCleanId === cleanId || a.id === album.id || (album.playlistId && a.playlistId === album.playlistId))) {
        return true;
      }
      if (cleanTitle && a.title.toLowerCase().trim() === cleanTitle.toLowerCase()) {
        if (!cleanArtist || !a.artist) return true;
        return a.artist.toLowerCase().trim() === cleanArtist.toLowerCase();
      }
      return false;
    });

    let nextAlbums: SavedAlbum[];
    if (isSaved) {
      nextAlbums = existing.filter((a) => {
        const savedCleanId = a.id.replace(/^album[-_]/i, '').trim();
        if (cleanId && (savedCleanId === cleanId || a.id === album.id || (album.playlistId && a.playlistId === album.playlistId))) {
          return false;
        }
        if (cleanTitle && a.title.toLowerCase().trim() === cleanTitle.toLowerCase()) {
          if (!cleanArtist || !a.artist) return false;
          if (a.artist.toLowerCase().trim() === cleanArtist.toLowerCase()) return false;
        }
        return true;
      });
      useToastStore.getState().info('Album Removed', `"${cleanTitle}" was removed from your albums.`);
    } else {
      const newAlbum: SavedAlbum = {
        id: cleanId,
        playlistId: album.playlistId,
        title: cleanTitle,
        artist: cleanArtist,
        artworkUrl: album.artworkUrl || '',
        year: album.year,
        totalTracks: album.totalTracks || album.tracks?.length,
        source: album.source || 'YT',
        savedAt: Date.now(),
        lastOpenedAt: Date.now(),
        tracks: album.tracks,
      };
      nextAlbums = [newAlbum, ...existing];
      useToastStore.getState().success('Album Saved', `"${cleanTitle}" was saved to your albums.`);
    }
    await repo.setSavedAlbums(nextAlbums);
    set({ savedAlbums: nextAlbums });
    return !isSaved;
  },

  isAlbumSaved: (id, title, artist) => {
    const albums = get().savedAlbums;
    const cleanId = (id || '').replace(/^album[-_]/i, '').trim();
    const cleanTitle = (title || '').trim().toLowerCase();
    const cleanArtist = (artist || '').trim().toLowerCase();

    return albums.some((a) => {
      const savedCleanId = a.id.replace(/^album[-_]/i, '').trim();
      if (cleanId && (savedCleanId === cleanId || a.id === id || (a.playlistId && a.playlistId === cleanId))) {
        return true;
      }
      if (cleanTitle && a.title.toLowerCase().trim() === cleanTitle) {
        if (!cleanArtist || !a.artist) return true;
        return a.artist.toLowerCase().trim() === cleanArtist;
      }
      return false;
    });
  },

  recordEntityPlayed: async (id, type) => {
    const now = Date.now();
    if (type === 'playlist') {
      const pl = get().playlists.find((p) => p.id === id);
      // Pinned playlists are completely static and never participate in recents shifting
      if (pl && !pl.isPinned) {
        const playlists = get().playlists.map((p) => (p.id === id ? { ...p, lastOpenedAt: now } : p));
        set({ playlists });
        await repo.updatePlaylist(id, { lastOpenedAt: now } as any);
      }
    } else if (type === 'artist') {
      const followedArtists = get().followedArtists.map((a) =>
        a.id === id || a.name.toLowerCase() === id.toLowerCase() ? { ...a, lastOpenedAt: now } : a
      );
      set({ followedArtists });
      await repo.setFollowedArtists(followedArtists);
    } else if (type === 'album') {
      const savedAlbums = get().savedAlbums.map((a) => (a.id === id ? { ...a, lastOpenedAt: now } : a));
      set({ savedAlbums });
      await repo.setSavedAlbums(savedAlbums);
    }
  },

  recordEntityOpened: async () => {
    // No-op: Recents order updates strictly when playback is started from an entity, not on browse/open.
  },

  clearListeningHistory: async () => {
    await repo.clearHistory();
    if (get().selectedPlaylistId === 'pl-history') {
      const currentPl = get().viewingPlaylist;
      set({
        currentPlaylistTracks: [],
        viewingPlaylist: currentPl
          ? {
              ...currentPl,
              songCount: 0,
              duration: '0 tracks',
              description: 'Your last 50 played tracks',
            }
          : null,
      });
    }
  },

  refreshHistoryTracks: async () => {
    try {
      const tracks = await repo.getHistoryTracks();
      const currentPl = get().viewingPlaylist;
      const isHistoryActive = get().selectedPlaylistId === 'pl-history' || currentPl?.id === 'pl-history';
      if (isHistoryActive) {
        set({
          currentPlaylistTracks: tracks,
          viewingPlaylist: currentPl
            ? {
                ...currentPl,
                songCount: tracks.length,
                duration: `${tracks.length} tracks`,
                description: 'Your last 100 played tracks',
              }
            : null,
        });
      }
    } catch (e) {
      console.warn('[LibraryStore] refreshHistoryTracks error:', e);
    }
  },

  setTracklistSort: (sortBy, order) => {
    const currentSort = get().tracklistSortBy;
    const currentOrder = get().tracklistSortOrder;
    const nextOrder: TracklistSortOrder =
      sortBy === 'custom'
        ? 'asc'
        : order || (currentSort === sortBy ? (currentOrder === 'asc' ? 'desc' : 'asc') : (sortBy === 'dateAdded' || sortBy === 'popularity' ? 'desc' : 'asc'));
    const viewing = get().viewingPlaylist;
    const selectedId = get().selectedPlaylistId || '';
    const isAlbumOrArtist =
      viewing?.type === 'Album' ||
      viewing?.type === 'Artist' ||
      selectedId.startsWith('album-') ||
      selectedId.startsWith('artist-') ||
      selectedId === 'view-my-wave' ||
      selectedId === WAVE_PLAYLIST_ID;
    if (!isAlbumOrArtist) {
      savePersistedPlaylistSort(sortBy, nextOrder);
    }
    set({ tracklistSortBy: sortBy, tracklistSortOrder: nextOrder });
  },

  reorderCurrentPlaylistTracks: async (sourceIds: string | string[], targetId: string, position: 'above' | 'below' = 'above') => {
    const currentTracks = get().currentPlaylistTracks;
    const selectedPlaylistId = get().selectedPlaylistId;
    if (!selectedPlaylistId || !sourceIds || !targetId) return;

    const viewing = get().viewingPlaylist || get().playlists.find((p) => p.id === selectedPlaylistId);
    if (!isUserPlaylist(viewing)) return;

    const idsToMove = Array.isArray(sourceIds) ? sourceIds : [sourceIds];
    const idsSet = new Set(idsToMove);
    if (idsSet.size === 0 || idsSet.has(targetId)) return;

    // Preserve the original order of the moved tracks as they appeared in currentPlaylistTracks
    const movedTracks = currentTracks.filter((t) => idsSet.has(t.id));
    if (movedTracks.length === 0) return;

    // Remaining tracks after removing all moved tracks
    const remainingTracks = currentTracks.filter((t) => !idsSet.has(t.id));
    const targetIndex = remainingTracks.findIndex((t) => t.id === targetId);
    if (targetIndex === -1) return;

    const insertIndex = position === 'below' ? targetIndex + 1 : targetIndex;
    const nextTracks = [
      ...remainingTracks.slice(0, insertIndex),
      ...movedTracks,
      ...remainingTracks.slice(insertIndex),
    ];

    set({ currentPlaylistTracks: nextTracks });

    try {
      const orderedIds = nextTracks.map((t) => t.id);
      await repo.reorderPlaylistTracks(selectedPlaylistId, orderedIds);
    } catch (err) {
      console.error('[Library] Failed to persist track reorder:', err);
    }
  },

  setLibrarySortBy: (sortBy) => {
    savePersistedLibrarySort(sortBy);
    set({ librarySortBy: sortBy });
  },

  createPlaylistFromTracks: async (title: string, tracks: Track[]) => {
    const newPlaylist = await repo.createPlaylist({
      id: `pl-${Date.now()}`,
      title: title || 'New Playlist',
      type: 'Playlist',
      creator: 'You',
      songCount: tracks.length,
      duration: `${tracks.length} tracks`,
      iconName: 'music',
      gradientFrom: '#334155',
      gradientTo: '#142347',
    });

    const dateAdded = new Date().toISOString();
    const datedTracks = tracks.map((track) => ({ ...track, dateAdded }));
    await repo.putTracks(datedTracks);
    await repo.addTracksToPlaylist(newPlaylist.id, datedTracks.map((t) => t.id));

    const updated = await repo.getPlaylists();
    const state = get();
    const snapshot: NavigationSnapshot = {
      currentView: 'playlist',
      selectedPlaylistId: newPlaylist.id,
      viewingPlaylist: newPlaylist,
      currentPlaylistTracks: tracks,
      currentArtistDetails: null,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);

    const { sortBy: nextSortBy, sortOrder: nextSortOrder } = resolveSortForPlaylist(newPlaylist, newPlaylist.id);
    set({
      playlists: updated,
      selectedPlaylistId: newPlaylist.id,
      viewingPlaylist: newPlaylist,
      currentPlaylistTracks: tracks,
      currentView: 'playlist',
      tracklistSortBy: nextSortBy,
      tracklistSortOrder: nextSortOrder,
      ...historyUpdate,
    });
    return newPlaylist;
  },

  importMatchedPlaylistBatch: async (
    playlistMeta: Partial<Playlist> & { title: string },
    tracks: Track[]
  ): Promise<{ playlist: Playlist; tracks: Track[] }> => {
    const uniqueTracks = filterUniqueTracks(tracks || []);
    const nowIso = new Date().toISOString();
    const preparedTracks: Track[] = uniqueTracks.map((track, idx) => ({
      ...track,
      number: track.number || idx + 1,
      dateAdded: track.dateAdded || nowIso,
    }));

    const totalSec = preparedTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);
    const totalMins = Math.round(totalSec / 60);
    const computedDuration =
      totalSec > 0
        ? totalMins >= 60
          ? `${Math.floor(totalMins / 60)}h ${totalMins % 60}m`
          : `${totalMins}m`
        : `${preparedTracks.length} tracks`;

    const playlistId = playlistMeta.id || `pl-${Date.now()}`;
    const savedPl = await repo.createPlaylist({
      ...playlistMeta,
      id: playlistId,
      title: playlistMeta.title || 'Imported Playlist',
      type: playlistMeta.type || 'Playlist',
      creator: playlistMeta.creator || 'You',
      songCount: preparedTracks.length,
      duration: playlistMeta.duration || computedDuration,
      iconName: (playlistMeta.iconName || 'music') as Playlist['iconName'],
      gradientFrom: playlistMeta.gradientFrom || '#334155',
      gradientTo: playlistMeta.gradientTo || '#142347',
    });

    await repo.importPlaylistTracksBatch(savedPl.id, preparedTracks);

    const updatedPlaylists = await repo.getPlaylists();
    const finalPl = updatedPlaylists.find((p) => p.id === savedPl.id) || savedPl;
    const state = get();
    const snapshot: NavigationSnapshot = {
      currentView: 'playlist',
      selectedPlaylistId: finalPl.id,
      viewingPlaylist: finalPl,
      currentPlaylistTracks: preparedTracks,
      currentArtistDetails: null,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);

    const { sortBy: nextSortBy, sortOrder: nextSortOrder } = resolveSortForPlaylist(finalPl, finalPl.id);
    set({
      playlists: updatedPlaylists,
      selectedPlaylistId: finalPl.id,
      viewingPlaylist: finalPl,
      currentPlaylistTracks: preparedTracks,
      currentView: 'playlist',
      currentArtistDetails: null,
      tracklistSortBy: nextSortBy,
      tracklistSortOrder: nextSortOrder,
      ...historyUpdate,
    });

    if (finalPl.isSynced && finalPl.syncSource && window.electronAPI?.syncCloudLibrary) {
      get().syncCloudLibrary({ silent: true }).catch((err) => {
        console.warn('[Library] Post-import cloud sync failed:', err);
      });
    }

    return { playlist: finalPl, tracks: preparedTracks };
  },

  renamePlaylist: async (id: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    await repo.updatePlaylist(id, { title: trimmed });
    const updated = await repo.getPlaylists();
    const currentVP = get().viewingPlaylist;
    set({
      playlists: updated,
      viewingPlaylist: currentVP && currentVP.id === id ? { ...currentVP, title: trimmed } : currentVP,
    });
  },

  updatePlaylistDetails: async (id, updates) => {
    if (isSystemPlaylist({ id })) return;
    await repo.updatePlaylist(id, updates);
    const updated = await repo.getPlaylists();
    const currentVP = get().viewingPlaylist;
    set({
      playlists: updated,
      viewingPlaylist:
        currentVP && currentVP.id === id ? { ...currentVP, ...updates } : currentVP,
    });
    useToastStore.getState().success('Playlist Updated', 'Details saved successfully.');
  },

  togglePinPlaylist: async (id: string) => {
    const pl = get().playlists.find((p) => p.id === id);
    if (!pl) return;
    const nextPinned = !pl.isPinned;
    await repo.updatePlaylist(id, { isPinned: nextPinned });
    const updated = await repo.getPlaylists();
    const currentVP = get().viewingPlaylist;
    set({
      playlists: updated,
      viewingPlaylist: currentVP && currentVP.id === id ? { ...currentVP, isPinned: nextPinned } : currentVP,
    });
    useToastStore.getState().info(
      nextPinned ? 'Playlist Pinned' : 'Playlist Unpinned',
      nextPinned ? `"${pl.title}" pinned to your library.` : `"${pl.title}" unpinned.`
    );
  },

  reorderPlaylists: async (sourceId: string, targetId: string) => {
    const { playlists } = get();
    const sourceIndex = playlists.findIndex((p) => p.id === sourceId);
    const targetIndex = playlists.findIndex((p) => p.id === targetId);

    if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return;

    const source = playlists[sourceIndex];
    const target = playlists[targetIndex];

    // Pinned Isolation: Pinned playlists can only reorder within the pinned section;
    // regular playlists only within the regular section. Cross-boundary dragging is strictly disallowed.
    if (Boolean(source.isPinned) !== Boolean(target.isPinned)) {
      return;
    }

    const nextPlaylists = [...playlists];
    nextPlaylists.splice(sourceIndex, 1);
    nextPlaylists.splice(targetIndex, 0, source);

    set({ playlists: nextPlaylists });
    try {
      await repo.setSetting('playlist_order', JSON.stringify(nextPlaylists.map((p) => p.id)));
    } catch (err) {
      console.error('[Library] Failed to persist playlist order:', err);
    }
  },

  toggleLike: async (trackId, trackData) => {
    try {
      const newLiked = await repo.toggleLike(trackId, trackData);
      const matchTarget = trackData || get().currentPlaylistTracks.find((t) => t.id === trackId);
      const matchesTrack = (candidate: Track) =>
        candidate.id === trackId ||
        candidate.sourceId === trackId ||
        Boolean(matchTarget && areTracksDuplicate(candidate, matchTarget));

      // Sync active track if currently playing
      const playerStore = usePlayerStore.getState();
      if (playerStore.activeTrack && matchesTrack(playerStore.activeTrack)) {
        playerStore.toggleActiveTrackLike(newLiked);
      }

      if (get().selectedPlaylistId === 'pl-liked') {
        if (!newLiked) {
          set((s) => {
            const nextTracks = s.currentPlaylistTracks.filter((t) => !matchesTrack(t));
            return {
              currentPlaylistTracks: nextTracks,
              playlists: s.playlists.map((p) =>
                p.id === 'pl-liked' ? { ...p, songCount: nextTracks.length } : p
              ),
            };
          });
        } else {
          const likedTracks = await repo.getPlaylistTracks('pl-liked');
          set((s) => ({
            currentPlaylistTracks: likedTracks,
            playlists: s.playlists.map((p) =>
              p.id === 'pl-liked' ? { ...p, songCount: likedTracks.length } : p
            ),
          }));
        }
      } else {
        const plLiked = await repo.getPlaylist('pl-liked');
        set((s) => ({
          currentPlaylistTracks: s.currentPlaylistTracks.map((t) =>
            matchesTrack(t) ? { ...t, isLiked: newLiked } : t
          ),
          playlists: s.playlists.map((p) =>
            p.id === 'pl-liked'
              ? { ...p, songCount: plLiked?.songCount ?? Math.max(0, p.songCount + (newLiked ? 1 : -1)) }
              : p
          ),
        }));
      }
    } catch {
      set((s) => ({
        currentPlaylistTracks: s.currentPlaylistTracks.map((t) =>
          t.id === trackId ? { ...t, isLiked: !t.isLiked } : t
        ),
      }));
    }
  },

  setTracksLiked: async (tracks, liked) => {
    if (!tracks || tracks.length === 0) return 0;
    try {
      const { changedCount, affectedIds, likedSongCount } = await repo.setTracksLiked(tracks, liked);
      const affectedSet = new Set(affectedIds);
      const matchesAny = (candidate: Track) =>
        affectedSet.has(candidate.id) ||
        Boolean(candidate.sourceId && affectedSet.has(candidate.sourceId)) ||
        tracks.some((t) => areTracksDuplicate(candidate, t));

      const playerStore = usePlayerStore.getState();
      if (playerStore.activeTrack && matchesAny(playerStore.activeTrack)) {
        playerStore.toggleActiveTrackLike(liked);
      }

      if (get().selectedPlaylistId === 'pl-liked') {
        if (!liked) {
          set((s) => {
            const nextTracks = s.currentPlaylistTracks.filter((t) => !matchesAny(t));
            return {
              currentPlaylistTracks: nextTracks,
              playlists: s.playlists.map((p) =>
                p.id === 'pl-liked' ? { ...p, songCount: likedSongCount } : p
              ),
            };
          });
        } else {
          const likedTracks = await repo.getPlaylistTracks('pl-liked');
          set((s) => ({
            currentPlaylistTracks: likedTracks,
            playlists: s.playlists.map((p) =>
              p.id === 'pl-liked' ? { ...p, songCount: likedTracks.length } : p
            ),
          }));
        }
      } else {
        set((s) => ({
          currentPlaylistTracks: s.currentPlaylistTracks.map((t) =>
            matchesAny(t) ? { ...t, isLiked: liked } : t
          ),
          playlists: s.playlists.map((p) =>
            p.id === 'pl-liked' ? { ...p, songCount: likedSongCount } : p
          ),
        }));
      }

      return changedCount;
    } catch (err) {
      console.error('[Library] setTracksLiked failed:', err);
      return 0;
    }
  },

  createPlaylist: async (data) => {
    const id = `pl-${Date.now()}`;
    const playlist = await repo.createPlaylist({
      id,
      title: data.title,
      creator: data.creator || 'You',
      iconName: (data.iconName || 'music') as any,
      gradientFrom: data.gradientFrom || '#334155',
      gradientTo: data.gradientTo || '#142347',
      artworkUrl: data.artworkUrl,
      description: data.description,
    });
    set((s) => ({ playlists: [playlist, ...s.playlists] }));
    return playlist;
  },

  deletePlaylist: async (id) => {
    if (isSystemPlaylist({ id })) return;
    await repo.deletePlaylist(id);
    set((s) => ({
      playlists: s.playlists.filter((p) => p.id !== id),
      selectedPlaylistId: s.selectedPlaylistId === id ? 'pl-liked' : s.selectedPlaylistId,
      viewingPlaylist: s.viewingPlaylist?.id === id ? null : s.viewingPlaylist,
      currentView: s.selectedPlaylistId === id ? 'home' : s.currentView,
    }));
  },

  addTrackToPlaylist: async (playlistId, track) => {
    const targetPlaylist = get().playlists.find((p) => p.id === playlistId);
    const isYtCloud = playlistId.startsWith('pl-yt-') || targetPlaylist?.syncSource === 'youtube';
    const isScCloud = playlistId.startsWith('pl-sc-') || targetPlaylist?.syncSource === 'soundcloud';

    // 1. Cross-platform guard for Synced YouTube playlists
    if (isYtCloud && playlistId !== 'pl-liked') {
      if (track.source !== 'YT') {
        const platformLabel = track.source === 'SC' ? 'SoundCloud' : 'Local Files';
        useToastStore.getState().addToast({
          type: 'warning',
          title: 'Cross-Platform Restriction',
          message: `"${track.title}" is from ${platformLabel}. Synced YouTube playlists can only contain YouTube tracks. Search on YouTube to add this track directly.`,
          duration: 7000,
          action: {
            label: 'Search on YouTube',
            onClick: () => {
              get().setGlobalSearch(`${track.title} ${track.artist}`.trim());
              get().setCurrentView('search');
            },
          },
        });
        return false;
      }
    }

    // 2. Cross-platform guard for Synced SoundCloud playlists
    if (isScCloud && playlistId !== 'pl-liked') {
      if (track.source !== 'SC') {
        const platformLabel = track.source === 'YT' ? 'YouTube Music' : 'Local Files';
        useToastStore.getState().addToast({
          type: 'warning',
          title: 'Cross-Platform Restriction',
          message: `"${track.title}" is from ${platformLabel}. Synced SoundCloud playlists can only contain SoundCloud tracks. Search on SoundCloud to add this track directly.`,
          duration: 7000,
          action: {
            label: 'Search on SoundCloud',
            onClick: () => {
              get().setGlobalSearch(`${track.title} ${track.artist}`.trim());
              get().setCurrentView('search');
            },
          },
        });
        return false;
      }
    }

    const dateAdded = new Date().toISOString();
    const trackWithDate = { ...track, dateAdded };

    // If adding to Liked Songs
    if (playlistId === 'pl-liked') {
      const isViewingLiked = get().selectedPlaylistId === 'pl-liked';
      let exists = false;
      if (isViewingLiked) {
        const targetId = track.id;
        const targetClean = cleanTrackId(track.sourceId || track.id);
        exists = get().currentPlaylistTracks.some(
          (t) =>
            t.id === targetId ||
            (t.sourceId && (t.sourceId === track.sourceId || t.sourceId === targetId)) ||
            cleanTrackId(t.sourceId || t.id) === targetClean
        );
      } else {
        exists = await repo.isTrackInPlaylist('pl-liked', track);
      }
      if (exists) {
        // Track is already in Liked Songs -> no-op to prevent duplicate
        return false;
      }

      const likedTrackEntry = { ...trackWithDate, isLiked: true };
      await repo.putTrack(likedTrackEntry);
      await repo.addTrackToPlaylist('pl-liked', track.id);

      const playerStore = usePlayerStore.getState();
      if (
        playerStore.activeTrack &&
        (playerStore.activeTrack.id === track.id || playerStore.activeTrack.sourceId === track.id)
      ) {
        playerStore.toggleActiveTrackLike(true);
      }

      if (get().selectedPlaylistId === 'pl-liked') {
        set((s) => {
          const nextTracks = s.currentPlaylistTracks.some((t) => t.id === track.id)
            ? s.currentPlaylistTracks.map((t) => (t.id === track.id ? likedTrackEntry : t))
            : [...s.currentPlaylistTracks, likedTrackEntry];
          return {
            currentPlaylistTracks: nextTracks,
            playlists: s.playlists.map((p) =>
              p.id === 'pl-liked' ? { ...p, songCount: nextTracks.length } : p
            ),
          };
        });
      } else {
        const plLiked = await repo.getPlaylist('pl-liked');
        set((s) => ({
          currentPlaylistTracks: s.currentPlaylistTracks.map((t) =>
            t.id === track.id ? { ...t, isLiked: true } : t
          ),
          playlists: s.playlists.map((p) =>
            p.id === 'pl-liked' ? { ...p, songCount: plLiked?.songCount ?? (p.songCount + 1) } : p
          ),
        }));
      }
      return true;
    }

    // Normal playlist add: check for duplicates first
    const isViewingTarget = get().selectedPlaylistId === playlistId;
    const isDup = isViewingTarget
      ? get().currentPlaylistTracks.some((t) => areTracksDuplicate(t, track))
      : await repo.isTrackInPlaylist(playlistId, track);
    if (isDup) {
      useToastStore.getState().addToast({
        type: 'info',
        title: 'Already in playlist',
        message: `"${track.title}" is already in this playlist.`,
        duration: 3500,
      });
      return false;
    }

    await repo.putTrack(trackWithDate);
    const added = await repo.addTrackToPlaylist(playlistId, track.id);
    if (!added) {
      useToastStore.getState().addToast({
        type: 'info',
        title: 'Already in playlist',
        message: `"${track.title}" is already in this playlist.`,
        duration: 3500,
      });
      return false;
    }

    if (get().selectedPlaylistId === playlistId) {
      set((s) => {
        const nextTracks = s.currentPlaylistTracks.some((t) => t.id === track.id)
          ? s.currentPlaylistTracks
          : [...s.currentPlaylistTracks, trackWithDate];
        return {
          currentPlaylistTracks: nextTracks,
          playlists: s.playlists.map((p) =>
            p.id === playlistId
              ? {
                  ...p,
                  songCount: nextTracks.length,
                  removedTrackIds: (p.removedTrackIds || []).filter((id) => id !== track.id && id !== track.sourceId),
                }
              : p
          ),
        };
      });
    } else {
      const updatedPl = await repo.getPlaylist(playlistId);
      set((s) => ({
        playlists: s.playlists.map((p) =>
          p.id === playlistId
            ? {
                ...p,
                songCount: updatedPl?.songCount ?? (p.songCount + 1),
                removedTrackIds: (p.removedTrackIds || []).filter((id) => id !== track.id && id !== track.sourceId),
              }
            : p
        ),
      }));
    }

    // Background two-way synchronization to cloud platform
    if (isYtCloud && playlistId !== 'pl-yt-liked' && window.electronAPI?.cloudAddTrackToPlaylist) {
      window.electronAPI.cloudAddTrackToPlaylist({
        platform: 'youtube',
        playlistId,
        track,
      }).catch((e) => console.warn('[Library] Failed to add track to remote YouTube playlist:', e));
    } else if (isScCloud && playlistId !== 'pl-sc-likes' && window.electronAPI?.cloudAddTrackToPlaylist) {
      window.electronAPI.cloudAddTrackToPlaylist({
        platform: 'soundcloud',
        playlistId,
        track,
      }).catch((e) => console.warn('[Library] Failed to add track to remote SoundCloud playlist:', e));
    }
    return true;
  },

  removeTrackFromPlaylist: async (playlistId, trackId) => {
    if (playlistId === 'view-my-wave' || playlistId === WAVE_PLAYLIST_ID || get().viewingPlaylist?.id === 'view-my-wave') {
      removeTrackFromCachedWave(trackId);
      const remainingTracks = get().currentPlaylistTracks.filter(
        (t) => t.id !== trackId && t.sourceId !== trackId
      );
      set((s) => ({
        currentPlaylistTracks: remainingTracks,
        viewingPlaylist: s.viewingPlaylist
          ? {
              ...s.viewingPlaylist,
              songCount: remainingTracks.length,
              duration: `${remainingTracks.length} tracks`,
            }
          : null,
      }));
      return;
    }

    const targetPlaylist = get().playlists.find((p) => p.id === playlistId);
    const isYtCloud = playlistId.startsWith('pl-yt-') || targetPlaylist?.syncSource === 'youtube';
    const isScCloud = playlistId.startsWith('pl-sc-') || targetPlaylist?.syncSource === 'soundcloud';

    // Retrieve track first to get sourceId for reliable cloud removal
    const targetTrack = get().currentPlaylistTracks.find((t) => t.id === trackId) || (await repo.getTrack(trackId));
    const sourceId = targetTrack?.sourceId;

    await repo.removeTrackFromPlaylist(playlistId, trackId);
    const tombstoneIds = [trackId];
    if (sourceId) tombstoneIds.push(sourceId);

    if (playlistId === 'pl-liked') {
      const playerStore = usePlayerStore.getState();
      if (
        playerStore.activeTrack &&
        (playerStore.activeTrack.id === trackId || playerStore.activeTrack.sourceId === trackId)
      ) {
        playerStore.toggleActiveTrackLike(false);
      }
    }

    if (get().selectedPlaylistId === playlistId) {
      set((s) => {
        const nextTracks = s.currentPlaylistTracks.filter((t) => t.id !== trackId);
        return {
          currentPlaylistTracks: nextTracks,
          playlists: s.playlists.map((p) =>
            p.id === playlistId
              ? {
                  ...p,
                  songCount: nextTracks.length,
                  removedTrackIds: Array.from(new Set([...(p.removedTrackIds || []), ...tombstoneIds])),
                }
              : p
          ),
        };
      });
    } else {
      const updatedPl = await repo.getPlaylist(playlistId);
      set((s) => ({
        playlists: s.playlists.map((p) =>
          p.id === playlistId
            ? {
                ...p,
                songCount: updatedPl?.songCount ?? Math.max(0, p.songCount - 1),
                removedTrackIds: Array.from(new Set([...(p.removedTrackIds || []), ...tombstoneIds])),
              }
            : p
        ),
      }));
    }

    // Background two-way removal from cloud platform
    if (isYtCloud && playlistId !== 'pl-yt-liked' && window.electronAPI?.cloudRemoveTrackFromPlaylist) {
      window.electronAPI.cloudRemoveTrackFromPlaylist({
        platform: 'youtube',
        playlistId,
        trackId,
        sourceId,
      }).catch((e) => console.warn('[Library] Failed to remove track from remote YouTube playlist:', e));
    } else if (isScCloud && playlistId !== 'pl-sc-likes' && window.electronAPI?.cloudRemoveTrackFromPlaylist) {
      window.electronAPI.cloudRemoveTrackFromPlaylist({
        platform: 'soundcloud',
        playlistId,
        trackId,
        sourceId,
      }).catch((e) => console.warn('[Library] Failed to remove track from remote SoundCloud playlist:', e));
    }
  },

  updatePlaylistTracks: async (playlistId, updatedTracks) => {
    if (playlistId === 'view-my-wave' || playlistId === WAVE_PLAYLIST_ID || get().viewingPlaylist?.id === 'view-my-wave') {
      saveCachedWaveTracks(updatedTracks);
    }
    set((s) => ({
      currentPlaylistTracks: [...updatedTracks],
      history: s.history.map((entry) =>
        entry.selectedPlaylistId === playlistId || entry.viewingPlaylist?.id === playlistId
          ? { ...entry, currentPlaylistTracks: [...updatedTracks] }
          : entry
      ),
    }));
    await repo.putTracks(updatedTracks);
  },

  updateTracksPopularity: async (popularityMap: Record<string, number>) => {
    const currentTracks = get().currentPlaylistTracks;
    if (currentTracks.length === 0 || Object.keys(popularityMap).length === 0) return;

    let hasChanges = false;
    const nextTracks = currentTracks.map((t) => {
      const vid = t.sourceId || t.id;
      const pop = popularityMap[t.id] || (vid ? popularityMap[vid] : undefined);
      if (typeof pop === 'number' && pop > 0 && pop !== t.views) {
        hasChanges = true;
        return {
          ...t,
          views: pop,
          playbackCount: pop,
        };
      }
      return t;
    });

    if (hasChanges) {
      set({ currentPlaylistTracks: nextTracks });
      const updatedPopular = nextTracks.filter(
        (t) => popularityMap[t.id] || (t.sourceId && popularityMap[t.sourceId])
      );
      if (updatedPopular.length > 0) {
        await repo.putTracks(updatedPopular);
      }
    }
  },

  patchTrackDuration: async (trackId: string, durationSec: number) => {
    if (!trackId || !Number.isFinite(durationSec) || durationSec <= 0) return;
    const rounded = Math.round(durationSec);
    const formatted = formatDurationSec(rounded);
    await repo.updateTrackDuration(trackId, rounded).catch(() => {});

    const cur = get().currentPlaylistTracks;
    let changed = false;
    const next = cur.map((t) => {
      if (t.id === trackId && (!t.durationSec || t.durationSec <= 0 || t.duration === '0:00')) {
        changed = true;
        return { ...t, durationSec: rounded, duration: formatted };
      }
      return t;
    });
    if (changed) {
      set({ currentPlaylistTracks: next });
    }
  },

  setCurrentView: (view) => {
    const state = get();
    if (state.currentView === view && (view === 'home' || view === 'catalog')) return;
    const isSpecialView = view === 'home' || view === 'catalog' || view === 'settings' || view === 'stats';
    const snapshot: NavigationSnapshot = {
      currentView: view,
      selectedPlaylistId: state.selectedPlaylistId,
      viewingPlaylist: isSpecialView ? null : state.viewingPlaylist,
      currentPlaylistTracks: isSpecialView ? [] : state.currentPlaylistTracks,
      currentArtistDetails: isSpecialView ? null : state.currentArtistDetails,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);
    startTransition(() => {
      set({
        currentView: view,
        viewingPlaylist: isSpecialView ? null : state.viewingPlaylist,
        currentPlaylistTracks: isSpecialView ? [] : state.currentPlaylistTracks,
        currentArtistDetails: view === 'playlist' ? state.currentArtistDetails : null,
        ...historyUpdate,
      });
    });
  },

  openCatalog: () => {
    const state = get();
    if (state.currentView === 'catalog') return;
    const snapshot: NavigationSnapshot = {
      currentView: 'catalog',
      selectedPlaylistId: state.selectedPlaylistId,
      viewingPlaylist: null,
      currentPlaylistTracks: [],
      currentArtistDetails: null,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);
    startTransition(() => {
      set({
        currentView: 'catalog',
        viewingPlaylist: null,
        currentPlaylistTracks: [],
        currentArtistDetails: null,
        ...historyUpdate,
      });
    });
  },

  openStats: () => {
    const state = get();
    if (state.currentView === 'stats') return;
    const snapshot: NavigationSnapshot = {
      currentView: 'stats',
      selectedPlaylistId: state.selectedPlaylistId,
      viewingPlaylist: null,
      currentPlaylistTracks: [],
      currentArtistDetails: null,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);
    startTransition(() => {
      set({
        currentView: 'stats',
        viewingPlaylist: null,
        currentPlaylistTracks: [],
        currentArtistDetails: null,
        ...historyUpdate,
      });
    });
  },

  openSettings: () => {
    const state = get();
    if (state.currentView === 'settings') return;
    const snapshot: NavigationSnapshot = {
      currentView: 'settings',
      selectedPlaylistId: state.selectedPlaylistId,
      viewingPlaylist: null,
      currentPlaylistTracks: [],
      currentArtistDetails: null,
    };
    const historyUpdate = pushHistoryEntry(state, snapshot);
    startTransition(() => {
      set({
        currentView: 'settings',
        viewingPlaylist: null,
        currentPlaylistTracks: [],
        currentArtistDetails: null,
        ...historyUpdate,
      });
    });
  },

  navigateBack: () => {
    const { history, historyIndex } = get();
    if (historyIndex > 0) {
      const nextIdx = historyIndex - 1;
      const stamped = stampLeavingScroll(history, historyIndex);
      const target = stamped[nextIdx];
      const nextHistory = trimHistorySnapshots(
        stamped.map((entry, idx) => (idx === nextIdx ? { ...entry, cachedAt: Date.now() } : entry)),
        nextIdx
      );
      const { sortBy: nextSortBy, sortOrder: nextSortOrder } = resolveSortForPlaylist(
        target.viewingPlaylist,
        target.selectedPlaylistId
      );
      const restoreSeq = ++restoreScrollSeq;

      startTransition(() => {
        set({
          history: nextHistory,
          historyIndex: nextIdx,
          currentView: target.currentView,
          selectedPlaylistId: target.selectedPlaylistId,
          viewingPlaylist: target.viewingPlaylist,
          currentPlaylistTracks: target.currentPlaylistTracks,
          currentArtistDetails: target.currentArtistDetails,
          tracklistSortBy: nextSortBy,
          tracklistSortOrder: nextSortOrder,
          pendingRestoreScroll: { scrollTop: target.scrollTop ?? 0, seq: restoreSeq },
        });
      });

      if (
        target.currentView === 'playlist' &&
        target.currentPlaylistTracks.length === 0 &&
        target.selectedPlaylistId &&
        get().playlists.some((p) => p.id === target.selectedPlaylistId)
      ) {
        repo.getPlaylistTracks(target.selectedPlaylistId).then((tracks) => {
          if (get().selectedPlaylistId === target.selectedPlaylistId && get().currentPlaylistTracks.length === 0) {
            set({ currentPlaylistTracks: tracks });
          }
        }).catch(() => {});
      }
    }
  },

  navigateForward: () => {
    const { history, historyIndex } = get();
    if (historyIndex < history.length - 1) {
      const nextIdx = historyIndex + 1;
      const stamped = stampLeavingScroll(history, historyIndex);
      const target = stamped[nextIdx];
      const nextHistory = trimHistorySnapshots(
        stamped.map((entry, idx) => (idx === nextIdx ? { ...entry, cachedAt: Date.now() } : entry)),
        nextIdx
      );
      const { sortBy: nextSortBy, sortOrder: nextSortOrder } = resolveSortForPlaylist(
        target.viewingPlaylist,
        target.selectedPlaylistId
      );
      const restoreSeq = ++restoreScrollSeq;

      startTransition(() => {
        set({
          history: nextHistory,
          historyIndex: nextIdx,
          currentView: target.currentView,
          selectedPlaylistId: target.selectedPlaylistId,
          viewingPlaylist: target.viewingPlaylist,
          currentPlaylistTracks: target.currentPlaylistTracks,
          currentArtistDetails: target.currentArtistDetails,
          tracklistSortBy: nextSortBy,
          tracklistSortOrder: nextSortOrder,
          pendingRestoreScroll: { scrollTop: target.scrollTop ?? 0, seq: restoreSeq },
        });
      });

      if (
        target.currentView === 'playlist' &&
        target.currentPlaylistTracks.length === 0 &&
        target.selectedPlaylistId &&
        get().playlists.some((p) => p.id === target.selectedPlaylistId)
      ) {
        repo.getPlaylistTracks(target.selectedPlaylistId).then((tracks) => {
          if (get().selectedPlaylistId === target.selectedPlaylistId && get().currentPlaylistTracks.length === 0) {
            set({ currentPlaylistTracks: tracks });
          }
        }).catch(() => {});
      }
    }
  },
  setViewportMode: (mode) => set({ viewportMode: mode }),
  toggleSidebar: () => set((s) => ({ isSidebarCollapsed: !s.isSidebarCollapsed })),
  setSidebarCollapsed: (collapsed: boolean) => set({ isSidebarCollapsed: collapsed }),
  toggleRightPanel: () => set((s) => ({ isRightPanelOpen: !s.isRightPanelOpen })),
  setSelectedFilter: (filter) => set({ selectedFilter: filter }),
  setGlobalSearch: (query) => set({ globalSearch: query }),
  setPlaylistSearch: (query) => set({ playlistSearch: query }),
  togglePlaylistSearch: () => set((s) => ({ isPlaylistSearchVisible: !s.isPlaylistSearchVisible })),
  setMobileActiveTab: (tab) => set({ mobileActiveTab: tab }),

  refreshPlaylistTracks: async () => {
    const { selectedPlaylistId } = get();
    if (selectedPlaylistId === 'pl-downloads') {
      const tracks = await useDownloadStore.getState().loadDownloadedTracks();
      set({ currentPlaylistTracks: tracks });
      return;
    }
    if (selectedPlaylistId === 'pl-cached') {
      const tracks = usePlayerStore.getState().getCachedTracks();
      set({ currentPlaylistTracks: tracks });
      return;
    }
    try {
      const tracks = await repo.getPlaylistTracks(selectedPlaylistId);
      set({ currentPlaylistTracks: tracks });
    } catch {
      set({ currentPlaylistTracks: [] });
    }
  },

  toggleEqModal: () => set((s) => ({ isEqModalOpen: !s.isEqModalOpen })),
  toggleShareModal: () => set((s) => ({ isShareModalOpen: !s.isShareModalOpen })),
  toggleImportModal: () => set((s) => ({ isImportModalOpen: !s.isImportModalOpen })),
  openImportModal: (initialTab) =>
    set({ isImportModalOpen: true, importModalInitialTab: initialTab || null }),
  closeImportModal: () =>
    set({ isImportModalOpen: false, importModalInitialTab: null }),
  toggleCreatePlaylistModal: () =>
    set((s) => ({
      isCreatePlaylistModalOpen: !s.isCreatePlaylistModalOpen,
      createPlaylistInitialTracks: s.isCreatePlaylistModalOpen ? null : s.createPlaylistInitialTracks,
    })),
  openCreatePlaylistModal: (initialTracks?: Track[]) =>
    set({ isCreatePlaylistModalOpen: true, createPlaylistInitialTracks: initialTracks || null }),
  closeCreatePlaylistModal: () =>
    set({ isCreatePlaylistModalOpen: false, createPlaylistInitialTracks: null }),
  toggleSyncModal: () => set((s) => ({ isSyncModalOpen: !s.isSyncModalOpen })),
  toggleLyricsModal: () =>
    set((s) => {
      if (!s.isLyricsModalOpen && typeof window !== 'undefined' && window.innerWidth < 1100 && s.viewportMode !== 'mobile') {
        window.electronAPI?.expandWindowForLyrics?.(1150);
        return { isLyricsModalOpen: true };
      }
      return { isLyricsModalOpen: !s.isLyricsModalOpen };
    }),
  setIsLyricsModalOpen: (val: boolean) => set({ isLyricsModalOpen: val }),
  toggleQueue: () => set((s) => ({ isQueueOpen: !s.isQueueOpen })),
  toggleFullscreenLyrics: () => set((s) => ({ isFullscreenLyrics: !s.isFullscreenLyrics })),
  setFullscreenLyrics: (val: boolean) => set({ isFullscreenLyrics: val }),

  syncCloudLibrary: async (options?: { silent?: boolean }) => {
    if (!window.electronAPI?.getAccountStatus || !window.electronAPI?.syncCloudLibrary) {
      return;
    }

    try {
      const status = await window.electronAPI.getAccountStatus();
      const platforms: Array<'youtube' | 'soundcloud'> = [];
      if (status?.youtube?.connected) platforms.push('youtube');
      if (status?.soundcloud?.connected) platforms.push('soundcloud');

      if (platforms.length === 0) return;

      let anyUpdated = false;

      for (const platform of platforms) {
        try {
          const res = await window.electronAPI.syncCloudLibrary(platform);
          if (res.success && res.playlists && res.playlists.length > 0) {
            for (const pl of res.playlists) {
              if (pl.id === 'pl-yt-liked' || pl.id === 'pl-sc-likes') continue;

              await repo.createPlaylist({
                id: pl.id,
                title: pl.title,
                creator: pl.creator,
                artworkUrl: pl.artworkUrl,
                iconName: pl.iconName || (platform === 'youtube' ? 'music' : 'radio'),
                gradientFrom: pl.gradientFrom || (platform === 'youtube' ? '#DC2626' : '#EA580C'),
                gradientTo: pl.gradientTo || (platform === 'youtube' ? '#991B1B' : '#C2410C'),
                isSynced: true,
                syncSource: platform,
              });

              const changed = await repo.reconcilePlaylistTracks(pl.id, pl.tracks);
              if (changed) anyUpdated = true;
            }
          }
        } catch (pErr) {
          console.warn(`[Library] Silent sync error (${platform}):`, pErr);
        }
      }

      const refreshedPlaylists = await repo.getPlaylists();
      set({ playlists: refreshedPlaylists });

      const viewing = get().viewingPlaylist;
      const currentSelectedId = get().selectedPlaylistId;
      // Only refresh currentPlaylistTracks if we are actively viewing a local/synced playlist that actually exists in refreshedPlaylists!
      // NEVER wipe out artist pages, album views, radio/mixes, or custom views!
      if (
        viewing &&
        viewing.type === 'Playlist' &&
        currentSelectedId &&
        !currentSelectedId.startsWith('artist-') &&
        !currentSelectedId.startsWith('album-') &&
        !currentSelectedId.startsWith('mix-') &&
        !currentSelectedId.startsWith('radio-') &&
        !currentSelectedId.startsWith('view-') &&
        refreshedPlaylists.some((p) => p.id === currentSelectedId)
      ) {
        const activeTracks = await repo.getPlaylistTracks(currentSelectedId);
        if (activeTracks.length > 0 || anyUpdated) {
          const activePl = refreshedPlaylists.find((p) => p.id === currentSelectedId) || viewing;
          set({
            viewingPlaylist: { ...activePl, songCount: activeTracks.length },
            currentPlaylistTracks: activeTracks,
          });
        }
      }

      if (!options?.silent && anyUpdated) {
        useToastStore.getState().success('Library Synced', 'Your cloud playlists have been updated.');
      }
    } catch (err) {
      console.warn('[Library] syncCloudLibrary error:', err);
    }
  },

  clearAndRefreshAllCollections: async () => {
    try {
      await repo.clearAllPlaylistCache();
      const defaultPl = await repo.createPlaylist(DEFAULT_INITIAL_PLAYLISTS[0]);
      set({
        playlists: [defaultPl],
        selectedPlaylistId: defaultPl.id,
        currentPlaylistTracks: [],
        viewingPlaylist: defaultPl,
      });
      useToastStore.getState().success('Cache Cleared', 'Playlist cache cleared and collections refreshed.');
    } catch (e) {
      console.error('[Library] clearAndRefreshAllCollections error:', e);
    }
  },
}));

const UNFOLLOWED_WAVE_ARTISTS_KEY = 'otofy_unfollowed_wave_artists';

function loadUnfollowedWaveArtists(): Set<string> {
  if (typeof window === 'undefined' || !window.localStorage) return new Set();
  try {
    const raw = localStorage.getItem(UNFOLLOWED_WAVE_ARTISTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.map((x) => String(x).trim().toLowerCase()).filter(Boolean));
    }
  } catch {}
  return new Set();
}

function saveUnfollowedWaveArtists(set: Set<string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.setItem(UNFOLLOWED_WAVE_ARTISTS_KEY, JSON.stringify(Array.from(set)));
  } catch {}
}

function mergeWaveArtistsIntoFollowed(
  existing: FollowedArtist[],
  waveArtists: string[],
  waveAvatars?: Record<string, string>
): { next: FollowedArtist[]; changed: boolean } {
  if (!Array.isArray(waveArtists) || waveArtists.length === 0) {
    return { next: existing, changed: false };
  }
  const unfollowed = loadUnfollowedWaveArtists();
  const next = existing.map((a) => ({ ...a }));
  const byLowerName = new Map<string, number>();
  const byId = new Map<string, number>();
  next.forEach((a, idx) => {
    byLowerName.set(a.name.trim().toLowerCase(), idx);
    byId.set(a.id, idx);
  });

  let changed = false;
  const baseTs = Date.now();
  const additions: FollowedArtist[] = [];

  waveArtists.forEach((rawName, idx) => {
    const cleanName = typeof rawName === 'string' ? rawName.trim() : '';
    if (!cleanName) return;
    const lower = cleanName.toLowerCase();
    const slugId = lower.replace(/\s+/g, '-');
    const avatar = waveAvatars?.[cleanName] || waveAvatars?.[lower];

    const existingIdx = byLowerName.has(lower) ? byLowerName.get(lower)! : byId.get(slugId);
    if (existingIdx !== undefined) {
      if (!next[existingIdx].avatarUrl && avatar) {
        next[existingIdx].avatarUrl = avatar;
        changed = true;
      }
      return;
    }

    if (unfollowed.has(lower)) return;

    additions.push({
      id: slugId,
      name: cleanName,
      avatarUrl: avatar,
      source: 'YT',
      followedAt: baseTs - idx,
    });
    byLowerName.set(lower, next.length + additions.length - 1);
    byId.set(slugId, next.length + additions.length - 1);
    changed = true;
  });

  if (!changed) return { next: existing, changed: false };
  return { next: [...next, ...additions], changed: true };
}

let lastWaveArtistsRef: string[] = useSettingsStore.getState().favoriteArtists || [];
let lastWaveAvatarsRef: Record<string, string> = useSettingsStore.getState().favoriteArtistAvatars || {};
useSettingsStore.subscribe((state) => {
  const curArtists = state.favoriteArtists || [];
  const curAvatars = state.favoriteArtistAvatars || {};
  if (curArtists === lastWaveArtistsRef && curAvatars === lastWaveAvatarsRef) return;

  const prevLower = new Set(lastWaveArtistsRef.map((n) => n.trim().toLowerCase()));
  const newlyAdded = curArtists.filter((n) => !prevLower.has(n.trim().toLowerCase()));
  lastWaveArtistsRef = curArtists;
  lastWaveAvatarsRef = curAvatars;

  if (!useLibraryStore.getState().isDbReady) return;
  void useLibraryStore.getState().syncWaveArtists(curArtists, curAvatars, newlyAdded);
});

let lastSyncTimestamp = 0;
if (typeof window !== 'undefined') {
  const trySilentSync = (minIntervalMs: number) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const now = Date.now();
    if (now - lastSyncTimestamp > minIntervalMs) {
      lastSyncTimestamp = now;
      useLibraryStore.getState().syncCloudLibrary({ silent: true });
    }
  };

  window.addEventListener('focus', () => {
    trySilentSync(45000);
  });

  setInterval(() => {
    trySilentSync(180000);
  }, 180000);
}

