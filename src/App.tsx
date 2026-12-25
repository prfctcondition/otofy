import { useAudioReactive } from './audio/useAudioReactive';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ViewportMode, Track, Playlist, ArtistDetails, SourceType, IconType } from './types';
import { TopNavbar } from './components/TopNavbar';
import { LeftLibraryDock } from './components/LeftLibraryDock';
import { LiquidHeroHeader } from './components/LiquidHeroHeader';
import { DenseTrackTable } from './components/DenseTrackTable';
import { ArtistDiscographySection } from './components/ArtistDiscographySection';
import { DockPlayerBar } from './components/DockPlayerBar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { HomeScreen } from './components/HomeScreen';
import { GenreCatalogScreen } from './components/GenreCatalogScreen';
import { MoodsAndGenresView } from './components/MoodsAndGenresView';
import { OnboardingModal } from './components/OnboardingModal';
import { FavoriteGenresModal } from './components/FavoriteGenresModal';
import { WaveGeneratingModal } from './components/WaveGeneratingModal';
import { SuggestedTracksSection } from './components/SuggestedTracksSection';
import { SettingsScreen } from './components/SettingsScreen';
import { StatsScreen } from './components/StatsScreen';
import { initAnalyticsTracker } from './services/analyticsService';
import { StationItem, MadeForYouItem, QuickAccessItem } from './data/homeData';
import { apiGetGenreTracks } from './services/musicApiService';

import { usePlayerStore } from './store/playerStore';
import { useLibraryStore, registerScrollGetter } from './store/libraryStore';
import { useSearchStore } from './store/searchStore';
import { useSettingsStore } from './store/settingsStore';
import { useCloudAccountStore } from './store/cloudAccountStore';
import { useConnectStore } from './store/connectStore';
import { useDownloadStore } from './store/downloadStore';
import { useNetworkStore } from './store/networkStore';
import { useContextMenuStore } from './store/contextMenuStore';
import { useToastStore } from './store/toastStore';

import { TrackContextMenu } from './components/TrackContextMenu';
import { PlaylistContextMenu } from './components/PlaylistContextMenu';
import { ConfirmDeleteModal } from './components/ConfirmDeleteModal';
import {
  createShortPlaylistShareLink,
  fetchShortSharedPlaylist,
  parseOtofyShareLink,
  type ParsedOtofyShareLink,
} from './services/shareCodeService';
import { EqualizerModal } from './components/EqualizerModal';
import { QueueModal } from './components/QueueModal';
import { SharePlaylistModal } from './components/SharePlaylistModal';
import { ImportPlaylistModal } from './components/ImportPlaylistModal';
import { CreatePlaylistModal } from './components/CreatePlaylistModal';
import { EditPlaylistModal } from './components/EditPlaylistModal';
import { AccountSyncModal } from './components/AccountSyncModal';
import { ListenTogetherJoinRequestModal } from './components/ListenTogetherJoinRequestModal';
import { ListenTogetherLeaveConfirmModal } from './components/ListenTogetherLeaveConfirmModal';
import { listenTogetherService } from './services/listenTogetherService';

const LazyWhatsNewModal = React.lazy(() => import('./components/WhatsNewModal'));
const WHATS_NEW_KEY = 'otofy_seen_whats_new_v1_2_22';
import { LyricsModal } from './components/LyricsModal';
import { LyricsPanel } from './components/LyricsPanel';
import { FullscreenLyricsModal } from './components/FullscreenLyricsModal';
import { getTrackCanonicalKey } from './utils/trackUtils';
import { UpdateAvailableModal } from './components/UpdateAvailableModal';
import { SearchResultsOverlay } from './components/SearchResultsOverlay';
import { BatchDownloadBanner } from './components/BatchDownloadBanner';
import { ToastContainer } from './components/ToastContainer';
import { seedDatabaseIfEmpty } from './db/seeds';
import repo from './db/repository';
import {
  getStoredDailyMixes,
  getDailyMixTracks,
  getStationTracks,
  computeMixMeta,
} from './services/dailyMixService';

export default function App() {
  const libraryStore = useLibraryStore(
    useShallow((s) => ({
      playlists: s.playlists,
      selectedPlaylistId: s.selectedPlaylistId,
      currentPlaylistTracks: s.currentPlaylistTracks,
      viewingPlaylist: s.viewingPlaylist,
      currentArtistDetails: s.currentArtistDetails,
      isLoadingTracks: s.isLoadingTracks,
      currentView: s.currentView,
      viewportMode: s.viewportMode,
      isSidebarCollapsed: s.isSidebarCollapsed,
      isRightPanelOpen: s.isRightPanelOpen,
      selectedFilter: s.selectedFilter,
      globalSearch: s.globalSearch,
      playlistSearch: s.playlistSearch,
      isPlaylistSearchVisible: s.isPlaylistSearchVisible,
      mobileActiveTab: s.mobileActiveTab,
      isEqModalOpen: s.isEqModalOpen,
      isShareModalOpen: s.isShareModalOpen,
      isImportModalOpen: s.isImportModalOpen,
      isCreatePlaylistModalOpen: s.isCreatePlaylistModalOpen,
      isSyncModalOpen: s.isSyncModalOpen,
      isLyricsModalOpen: s.isLyricsModalOpen,
      isQueueOpen: s.isQueueOpen,
      isFullscreenLyrics: s.isFullscreenLyrics,
      isUpdateModalOpen: s.isUpdateModalOpen,
      updateInfo: s.updateInfo,
      canGoBack: s.historyIndex > 0,
      canGoForward: s.historyIndex < s.history.length - 1,
      loadLibrary: s.loadLibrary,
      selectPlaylist: s.selectPlaylist,
      setCustomPlaylistView: s.setCustomPlaylistView,
      setCurrentArtistDetails: s.setCurrentArtistDetails,
      setIsLoadingTracks: s.setIsLoadingTracks,
      setIsLyricsModalOpen: s.setIsLyricsModalOpen,
      setViewportMode: s.setViewportMode,
      setGlobalSearch: s.setGlobalSearch,
      openCatalog: s.openCatalog,
      openStats: s.openStats,
      navigateBack: s.navigateBack,
      navigateForward: s.navigateForward,
      setCurrentView: s.setCurrentView,
      setMobileActiveTab: s.setMobileActiveTab,
      setSelectedFilter: s.setSelectedFilter,
      toggleSidebar: s.toggleSidebar,
      setSidebarCollapsed: s.setSidebarCollapsed,
      toggleCreatePlaylistModal: s.toggleCreatePlaylistModal,
      toggleImportModal: s.toggleImportModal,
      togglePlaylistSearch: s.togglePlaylistSearch,
      setPlaylistSearch: s.setPlaylistSearch,
      saveViewingPlaylistToLibrary: s.saveViewingPlaylistToLibrary,
      toggleLike: s.toggleLike,
      toggleLyricsModal: s.toggleLyricsModal,
      toggleEqModal: s.toggleEqModal,
      toggleQueue: s.toggleQueue,
      toggleShareModal: s.toggleShareModal,
      closeCreatePlaylistModal: s.closeCreatePlaylistModal,
      toggleSyncModal: s.toggleSyncModal,
      closeUpdateModal: s.closeUpdateModal,
      addTrackToPlaylist: s.addTrackToPlaylist,
      removeTrackFromPlaylist: s.removeTrackFromPlaylist,
      createPlaylistFromTracks: s.createPlaylistFromTracks,
      togglePinPlaylist: s.togglePinPlaylist,
      deletePlaylist: s.deletePlaylist,
      recordEntityPlayed: s.recordEntityPlayed,
      updateTracksPopularity: s.updateTracksPopularity,
      setTracklistSort: s.setTracklistSort,
    }))
  );
  const hasSearchOverlayContent = useSearchStore(
    (s) =>
      s.isSearching ||
      s.hasSearched ||
      s.results.length > 0 ||
      Boolean(s.artistCard) ||
      Boolean(s.playlistCard) ||
      s.playlistResults.length > 0
  );
  const mainAmbientRef = useRef<HTMLDivElement | null>(null);
  useAudioReactive(mainAmbientRef);

  const activeTrack = usePlayerStore((s) => s.activeTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isShuffle = usePlayerStore((s) => s.isShuffle);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const playerNextTrack = usePlayerStore((s) => s.nextTrack);
  const playerPrevTrack = usePlayerStore((s) => s.prevTrack);
  const initAudioListeners = usePlayerStore((s) => s.initAudioListeners);

  const {
    playlists,
    selectedPlaylistId,
    currentPlaylistTracks,
    currentView,
    viewportMode,
    isSidebarCollapsed,
    isRightPanelOpen,
    selectedFilter,
    globalSearch,
    playlistSearch,
    isPlaylistSearchVisible,
    mobileActiveTab,
    isEqModalOpen,
    isShareModalOpen,
    isImportModalOpen,
    isCreatePlaylistModalOpen,
    isSyncModalOpen,
    isLyricsModalOpen,
    isQueueOpen,
    isFullscreenLyrics,
  } = libraryStore;
  const activeQueuePlaylistId = usePlayerStore((s) => s.activeQueueContextId);
  const activeQueuePlaylistIdRef = useRef<string | null>(activeQueuePlaylistId);
  activeQueuePlaylistIdRef.current = activeQueuePlaylistId;

  const updateActiveQueuePlaylistId = (id: string | null) => {
    activeQueuePlaylistIdRef.current = id;
    usePlayerStore.getState().setActiveQueueContextId(id);
  };

  const [windowWidth, setWindowWidth] = useState<number>(typeof window !== 'undefined' ? window.innerWidth : 1200);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const sidebarWidth = useSettingsStore((s) => s.sidebarWidth);
  const setSidebarWidth = useSettingsStore((s) => s.setSidebarWidth);
  const isDesktopLyricsOpen = isLyricsModalOpen && windowWidth >= 1100;
  const maxSidebarWidth = useMemo(() => {
    const layoutChrome = isDesktopLyricsOpen ? 336 + 48 : 36;
    return Math.max(220, Math.min(420, windowWidth - layoutChrome - 460));
  }, [windowWidth, isDesktopLyricsOpen]);
  const clampedSidebarWidth = Math.max(220, Math.min(maxSidebarWidth, sidebarWidth || 288));

  useEffect(() => {
    let prevWidth = window.innerWidth;
    const handleResize = () => {
      const width = window.innerWidth;
      setWindowWidth(width);
      if (width < 1100 && prevWidth >= 1100 && libraryStore.isLyricsModalOpen) {
        libraryStore.setIsLyricsModalOpen(false);
      }
      prevWidth = width;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [libraryStore.isLyricsModalOpen]);

  // Guard root window from ever scrolling or displacing out of view
  useEffect(() => {
    const lockWindowScroll = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.documentElement && (document.documentElement.scrollTop !== 0 || document.documentElement.scrollLeft !== 0)) {
        document.documentElement.scrollTop = 0;
        document.documentElement.scrollLeft = 0;
      }
      if (document.body && (document.body.scrollTop !== 0 || document.body.scrollLeft !== 0)) {
        document.body.scrollTop = 0;
        document.body.scrollLeft = 0;
      }
    };
    window.addEventListener('scroll', lockWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', lockWindowScroll);
  }, []);

  const isCompactLayout = windowWidth < 1100;
  const currentLanguage = useSettingsStore((s) => s.language);
  const onboardingCompleted = useSettingsStore((s) => s.onboardingCompleted);
  const isOnboardingModalOpen = useSettingsStore((s) => s.isOnboardingModalOpen);
  const setIsOnboardingModalOpen = useSettingsStore((s) => s.setIsOnboardingModalOpen);
  const isGenrePickerModalOpen = useSettingsStore((s) => s.isGenrePickerModalOpen);
  const setIsGenrePickerModalOpen = useSettingsStore((s) => s.setIsGenrePickerModalOpen);
  const isWaveGeneratingModalOpen = useSettingsStore((s) => s.isWaveGeneratingModalOpen);
  const setIsWaveGeneratingModalOpen = useSettingsStore((s) => s.setIsWaveGeneratingModalOpen);
  const isCloudSignedIn = useCloudAccountStore((s) => Boolean(s.user));
  const [showWhatsNew, setShowWhatsNew] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WHATS_NEW_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const canRenderWhatsNew = showWhatsNew && onboardingCompleted && !isCloudSignedIn;

  useEffect(() => {
    document.documentElement.lang = currentLanguage;
  }, [currentLanguage]);

  // Initialize Otofy Cloud Sync session & handle otofy:// deep links (Listen Together + OAuth)
  useEffect(() => {
    void useCloudAccountStore.getState().initCloudSession();
    const unsubConnect = useConnectStore.getState().initConnect();
    const bgMatchTimer = window.setTimeout(() => {
      import('./services/spotifyBackgroundMatcher')
        .then((m) => m.startSpotifyBackgroundMatching())
        .catch(() => {});
    }, 6000);

    const openSharedLinkTarget = async (parsed: ParsedOtofyShareLink) => {
      if (parsed.kind === 'playlist_id') {
        const fetched = await fetchShortSharedPlaylist(parsed.id);
        if (!fetched || fetched.tracks.length === 0) {
          useToastStore.getState().error('Shared Playlist', 'Could not load this shared playlist link.');
          return;
        }
        await openSharedLinkTarget({ kind: 'playlist', data: fetched });
        return;
      }

      if (parsed.kind === 'playlist') {
        const data = parsed.data;
        const tracks: Track[] = data.tracks.map((t, idx) => {
          const mins = Math.floor((t.durationSec || 0) / 60);
          const secs = Math.floor((t.durationSec || 0) % 60);
          return {
            id: `shared-${t.source.toLowerCase()}-${t.sourceId}-${idx}`,
            number: idx + 1,
            title: t.title,
            artist: t.artist,
            album: data.title,
            dateAdded: 'Shared',
            duration: t.durationSec > 0 ? `${mins}:${String(secs).padStart(2, '0')}` : '0:00',
            durationSec: t.durationSec || 0,
            source: t.source,
            sourceLabel: t.source === 'SC' ? 'SoundCloud' : 'YouTube Music',
            sourceId: t.sourceId,
            artworkUrl:
              t.artworkUrl ||
              (t.source === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(t.sourceId)
                ? `https://i.ytimg.com/vi/${t.sourceId}/hqdefault.jpg`
                : undefined),
            externalUrl:
              t.source === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(t.sourceId)
                ? `https://music.youtube.com/watch?v=${t.sourceId}`
                : undefined,
            isLiked: false,
            iconName: 'music',
            gradientFrom: '#3B82F6',
            gradientTo: '#8B5CF6',
          };
        });
        useLibraryStore.getState().setCustomPlaylistView(data.title, tracks, {
          id: `shared-pl-${Date.now()}`,
          type: 'Playlist',
          creator: data.creator || 'Otofy',
          songCount: tracks.length,
          artworkUrl: data.artworkUrl || tracks.find((tr) => tr.artworkUrl)?.artworkUrl,
        });
        useToastStore.getState().success('Shared Playlist', `Opened "${data.title}" (${tracks.length} tracks).`);
        return;
      }

      if (parsed.kind === 'track') {
        const openEphemeralTrackView = (trackObj: Track) => {
          useLibraryStore.getState().setCustomPlaylistView(trackObj.title, [trackObj], {
            id: `shared-track-view-${Date.now()}`,
            type: 'Album',
            releaseType: 'Single',
            creator: trackObj.artist,
            songCount: 1,
            duration: trackObj.duration !== '0:00' ? trackObj.duration : '1 track',
            artworkUrl: trackObj.artworkUrl,
            source: trackObj.source === 'SC' ? 'SC' : 'YT',
          });
          useToastStore.getState().success('Shared Track', `Opened "${trackObj.title}".`);
        };

        // 1. Fast path: new compact track link already embeds full metadata + artwork
        if (parsed.track) {
          const t = parsed.track;
          const mins = Math.floor((t.durationSec || 0) / 60);
          const secs = Math.floor((t.durationSec || 0) % 60);
          const trackObj: Track = {
            id: `shared-track-${t.source.toLowerCase()}-${t.sourceId}`,
            number: 1,
            title: t.title,
            artist: t.artist,
            album: t.title,
            dateAdded: 'Shared',
            duration: t.durationSec > 0 ? `${mins}:${String(secs).padStart(2, '0')}` : '0:00',
            durationSec: t.durationSec || 0,
            source: t.source,
            sourceLabel: t.source === 'SC' ? 'SoundCloud' : 'YouTube Music',
            sourceId: t.sourceId,
            artworkUrl:
              t.artworkUrl ||
              (t.source === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(t.sourceId)
                ? `https://i.ytimg.com/vi/${t.sourceId}/hqdefault.jpg`
                : undefined),
            externalUrl:
              t.source === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(t.sourceId)
                ? `https://music.youtube.com/watch?v=${t.sourceId}`
                : undefined,
            isLiked: false,
            iconName: 'music',
            gradientFrom: '#3B82F6',
            gradientTo: '#8B5CF6',
          };
          openEphemeralTrackView(trackObj);
          return;
        }

        // 2. Legacy link fallback (#t=YT:<id> / #t=SC:<id>): check local library first, then search
        const libState = useLibraryStore.getState();
        const existingLocal =
          libState.currentPlaylistTracks.find(
            (tr) => tr.source === parsed.source && tr.sourceId === parsed.sourceId
          ) ||
          usePlayerStore.getState().queue.find(
            (tr) => tr.source === parsed.source && tr.sourceId === parsed.sourceId
          );

        if (existingLocal) {
          openEphemeralTrackView({
            ...existingLocal,
            id: `shared-track-${parsed.source.toLowerCase()}-${parsed.sourceId}`,
            number: 1,
            dateAdded: 'Shared',
          });
          return;
        }

        const queryUrl =
          parsed.source === 'YT'
            ? `https://music.youtube.com/watch?v=${parsed.sourceId}`
            : parsed.sourceId;
        try {
          if (window.electronAPI?.searchMusic) {
            const res = await window.electronAPI.searchMusic(queryUrl, parsed.source, 'raw');
            const list = Array.isArray(res) ? res : res?.results || [];
            const found = list[0];
            if (found) {
              const trackObj: Track = {
                id: `shared-track-${(found.source || parsed.source).toLowerCase()}-${found.sourceId || parsed.sourceId}`,
                number: 1,
                title: found.title || 'Shared Track',
                artist: found.artist || (parsed.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
                artists: found.artists,
                album: found.album || found.title || '',
                dateAdded: 'Shared',
                duration: found.duration || '0:00',
                durationSec: found.durationSec || 0,
                source: found.source || parsed.source,
                sourceLabel: found.sourceLabel || (parsed.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
                sourceId: found.sourceId || parsed.sourceId,
                artworkUrl: found.artworkUrl,
                artistBrowseId: found.artistBrowseId,
                artistBrowseIds: found.artistBrowseIds,
                artistUrl: found.artistUrl,
                albumBrowseId: found.albumBrowseId,
                externalUrl: found.externalUrl,
                isLiked: false,
                iconName: 'music',
                gradientFrom: '#3B82F6',
                gradientTo: '#8B5CF6',
              };
              openEphemeralTrackView(trackObj);
              return;
            }
          }
          // Last-resort ephemeral stub (isolated ID, never overwrites DB, never auto-plays)
          const fallbackTrack: Track = {
            id: `shared-track-${parsed.source.toLowerCase()}-${parsed.sourceId}`,
            number: 1,
            title: 'Shared Track',
            artist: parsed.source === 'SC' ? 'SoundCloud' : 'YouTube Music',
            album: '',
            dateAdded: 'Shared',
            duration: '0:00',
            durationSec: 0,
            source: parsed.source,
            sourceLabel: parsed.source === 'SC' ? 'SoundCloud' : 'YouTube Music',
            sourceId: parsed.sourceId,
            artworkUrl:
              parsed.source === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(parsed.sourceId)
                ? `https://i.ytimg.com/vi/${parsed.sourceId}/hqdefault.jpg`
                : undefined,
            isLiked: false,
            iconName: 'music',
            gradientFrom: '#3B82F6',
            gradientTo: '#8B5CF6',
          };
          openEphemeralTrackView(fallbackTrack);
        } catch (err) {
          console.warn('[DeepLink] Failed to open shared track:', err);
        }
      }
    };

    const handleDeepLinkUrl = (rawUrl: string) => {
      if (!rawUrl || !rawUrl.startsWith('otofy://')) return;
      try {
        const shareParsed = parseOtofyShareLink(rawUrl);
        if (shareParsed) {
          void openSharedLinkTarget(shareParsed);
          return;
        }
        const parsed = new URL(rawUrl);
        if (parsed.hostname === 'join') {
          const token = parsed.pathname.replace(/^\/+/, '').trim() || parsed.searchParams.get('token') || '';
          if (token) {
            useCloudAccountStore.getState().joinListenTogether(token);
          }
        } else if (parsed.hostname === 'auth') {
          const accessToken = parsed.searchParams.get('access_token') || '';
          const refreshToken = parsed.searchParams.get('refresh_token') || undefined;
          if (accessToken) {
            void useCloudAccountStore.getState().completeOAuthDeepLink(accessToken, refreshToken);
          }
        }
      } catch (err) {
        console.warn('[DeepLink] Failed to parse URL:', rawUrl, err);
      }
    };

    const onCustomShareOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<ParsedOtofyShareLink>).detail;
      if (detail) void openSharedLinkTarget(detail);
    };
    window.addEventListener('otofy:open-share-link', onCustomShareOpen);

    if (window.electronAPI?.consumePendingDeepLink) {
      void window.electronAPI.consumePendingDeepLink().then((pending) => {
        if (pending) handleDeepLinkUrl(pending);
      });
    }

    const unsub = window.electronAPI?.onDeepLink?.(handleDeepLinkUrl);
    return () => {
      window.removeEventListener('otofy:open-share-link', onCustomShareOpen);
      unsub?.();
      unsubConnect();
    };
  }, []);

  const trackMenu = useContextMenuStore((s) => s.trackMenu);
  const playlistMenu = useContextMenuStore((s) => s.playlistMenu);
  const confirmDelete = useContextMenuStore((s) => s.confirmDelete);
  const editingPlaylist = useContextMenuStore((s) => s.editingPlaylist);
  const closeTrackMenu = useContextMenuStore((s) => s.closeTrackMenu);
  const closePlaylistMenu = useContextMenuStore((s) => s.closePlaylistMenu);
  const closeConfirmDelete = useContextMenuStore((s) => s.closeConfirmDelete);
  const closeEditPlaylist = useContextMenuStore((s) => s.closeEditPlaylist);

  const mainScrollRef = useRef<HTMLDivElement>(null);
  const mobileScrollRef = useRef<HTMLDivElement>(null);

  const getActiveScrollContainer = useCallback((): HTMLElement | null => {
    if (viewportMode === 'mobile' && mobileScrollRef.current) {
      return mobileScrollRef.current;
    }
    if (currentView === 'home') return document.getElementById('home-screen-view');
    if (currentView === 'catalog') return document.getElementById('moods-and-genres-view');
    if (currentView === 'settings') return document.getElementById('settings-screen');
    if (currentView === 'stats') return document.getElementById('stats-screen');
    return mainScrollRef.current || mobileScrollRef.current;
  }, [currentView, viewportMode]);

  useEffect(() => {
    registerScrollGetter(() => getActiveScrollContainer()?.scrollTop ?? 0);
    return () => registerScrollGetter(null);
  }, [getActiveScrollContainer]);

  const pendingRestoreScroll = useLibraryStore((s) => s.pendingRestoreScroll);
  const lastScrollNavKeyRef = useRef<string>('');

  useEffect(() => {
    const navKey = `${currentView}|${selectedPlaylistId}|${libraryStore.viewingPlaylist?.id ?? ''}|${mobileActiveTab}`;
    const restore = useLibraryStore.getState().pendingRestoreScroll;

    if (restore) {
      lastScrollNavKeyRef.current = navKey;
      const targetScroll = Math.max(0, restore.scrollTop);
      // Wait for async list reload (only when a history entry was evicted past memory budget)
      if (currentView === 'playlist' && libraryStore.isLoadingTracks && currentPlaylistTracks.length === 0) {
        return;
      }
      let attempts = 0;
      let rafId = 0;
      let cancelled = false;
      const tryApplyScroll = () => {
        if (cancelled) return;
        const el = getActiveScrollContainer();
        if (el) {
          el.scrollTop = targetScroll;
          const reached = targetScroll === 0 || el.scrollTop >= targetScroll - 4;
          if (reached || attempts >= 10) {
            useLibraryStore.getState().clearPendingRestoreScroll();
            return;
          }
        }
        attempts++;
        if (attempts <= 10) {
          rafId = requestAnimationFrame(tryApplyScroll);
        } else {
          useLibraryStore.getState().clearPendingRestoreScroll();
        }
      };
      rafId = requestAnimationFrame(tryApplyScroll);
      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
      };
    }

    // Only reset scroll to top on an actual forward/new navigation,
    // NEVER when pendingRestoreScroll clears or track counts update.
    if (lastScrollNavKeyRef.current !== navKey) {
      lastScrollNavKeyRef.current = navKey;
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
      if (mobileScrollRef.current) {
        mobileScrollRef.current.scrollTop = 0;
      }
    }
  }, [
    currentView,
    selectedPlaylistId,
    libraryStore.viewingPlaylist?.id,
    mobileActiveTab,
    pendingRestoreScroll?.seq,
    libraryStore.isLoadingTracks,
    currentPlaylistTracks.length,
    getActiveScrollContainer,
  ]);

  useEffect(() => {
    const initApp = async () => {
      // One-time cache reset to clear outdated playlist metadata and build fresh collections
      const cacheCleaned = await repo.getSetting('cache_cleaned_v5');
      if (!cacheCleaned) {
        await repo.clearAllPlaylistCache();
        await repo.setSetting('cache_cleaned_v5', 'true');
      }

      await seedDatabaseIfEmpty();
      await libraryStore.loadLibrary();
      await usePlayerStore.getState().hydratePlaybackModes();
      await useSettingsStore.getState().initFromSystem();
      initAnalyticsTracker();

      // Initial scan and load of downloaded/local files
      try {
        await useDownloadStore.getState().loadDownloadedTracks();
      } catch (dlErr) {
        console.warn('[App] Initial download scan error:', dlErr);
      }
    };

    initApp();
    const cleanupAudio = initAudioListeners();
    const cleanupDl = useDownloadStore.getState().initListeners();
    const cleanupNet = useNetworkStore.getState().initNetworkListeners();

    // Silent background check for updates on startup (modal is strictly shown only if hasUpdate is true)
    const updateTimer = setTimeout(async () => {
      try {
        if (window.electronAPI?.checkForUpdates) {
          const res = await window.electronAPI.checkForUpdates();
          if (res && res.hasUpdate) {
            useLibraryStore.getState().openUpdateModal(res);
          }
        }
      } catch {
        // Silent: no notifications or errors on cold start
      }
    }, 3000);

    return () => {
      clearTimeout(updateTimer);
      cleanupAudio?.();
      cleanupDl?.();
      cleanupNet?.();
    };
  }, []);

  const currentPlaylist = useMemo(() => {
    if (libraryStore.viewingPlaylist && libraryStore.viewingPlaylist.id === selectedPlaylistId) {
      return libraryStore.viewingPlaylist;
    }
    return (
      playlists.find((pl) => pl.id === selectedPlaylistId) ||
      libraryStore.viewingPlaylist ||
      playlists[0] ||
      ({} as Playlist)
    );
  }, [playlists, selectedPlaylistId, libraryStore.viewingPlaylist]);

  const isCurrentPlaylistInLibrary = useMemo(() => {
    return playlists.some(
      (p) =>
        p.id === currentPlaylist.id ||
        (p.title && currentPlaylist.title && p.title.toLowerCase() === currentPlaylist.title.toLowerCase())
    );
  }, [playlists, currentPlaylist]);

  const inspectionTrack = activeTrack || currentPlaylistTracks[0];

  const currentTrackIndex = useMemo(() => {
    if (!activeTrack) return -1;
    return currentPlaylistTracks.findIndex((t) => t.id === activeTrack.id);
  }, [currentPlaylistTracks, activeTrack]);

  const nextTrack = useMemo(() => {
    if (currentPlaylistTracks.length === 0 || currentTrackIndex === -1) return undefined;
    const nextIdx = (currentTrackIndex + 1) % currentPlaylistTracks.length;
    return currentPlaylistTracks[nextIdx];
  }, [currentPlaylistTracks, currentTrackIndex]);

  const filteredTracks = useMemo(() => {
    return currentPlaylistTracks.filter((track) => {
      // In-playlist search (within table header)
      if (isPlaylistSearchVisible && playlistSearch.trim()) {
        const query = playlistSearch.toLowerCase();
        const matchPlaylist =
          track.title.toLowerCase().includes(query) ||
          track.artist.toLowerCase().includes(query) ||
          track.album.toLowerCase().includes(query);
        if (!matchPlaylist) return false;
      }

      return true;
    });
  }, [currentPlaylistTracks, playlistSearch, isPlaylistSearchVisible]);

  const [hasMoreTracks, setHasMoreTracks] = useState(false);
  const [isLoadingMoreTracks, setIsLoadingMoreTracks] = useState(false);

  const handleLoadMoreArtistTracks = async () => {
    if (isLoadingMoreTracks) return;
    const currentLib = useLibraryStore.getState();
    const viewing = currentLib.viewingPlaylist;
    if (!viewing || viewing.type !== 'Artist') return;
    const channelId = currentLib.currentArtistDetails?.channelId || currentLib.currentArtistDetails?.browseId;
    const artistSource = currentLib.currentArtistDetails?.source || viewing.source;
    // SoundCloud artist tracks are already paginated inside scResolver.getArtistDetails; never send numeric SC ID to YouTube
    if (!channelId || artistSource === 'SC' || /^\d+$/.test(channelId)) {
      setHasMoreTracks(false);
      return;
    }

    setIsLoadingMoreTracks(true);
    try {
      let fullResults: any[] | null = null;
      if (window.electronAPI?.getArtistFullTracks) {
        fullResults = await window.electronAPI.getArtistFullTracks(channelId, viewing.title, artistSource);
      } else {
        const res = await fetch(`/api/music/artist-full-tracks?channelId=${encodeURIComponent(channelId)}&artistName=${encodeURIComponent(viewing.title)}`);
        if (res.ok) {
          fullResults = await res.json();
        }
      }

      if (fullResults && fullResults.length > 0) {
        const freshState = useLibraryStore.getState();
        const currentTracks = freshState.currentPlaylistTracks;
        const existingIds = new Set(currentTracks.map((t) => t.sourceId || t.id));
        const canonicalIndexMap = new Map<string, number>();

        currentTracks.forEach((t, i) => {
          const cKey = getTrackCanonicalKey(t.title);
          if (cKey && !canonicalIndexMap.has(cKey)) {
            canonicalIndexMap.set(cKey, i);
          }
        });

        const updatedCurrentTracks = [...currentTracks];
        const newTracks: Track[] = [];
        let curNumber = currentTracks.length;

        for (const r of fullResults) {
          const rId = r.sourceId || r.id;
          if (existingIds.has(rId)) continue;

          const cKey = getTrackCanonicalKey(r.title);
          if (cKey && canonicalIndexMap.has(cKey)) {
            const existingIdx = canonicalIndexMap.get(cKey)!;
            const existing = updatedCurrentTracks[existingIdx];
            const incomingSec = r.durationSec || 0;
            const existingSec = existing.durationSec || 0;
            const durDiff = Math.abs(incomingSec - existingSec);

            if (existingSec === 0 && incomingSec > 0) {
              updatedCurrentTracks[existingIdx] = {
                ...existing,
                duration: r.duration,
                durationSec: r.durationSec,
                album: existing.album || r.album,
                albumBrowseId: existing.albumBrowseId || r.albumBrowseId,
              };
              existingIds.add(rId);
              continue;
            }

            if (existingSec > 0 && incomingSec > 0 && durDiff <= 8) {
              existingIds.add(rId);
              continue;
            }
          }

          existingIds.add(rId);
          curNumber++;
          const newTrack: Track = {
            id: `artist-${(r.source || 'YT').toLowerCase()}-${viewing.title.replace(/\s+/g, '-').toLowerCase()}-${curNumber}-${r.id || r.sourceId}`,
            number: curNumber,
            title: r.title,
            artist: r.artist || viewing.title,
            artists: r.artists,
            album: r.album || `${viewing.title} - Top Tracks`,
            duration: r.duration,
            durationSec: r.durationSec,
            dateAdded: r.releaseDate && !isNaN(Date.parse(r.releaseDate)) ? new Date(r.releaseDate).toISOString() : (r.releaseDate || ''),
            releaseDate: r.releaseDate,
            releaseYear: r.releaseYear || (r.releaseDate ? String(r.releaseDate).match(/\b(19|20)\d{2}\b/)?.[0] : undefined) || ((r as any).year ? String((r as any).year).match(/\b(19|20)\d{2}\b/)?.[0] : undefined),
            artistBrowseId: r.artistBrowseId || channelId,
            artistBrowseIds: r.artistBrowseIds,
            artistUrl: r.artistUrl,
            albumBrowseId: r.albumBrowseId,
            externalUrl: r.externalUrl,
            views: (r as any).views,
            playbackCount: (r as any).playbackCount || (r as any).playback_count,
            source: (r.source || 'YT') as SourceType,
            sourceLabel: r.sourceLabel || 'YouTube Music',
            sourceId: r.sourceId,
            artworkUrl: r.artworkUrl || (r.sourceId && /^[a-zA-Z0-9_-]{11}$/.test(r.sourceId) ? `https://i.ytimg.com/vi/${r.sourceId}/hqdefault.jpg` : undefined),
            iconName: 'user' as const,
            gradientFrom: '#4338CA',
            gradientTo: '#7C3AED',
            isLiked: false,
          };
          if (cKey && !canonicalIndexMap.has(cKey)) {
            canonicalIndexMap.set(cKey, updatedCurrentTracks.length + newTracks.length);
          }
          newTracks.push(newTrack);
        }

        const combined = [...updatedCurrentTracks, ...newTracks];
        if (newTracks.length > 0) {
          await repo.putTracks(newTracks);
        }
        await repo.putTracks(updatedCurrentTracks);
        const latestState = useLibraryStore.getState();
        const currentDetails = latestState.currentArtistDetails;
        const releaseCount = (currentDetails?.albums?.length || 0) + (currentDetails?.singles?.length || 0);
        const subs = currentDetails?.subscribers;
        const updatedSubtitle = `${combined.length} Official Songs${subs ? ` • ${subs}` : ''}${releaseCount > 0 ? ` • ${releaseCount} Releases` : ''}`;

        useLibraryStore.setState({
          currentPlaylistTracks: combined,
          viewingPlaylist: latestState.viewingPlaylist
            ? {
                ...latestState.viewingPlaylist,
                creator: updatedSubtitle,
                songCount: combined.length,
              }
            : null,
        });

            // If user is actively playing from this artist, append newly loaded discography tracks to player queue
            const currentPlayerState = usePlayerStore.getState();
            const active = currentPlayerState.activeTrack;
            const isPlayingThisArtist =
              activeQueuePlaylistIdRef.current === viewing.id ||
              activeQueuePlaylistId === viewing.id ||
              currentPlayerState.queueSource === 'artist' ||
              Boolean(active && (
                (active.artist && active.artist.toLowerCase().includes(viewing.title.toLowerCase())) ||
                (viewing.title && viewing.title.toLowerCase().includes((active.artist || '').toLowerCase()))
              ));

            if (isPlayingThisArtist) {
              const curQ = currentPlayerState.queue;
              const curQIds = new Set(curQ.map((t) => t.sourceId || t.id));
              const additions = newTracks.filter((t) => !curQIds.has(t.sourceId || t.id));
              if (additions.length > 0) {
                const fullQueue = [...curQ, ...additions];
                usePlayerStore.setState({
                  queue: fullQueue,
                });
                if (typeof window !== 'undefined' && window.localStorage) {
                  try {
                    localStorage.setItem('otofy_last_queue', JSON.stringify(fullQueue));
                    localStorage.setItem('otofy_last_queue_index', String(currentPlayerState.queueIndex));
                    localStorage.setItem('otofy_last_queue_source', 'artist');
                  } catch {}
                }
              }
            }
          }
        } catch (err) {
      console.error('[App] Failed to load more artist tracks:', err);
    } finally {
      setHasMoreTracks(false);
      setIsLoadingMoreTracks(false);
    }
  };

  const tracklistSortBy = useLibraryStore((s) => s.tracklistSortBy);
  const tracklistSortOrder = useLibraryStore((s) => s.tracklistSortOrder);

  const sortedTracks = useMemo(() => {
    if (tracklistSortBy === 'custom' || filteredTracks.length <= 1) {
      return filteredTracks;
    }

    const list = [...filteredTracks];
    const dir = tracklistSortOrder === 'desc' ? -1 : 1;

    if (tracklistSortBy === 'dateAdded') {
      const timeMap = new Map<Track, number>();
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const parsed = t.dateAdded ? Date.parse(t.dateAdded) : 0;
        timeMap.set(t, Number.isFinite(parsed) ? parsed : 0);
      }
      list.sort((a, b) => {
        const timeA = timeMap.get(a) || 0;
        const timeB = timeMap.get(b) || 0;
        const cmp = timeA !== timeB ? timeA - timeB : (a.number || 0) - (b.number || 0);
        return cmp * dir;
      });
      return list;
    }

    if (tracklistSortBy === 'duration') {
      list.sort((a, b) => ((a.durationSec || 0) - (b.durationSec || 0)) * dir);
      return list;
    }

    if (tracklistSortBy === 'title') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || '') * dir);
      return list;
    }

    if (tracklistSortBy === 'artist') {
      list.sort((a, b) => (a.artist || '').localeCompare(b.artist || '') * dir);
      return list;
    }

    // popularity
    const popMap = new Map<Track, number>();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      let pop = 0;
      if (typeof t.views === 'number' && t.views > 0) pop = t.views;
      else if (typeof t.playbackCount === 'number' && t.playbackCount > 0) pop = t.playbackCount;
      else if (typeof (t as any).playback_count === 'number' && (t as any).playback_count > 0) pop = (t as any).playback_count;
      else if (t.id.startsWith('artist-') && typeof t.number === 'number' && t.number > 0) {
        pop = Math.max(1, 1000000 - t.number * 1000);
      }
      popMap.set(t, pop);
    }

    list.sort((a, b) => {
      const popA = popMap.get(a) || 0;
      const popB = popMap.get(b) || 0;
      const cmp = popA !== popB ? popA - popB : (b.number || 0) - (a.number || 0);
      return cmp * dir;
    });
    return list;
  }, [filteredTracks, tracklistSortBy, tracklistSortOrder]);

  // Conduct popularity analysis on current tracks (batched to avoid N/25 full re-renders)
  useEffect(() => {
    if (!currentPlaylistTracks || currentPlaylistTracks.length === 0) return;
    if (currentPlaylist.type === 'Artist' && currentPlaylistTracks.some((t) => (t.views || 0) > 0)) {
      return;
    }

    const missing = currentPlaylistTracks
      .filter((t) => !t.views || t.views === 0)
      .map((t) => ({
        id: t.id,
        sourceId: t.sourceId,
        source: t.source === 'SC' ? ('SC' as const) : ('YT' as const),
      }));

    if (missing.length === 0) return;

    let isCancelled = false;
    const timer = setTimeout(async () => {
      try {
        const batchSize = 25;
        const aggregatedPopMap: Record<string, number> = {};
        for (let i = 0; i < missing.length; i += batchSize) {
          if (isCancelled) break;
          const chunk = missing.slice(i, i + batchSize);
          let popMap: Record<string, number> | null = null;
          if (window.electronAPI?.analyzeTracksPopularity) {
            popMap = await window.electronAPI.analyzeTracksPopularity(chunk);
          } else {
            try {
              const resp = await fetch('/api/music/popularity', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(chunk),
              });
              if (resp.ok) popMap = await resp.json();
            } catch {}
          }
          if (!isCancelled && popMap) {
            Object.assign(aggregatedPopMap, popMap);
          }
        }
        if (!isCancelled && Object.keys(aggregatedPopMap).length > 0) {
          await libraryStore.updateTracksPopularity(aggregatedPopMap);
        }
      } catch (err) {
        console.warn('[App] analyzeTracksPopularity error:', err);
      }
    }, 350);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [currentPlaylist.id, currentPlaylistTracks.length]);

  const isCurrentPlaylistActive = useMemo(() => {
    if (!activeTrack || sortedTracks.length === 0) return false;
    // Strict context check whenever activeQueuePlaylistId is known so opening a different
    // album/artist/playlist that shares the currently playing track never hijacks Play/Pause
    if (activeQueuePlaylistId !== null) {
      return activeQueuePlaylistId === currentPlaylist.id;
    }
    // Fallback only immediately after app launch before any playlist/track context is set
    return sortedTracks.some(
      (tr) =>
        tr.id === activeTrack.id ||
        (Boolean(tr.sourceId) && Boolean(activeTrack.sourceId) && tr.sourceId === activeTrack.sourceId)
    );
  }, [activeTrack, sortedTracks, activeQueuePlaylistId, currentPlaylist.id]);

  const recordCurrentEntityPlayed = () => {
    if (!currentPlaylist) return;
    if (currentPlaylist.type === 'Artist') {
      const art = useLibraryStore.getState().followedArtists.find(
        (a) => a.name.toLowerCase() === currentPlaylist.title.toLowerCase() || a.id === currentPlaylist.id
      );
      if (art) {
        libraryStore.recordEntityPlayed(art.id, 'artist');
      }
    } else if (currentPlaylist.type === 'Album') {
      const cleanPlId = currentPlaylist.id.replace(/^album[-_]/i, '').trim();
      const alb = useLibraryStore.getState().savedAlbums.find(
        (a) =>
          a.id === currentPlaylist.id ||
          a.id === cleanPlId ||
          (a.playlistId && a.playlistId === cleanPlId) ||
          a.title.toLowerCase() === currentPlaylist.title.toLowerCase()
      );
      if (alb) {
        libraryStore.recordEntityPlayed(alb.id, 'album');
      }
    } else {
      libraryStore.recordEntityPlayed(currentPlaylist.id, 'playlist');
    }
  };

  const handleTogglePlaylistPlay = () => {
    if (isCurrentPlaylistActive) {
      togglePlay();
    } else if (sortedTracks.length > 0) {
      updateActiveQueuePlaylistId(currentPlaylist.id);
      recordCurrentEntityPlayed();
      const qSource = currentPlaylist.type === 'Artist' ? 'artist' : currentPlaylist.type === 'Album' ? 'album' : 'playlist';
      playTrack(sortedTracks[0], sortedTracks, qSource);
      if (currentPlaylist.type === 'Artist' && hasMoreTracks) {
        handleLoadMoreArtistTracks();
      }
    }
  };

  const handleTogglePlaylistShuffle = () => {
    toggleShuffle();
    if (sortedTracks.length > 0) {
      updateActiveQueuePlaylistId(currentPlaylist.id);
      recordCurrentEntityPlayed();
      const randomIdx = Math.floor(Math.random() / (1 / Math.max(1, sortedTracks.length)));
      const qSource = currentPlaylist.type === 'Artist' ? 'artist' : currentPlaylist.type === 'Album' ? 'album' : 'playlist';
      playTrack(sortedTracks[randomIdx], sortedTracks, qSource);
      if (currentPlaylist.type === 'Artist' && hasMoreTracks) {
        handleLoadMoreArtistTracks();
      }
    }
  };

  const selectTrackImplRef = useRef((track: Track, queue: Track[]) => {
    updateActiveQueuePlaylistId(currentPlaylist.id);
    recordCurrentEntityPlayed();
    const qSource = currentPlaylist.type === 'Artist' ? 'artist' : currentPlaylist.type === 'Album' ? 'album' : 'playlist';
    playTrack(track, queue, qSource);
    if (currentPlaylist.type === 'Artist' && hasMoreTracks) {
      handleLoadMoreArtistTracks();
    }
  });
  selectTrackImplRef.current = (track: Track, queue: Track[]) => {
    updateActiveQueuePlaylistId(currentPlaylist.id);
    recordCurrentEntityPlayed();
    const qSource = currentPlaylist.type === 'Artist' ? 'artist' : currentPlaylist.type === 'Album' ? 'album' : 'playlist';
    playTrack(track, queue, qSource);
    if (currentPlaylist.type === 'Artist' && hasMoreTracks) {
      handleLoadMoreArtistTracks();
    }
  };
  const handleSelectTrack = useCallback((track: Track, queue: Track[]) => {
    selectTrackImplRef.current(track, queue);
  }, []);

  const handleNextTrack = () => {
    playerNextTrack();
  };

  const handlePreviousTrack = () => {
    playerPrevTrack();
  };

  const handleNavigateHome = () => {
    libraryStore.setCurrentView('home');
    libraryStore.setMobileActiveTab('home');
  };

  const handleNavigateBack = () => {
    libraryStore.setCurrentView(currentView === 'home' ? 'playlist' : 'home');
  };

  const handleSelectCollection = async (itemOrTitle: QuickAccessItem | string, playlistId?: string) => {
    useSearchStore.getState().clearResults();
    libraryStore.setSelectedFilter('All');

    const isObj = typeof itemOrTitle === 'object' && itemOrTitle !== null;
    const item = isObj ? (itemOrTitle as QuickAccessItem) : null;
    const title = isObj ? item!.title : (itemOrTitle as string);
    const pId = playlistId || (item ? item.playlistId : undefined);

    if (pId === 'pl-history' || (item && item.id === 'qa-history') || title.toLowerCase() === 'history') {
      await libraryStore.selectPlaylist('pl-history');
      return;
    }

    if (pId === 'pl-liked' || (item && item.id === 'qa-liked') || title.toLowerCase() === 'liked songs') {
      await libraryStore.selectPlaylist('pl-liked');
      return;
    }

    if (pId && (pId.startsWith('pl-') || playlists.some((p) => p.id === pId))) {
      await libraryStore.selectPlaylist(pId);
      return;
    }

    if (item && item.genreQuery) {
      const safeIcon: IconType = item.icon === 'disc' ? 'disc' : 'music';
      libraryStore.setCustomPlaylistView(item.title, [], {
        creator: 'Otofy',
        description: 'Electronic music selection',
        iconName: safeIcon,
        gradientFrom: item.gradientFrom || '#142347',
        gradientTo: item.gradientTo || '#020617',
      });
      libraryStore.setIsLoadingTracks(true);
      try {
        const tracks = await apiGetGenreTracks(item.genreQuery);
        libraryStore.setCustomPlaylistView(item.title, tracks, {
          creator: 'Otofy',
          description: tracks.length > 0 ? `${tracks.length} tracks` : 'Curated electronic selection',
          iconName: safeIcon,
          gradientFrom: item.gradientFrom || '#142347',
          gradientTo: item.gradientTo || '#020617',
        });
      } catch (err) {
        console.warn('[App] Quick access genreQuery error:', err);
      } finally {
        libraryStore.setIsLoadingTracks(false);
      }
      return;
    }

    const mixes = await getStoredDailyMixes();
    let matchMix = undefined;

    if (item && item.mixNumber !== undefined) {
      matchMix = mixes.find((m) => m.mixNumber === item.mixNumber);
    }

    if (!matchMix) {
      const tLower = title.toLowerCase();
      if (tLower.includes('gems') || tLower.includes('electronic')) {
        libraryStore.setCustomPlaylistView('Electronic Gems', [], {
          creator: 'Otofy',
          description: 'Electronic music selection',
          iconName: 'disc',
          gradientFrom: '#142347',
          gradientTo: '#020617',
        });
        libraryStore.setIsLoadingTracks(true);
        try {
          const tracks = await apiGetGenreTracks('Electronic Gems');
          libraryStore.setCustomPlaylistView('Electronic Gems', tracks, {
            creator: 'Otofy',
            description: tracks.length > 0 ? `${tracks.length} tracks` : 'Curated electronic selection',
            iconName: 'disc',
            gradientFrom: '#142347',
            gradientTo: '#020617',
          });
        } catch (err) {
          console.warn('[App] Gems fallback error:', err);
        } finally {
          libraryStore.setIsLoadingTracks(false);
        }
        return;
      }

      matchMix =
        mixes.find((m) => {
          const mTitle = m.title.toLowerCase();
          const mGenre = m.genre.toLowerCase();
          return (
            mTitle.includes(tLower) ||
            tLower.includes(mTitle) ||
            mGenre.includes(tLower) ||
            tLower.includes(mGenre)
          );
        }) ||
        (tLower.includes('phonk') || tLower.includes('mix 1') ? mixes.find((m) => m.mixNumber === 1) : undefined) ||
        (tLower.includes('lo-fi') || tLower.includes('chill') || tLower.includes('mix 2') ? mixes.find((m) => m.mixNumber === 2) : undefined) ||
        (tLower.includes('synth') || tLower.includes('80s') || tLower.includes('mix 3') ? mixes.find((m) => m.mixNumber === 3) : undefined) ||
        (tLower.includes('hip-hop') || tLower.includes('rap') || tLower.includes('cloud') || tLower.includes('mix 4') ? mixes.find((m) => m.mixNumber === 4) : undefined) ||
        (tLower.includes('ambient') || tLower.includes('mix 5') ? mixes.find((m) => m.mixNumber === 5) : undefined) ||
        (tLower.includes('discover') || tLower.includes('mix 0') ? mixes.find((m) => m.mixNumber === 0) : undefined) ||
        mixes[0];
    }

    if (matchMix) {
      libraryStore.setCustomPlaylistView(matchMix.title, [], {
        creator: 'Otofy',
        description: matchMix.genre,
        iconName: 'sparkles',
      });
      libraryStore.setIsLoadingTracks(true);
      try {
        const mixTracks = await getDailyMixTracks(matchMix);
        const meta = computeMixMeta(mixTracks, matchMix.mixNumber, matchMix.genre);
        libraryStore.setCustomPlaylistView(meta.title, mixTracks, {
          creator: 'Otofy',
          description: meta.subtitle,
          iconName: 'sparkles',
        });
      } finally {
        libraryStore.setIsLoadingTracks(false);
      }
    } else {
      await libraryStore.selectPlaylist('pl-liked');
    }
  };

  // Spacebar Play/Pause shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable ||
            target.getAttribute('role') === 'textbox')
        ) {
          return;
        }
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        if (listenTogetherService.isGuestMode()) return;
        togglePlay();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Global mouse button navigation: Mouse 4 (Back) & Mouse 5 (Forward)
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      // e.button === 3 -> Mouse 4 (Back)
      if (e.button === 3) {
        e.preventDefault();
        e.stopPropagation();
        libraryStore.navigateBack();
      }
      // e.button === 4 -> Mouse 5 (Forward)
      else if (e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
        libraryStore.navigateForward();
      }
    };

    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [libraryStore.navigateBack, libraryStore.navigateForward]);

  const handleOpenStation = async (station: StationItem) => {
    libraryStore.setSelectedFilter('All');
    // Instant optimistic navigation
    libraryStore.setCustomPlaylistView(`${station.title} Radio`, [], {
      creator: 'Otofy',
      description: station.artistsSummary,
      iconName: 'radio',
      gradientFrom: '#1E293B',
      gradientTo: '#142347',
    });
    libraryStore.setIsLoadingTracks(true);
    try {
      const stationTracks = await getStationTracks(station);
      libraryStore.setCustomPlaylistView(`${station.title} Radio`, stationTracks, {
        creator: 'Otofy',
        description: station.artistsSummary,
        iconName: 'radio',
        gradientFrom: '#1E293B',
        gradientTo: '#142347',
      });
    } catch (e) {
      console.warn('[App] Open station error:', e);
    } finally {
      libraryStore.setIsLoadingTracks(false);
    }
  };

  const handlePlayStation = async (station: StationItem) => {
    libraryStore.setSelectedFilter('All');
    try {
      const stationTracks = await getStationTracks(station);
      if (stationTracks.length > 0) {
        libraryStore.setCustomPlaylistView(`${station.title} Radio`, stationTracks, {
          creator: 'Otofy',
          description: station.artistsSummary,
          iconName: 'radio',
          gradientFrom: '#1E293B',
          gradientTo: '#142347',
        });
        updateActiveQueuePlaylistId(useLibraryStore.getState().selectedPlaylistId);
        await playTrack(stationTracks[0], stationTracks);
      }
    } catch (e) {
      console.warn('[App] Play station error:', e);
    }
  };

  const handleOpenMix = async (mix: MadeForYouItem) => {
    libraryStore.setSelectedFilter('All');
    // Instant optimistic navigation
    libraryStore.setCustomPlaylistView(mix.title, [], {
      creator: 'Otofy',
      description: mix.subtitle,
      iconName: 'sparkles',
      gradientFrom: '#1E1B4B',
      gradientTo: '#09090B',
    });
    libraryStore.setIsLoadingTracks(true);
    try {
      const mixes = await getStoredDailyMixes();
      const targetNumber = mix.cardVariant === 'discover' ? 0 : parseInt(mix.mixNumber || '1', 10);
      const match = mixes.find((m) => m.mixNumber === targetNumber) || mixes[0];
      if (match) {
        const mixTracks = await getDailyMixTracks(match);
        const meta = computeMixMeta(mixTracks, match.mixNumber, match.genre);
        libraryStore.setCustomPlaylistView(meta.title, mixTracks, {
          creator: 'Otofy',
          description: meta.subtitle,
          iconName: 'sparkles',
          gradientFrom: '#1E1B4B',
          gradientTo: '#09090B',
        });
      }
    } catch (e) {
      console.warn('[App] Open mix error:', e);
    } finally {
      libraryStore.setIsLoadingTracks(false);
    }
  };

  const handlePlayMix = async (mix: MadeForYouItem) => {
    libraryStore.setSelectedFilter('All');
    try {
      const mixes = await getStoredDailyMixes();
      const targetNumber = mix.cardVariant === 'discover' ? 0 : parseInt(mix.mixNumber || '1', 10);
      const match = mixes.find((m) => m.mixNumber === targetNumber) || mixes[0];
      if (match) {
        const mixTracks = await getDailyMixTracks(match);
        if (mixTracks.length > 0) {
          const meta = computeMixMeta(mixTracks, match.mixNumber, match.genre);
          libraryStore.setCustomPlaylistView(meta.title, mixTracks, {
            creator: 'Otofy',
            description: meta.subtitle,
            iconName: 'sparkles',
            gradientFrom: '#1E1B4B',
            gradientTo: '#09090B',
          });
          updateActiveQueuePlaylistId(useLibraryStore.getState().selectedPlaylistId);
          await playTrack(mixTracks[0], mixTracks);
        }
      }
    } catch (e) {
      console.warn('[App] Play mix error:', e);
    }
  };

  const handlePlayCollection = async (itemOrTitle: QuickAccessItem | string, playlistId?: string) => {
    await handleSelectCollection(itemOrTitle, playlistId);
    const freshTracks = useLibraryStore.getState().currentPlaylistTracks;
    const freshId = useLibraryStore.getState().selectedPlaylistId;
    if (freshTracks.length > 0) {
      updateActiveQueuePlaylistId(freshId);
      await playTrack(freshTracks[0], freshTracks);
    }
  };

  const openArtistViewImpl = async (artistName: string, source?: 'YT' | 'SC', browseId?: string) => {
    if (!artistName || artistName.trim().length === 0) return;
    const cleanName = artistName.trim();
    const artistViewId = `artist-${cleanName.toLowerCase().replace(/\s+/g, '-')}`;

    // Instant optimistic navigation (setCustomPlaylistView applies Artist popularity sort without overwriting saved playlist sort)
    const initialExternalUrl = browseId
      ? (source === 'SC'
          ? (browseId.startsWith('http') ? browseId : `https://soundcloud.com/${browseId}`)
          : (browseId.startsWith('UC') ? `https://music.youtube.com/channel/${browseId}` : undefined))
      : undefined;

    setHasMoreTracks(false);
      libraryStore.setCustomPlaylistView(cleanName, [], {
      id: artistViewId,
      type: 'Artist',
      creator: cleanName,
      description: `${cleanName} Discography`,
      iconName: 'user',
      source,
      externalUrl: initialExternalUrl,
    });
    libraryStore.setIsLoadingTracks(true);

    try {
      let artistTracks: Track[] = [];
      let artistSubtitle = `${cleanName} Discography`;
      let detailsResult: ArtistDetails | null = null;

      // 1. Fetch Official Artist Channel details (Top Songs + Albums) via Innertube / SoundCloud
      if (window.electronAPI?.getArtistDetails) {
        try {
          const details = await window.electronAPI.getArtistDetails(cleanName, source, browseId);
          if (details) {
            if (!details.avatarUrl && details.topTracks && details.topTracks.length > 0) {
              details.avatarUrl = details.topTracks[0].artworkUrl;
            }
            detailsResult = details;
            const resolvedArtistSource: 'YT' | 'SC' = details.source || source || 'YT';
            const hasReleases = Boolean((details.albums && details.albums.length > 0) || (details.singles && details.singles.length > 0));
            const realTracksCount = Math.max(details.totalTracksCount || 0, details.topTracks ? details.topTracks.length : 0);
            const moreTracksAvailable =
              resolvedArtistSource !== 'SC' &&
              Boolean(
                details.hasMore ||
                (details.totalTracksCount && details.totalTracksCount > (details.topTracks?.length || 0)) ||
                hasReleases
              );
            setHasMoreTracks(moreTracksAvailable);
            libraryStore.setCurrentArtistDetails(details);

            if (details.topTracks && details.topTracks.length > 0) {
              const releaseCount = (details.albums?.length || 0) + (details.singles?.length || 0);
              const tracksWord = resolvedArtistSource === 'SC' ? 'Tracks' : 'Official Songs';
              artistSubtitle = `${realTracksCount} ${tracksWord}${details.subscribers ? ` • ${details.subscribers}` : ''}${releaseCount > 0 ? ` • ${releaseCount} Releases` : ''}`;

              const mappedTracks: Track[] = details.topTracks.map((r, idx) => ({
                id: `artist-${(r.source || source || 'YT').toLowerCase()}-${cleanName.replace(/\s+/g, '-').toLowerCase()}-${idx}-${r.id || r.sourceId}`,
                number: idx + 1,
                title: r.title,
                artist: r.artist || details.artist || cleanName,
                artists: r.artists,
                album: r.album || `${details.artist || cleanName} - Top Tracks`,
                duration: r.duration,
                durationSec: r.durationSec,
                dateAdded: r.releaseDate && !isNaN(Date.parse(r.releaseDate)) ? new Date(r.releaseDate).toISOString() : (r.releaseDate || ''),
                releaseDate: r.releaseDate,
                releaseYear: r.releaseYear || (r.releaseDate ? String(r.releaseDate).match(/\b(19|20)\d{2}\b/)?.[0] : undefined) || ((r as any).year ? String((r as any).year).match(/\b(19|20)\d{2}\b/)?.[0] : undefined),
                artistBrowseId: r.artistBrowseId || details.channelId || details.browseId || browseId,
                artistBrowseIds: r.artistBrowseIds,
                artistUrl: r.artistUrl || details.externalUrl,
                albumBrowseId: r.albumBrowseId,
                externalUrl: r.externalUrl,
                views: (r as any).views,
                playbackCount: (r as any).playbackCount || (r as any).playback_count,
                source: (r.source || 'YT') as SourceType,
                sourceLabel: r.sourceLabel || (r.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
                sourceId: r.sourceId,
                artworkUrl: r.artworkUrl || (r.sourceId && /^[a-zA-Z0-9_-]{11}$/.test(r.sourceId) ? `https://i.ytimg.com/vi/${r.sourceId}/hqdefault.jpg` : undefined) || details.avatarUrl,
                iconName: 'user' as const,
                gradientFrom: '#4338CA',
                gradientTo: '#7C3AED',
                isLiked: false,
              }));

              artistTracks.push(...mappedTracks);
              await repo.putTracks(mappedTracks);
            }
          }
        } catch (err) {
          console.warn('[App] getArtistDetails error:', err);
        }
      } else {
        // Web API fallback for development outside Electron
        try {
          const res = await fetch(`/api/music/artist-details?artistName=${encodeURIComponent(cleanName)}&source=${source || 'YT'}${browseId ? `&browseId=${encodeURIComponent(browseId)}` : ''}`);
          if (res.ok) {
            const details = await res.json();
            if (details) {
              if (!details.avatarUrl && details.topTracks && details.topTracks.length > 0) {
                details.avatarUrl = details.topTracks[0].artworkUrl;
              }
              detailsResult = details;
              const hasReleases = Boolean((details.albums && details.albums.length > 0) || (details.singles && details.singles.length > 0));
              const realTracksCount = Math.max(details.totalTracksCount || 0, details.topTracks ? details.topTracks.length : 0);
              const moreTracksAvailable = Boolean(
                details.hasMore ||
                (details.totalTracksCount && details.totalTracksCount > (details.topTracks?.length || 0)) ||
                hasReleases
              );
              setHasMoreTracks(moreTracksAvailable);
              libraryStore.setCurrentArtistDetails(details);
              if (details.topTracks && details.topTracks.length > 0) {
                const releaseCount = (details.albums?.length || 0) + (details.singles?.length || 0);
                artistSubtitle = `${realTracksCount} Official Songs${details.subscribers ? ` • ${details.subscribers}` : ''}${releaseCount > 0 ? ` • ${releaseCount} Releases` : ''}`;

                const mappedTracks: Track[] = details.topTracks.map((r: any, idx: number) => ({
                  id: `artist-${(r.source || source || 'YT').toLowerCase()}-${cleanName.replace(/[\s/\\]+/g, '-').toLowerCase()}-${idx}-${r.id || r.sourceId}`,
                  number: idx + 1,
                  title: r.title,
                  artist: r.artist || details.artist || cleanName,
                  artists: r.artists,
                  album: r.album || `${details.artist || cleanName} - Top Tracks`,
                  duration: r.duration,
                  durationSec: r.durationSec,
                  dateAdded: r.releaseDate && !isNaN(Date.parse(r.releaseDate)) ? new Date(r.releaseDate).toISOString() : (r.releaseDate || ''),
                  releaseDate: r.releaseDate,
                  releaseYear: r.releaseYear || (r.releaseDate ? String(r.releaseDate).match(/\b(19|20)\d{2}\b/)?.[0] : undefined) || ((r as any).year ? String((r as any).year).match(/\b(19|20)\d{2}\b/)?.[0] : undefined),
                  artistBrowseId: r.artistBrowseId || details.channelId || details.browseId || browseId,
                  artistBrowseIds: r.artistBrowseIds,
                  artistUrl: r.artistUrl || details.externalUrl,
                  albumBrowseId: r.albumBrowseId,
                  externalUrl: r.externalUrl,
                  views: (r as any).views,
                  playbackCount: (r as any).playbackCount || (r as any).playback_count,
                  source: (r.source || 'YT') as SourceType,
                  sourceLabel: r.sourceLabel || (r.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
                  sourceId: r.sourceId,
                  artworkUrl: r.artworkUrl || (r.sourceId && /^[a-zA-Z0-9_-]{11}$/.test(r.sourceId) ? `https://i.ytimg.com/vi/${r.sourceId}/hqdefault.jpg` : undefined) || details.avatarUrl,
                  iconName: 'user' as const,
                  gradientFrom: '#4338CA',
                  gradientTo: '#7C3AED',
                  isLiked: false,
                }));

                artistTracks.push(...mappedTracks);
                await repo.putTracks(mappedTracks);
              }
            }
          }
        } catch (webErr) {
          console.warn('[App] Web API getArtistDetails error:', webErr);
        }
      }

      // 2. Search locally in DB if needed
      if (artistTracks.length === 0) {
        try {
          const allDbTracks = await repo.getAllTracks();
          const localMatches = allDbTracks.filter((t) =>
            t.artist.toLowerCase().includes(cleanName.toLowerCase())
          );
          artistTracks.push(...localMatches);
        } catch (err) {
          console.warn('[App] Local artist search error:', err);
        }
      }

      // 3. Search online via searchMusic if needed
      if (artistTracks.length === 0) {
        try {
          let searchResults: any[] = [];
          if (window.electronAPI?.searchMusic) {
            const searchResp = await window.electronAPI.searchMusic(`${cleanName} top songs`);
            searchResults = Array.isArray(searchResp) ? searchResp : searchResp?.results || [];
          } else {
            const res = await fetch(`/api/music/search?q=${encodeURIComponent(`${cleanName} top songs`)}`);
            if (res.ok) searchResults = await res.json();
          }

          if (searchResults.length > 0) {
            const cleanTarget = cleanName.toLowerCase().trim();
            const filteredResults = searchResults.filter((r) => {
              const rArt = (r.artist || '').toLowerCase().trim();
              if (!rArt) return false;
              return rArt.includes(cleanTarget) || cleanTarget.includes(rArt);
            });

            const mappedOnline: Track[] = filteredResults.slice(0, 25).map((r, idx) => ({
              id: `artist-${cleanName.replace(/[\s/\\]+/g, '-').toLowerCase()}-${idx}-${r.id || r.sourceId}`,
              number: artistTracks.length + idx + 1,
              title: r.title,
              artist: r.artist || cleanName,
              artists: r.artists,
              album: r.album || `${cleanName} - Top Tracks`,
              duration: r.duration,
              durationSec: r.durationSec,
              dateAdded: r.releaseDate && !isNaN(Date.parse(r.releaseDate)) ? new Date(r.releaseDate).toISOString() : (r.releaseDate || ''),
              releaseDate: r.releaseDate,
              releaseYear: r.releaseYear,
              artistBrowseId: r.artistBrowseId || browseId,
              artistBrowseIds: r.artistBrowseIds,
              artistUrl: r.artistUrl,
              albumBrowseId: r.albumBrowseId,
              externalUrl: r.externalUrl,
              source: r.source,
              sourceLabel: r.sourceLabel,
              sourceId: r.sourceId,
              artworkUrl: r.artworkUrl,
              iconName: 'user' as const,
              gradientFrom: '#4338CA',
              gradientTo: '#7C3AED',
              isLiked: false,
            }));

            const existingTitles = new Set(artistTracks.map((t) => t.title.toLowerCase()));
            for (const ot of mappedOnline) {
              if (!existingTitles.has(ot.title.toLowerCase())) {
                artistTracks.push(ot);
                existingTitles.add(ot.title.toLowerCase());
                await repo.putTrack(ot);
              }
            }
          }
        } catch (err) {
          console.warn('[App] Online artist search error:', err);
        }
      }

      artistTracks = artistTracks.map((t, idx) => ({ ...t, number: idx + 1 }));
      const resolvedArtistTitle = detailsResult?.artist || cleanName;

      const resolvedArtistSource: 'YT' | 'SC' =
        detailsResult?.source ||
        source ||
        (detailsResult?.externalUrl?.includes('soundcloud.com') ? 'SC' : 'YT');

      libraryStore.setCustomPlaylistView(resolvedArtistTitle, artistTracks, {
        id: artistViewId,
        type: 'Artist',
        creator: artistSubtitle,
        songCount: detailsResult?.totalTracksCount || artistTracks.length,
        iconName: 'user',
        gradientFrom: '#4338CA',
        gradientTo: '#6D28D9',
        source: resolvedArtistSource,
        artworkUrl: detailsResult?.avatarUrl || artistTracks[0]?.artworkUrl,
        externalUrl:
          detailsResult?.externalUrl ||
          (detailsResult?.browseId || browseId
            ? ((detailsResult?.browseId || browseId)!.startsWith('UC')
                ? `https://music.youtube.com/channel/${detailsResult?.browseId || browseId}`
                : resolvedArtistSource === 'SC'
                ? ((detailsResult?.browseId || browseId)!.startsWith('http')
                    ? (detailsResult?.browseId || browseId)
                    : artistTracks.find((tr) => tr.artistUrl?.includes('soundcloud.com'))?.artistUrl ||
                      (!/^\d+$/.test(detailsResult?.browseId || browseId || '')
                        ? `https://soundcloud.com/${detailsResult?.browseId || browseId}`
                        : undefined))
                : undefined)
            : undefined),
      });


    } catch (e) {
      console.warn('[App] handleOpenArtistView error:', e);
    } finally {
      libraryStore.setIsLoadingTracks(false);
    }
  };
  const openArtistViewRef = useRef(openArtistViewImpl);
  openArtistViewRef.current = openArtistViewImpl;
  const handleOpenArtistView = useCallback((artistName: string, source?: 'YT' | 'SC', browseId?: string) => {
    return openArtistViewRef.current(artistName, source, browseId);
  }, []);

  const openAlbumViewImpl = async (
    browseId?: string,
    albumTitle?: string,
    artistName?: string,
    source?: 'YT' | 'SC'
  ) => {
    const cleanBrowseId = browseId ? browseId.replace(/^album[-_]/i, '').trim() : undefined;
    const cleanTitle = albumTitle?.trim().toLowerCase();
    const cleanArtist = artistName?.trim().toLowerCase();

    // Check if album is already saved in library
    const savedAlbum = useLibraryStore.getState().savedAlbums.find((a) => {
      const savedCleanId = a.id.replace(/^album[-_]/i, '').trim();
      if (cleanBrowseId && (savedCleanId === cleanBrowseId || a.id === browseId || (a.playlistId && a.playlistId === cleanBrowseId))) {
        return true;
      }
      if (cleanTitle && a.title.toLowerCase().trim() === cleanTitle) {
        if (!cleanArtist || !a.artist) return true;
        return a.artist.toLowerCase().trim() === cleanArtist;
      }
      return false;
    });

    // Prefer browseId / playlistId, or search query. DO NOT lowercase Base64 IDs!
    const effectiveBrowseId = cleanBrowseId || (savedAlbum?.id && !savedAlbum.id.toLowerCase().startsWith('album-') ? savedAlbum.id : savedAlbum?.playlistId);
    const targetId = effectiveBrowseId || (albumTitle && artistName ? `${artistName} ${albumTitle}` : albumTitle);
    if (!targetId) return;

    // NEVER lowercase YouTube browse tokens (MPREb_ / OLAK)
    const albumViewId = effectiveBrowseId ? `album-${effectiveBrowseId}` : `album-${targetId.replace(/\s+/g, '-')}`;

    // Instant optimistic navigation: If we have savedAlbum with cached tracks snapshot, render IMMEDIATELY!
    const hasCachedTracks = Boolean(savedAlbum?.tracks && savedAlbum.tracks.length > 0);
    const initialTitle = (savedAlbum?.title && !savedAlbum.title.toLowerCase().startsWith('mpreb_') && !savedAlbum.title.toLowerCase().startsWith('album-'))
      ? savedAlbum.title
      : (albumTitle || 'Album');
    const initialArtist = savedAlbum?.artist || artistName || 'Artist';
    const initialCover = savedAlbum?.artworkUrl || (hasCachedTracks ? savedAlbum!.tracks![0]?.artworkUrl : undefined);
    const initialExternalUrl = cleanBrowseId
      ? (source === 'SC'
          ? (cleanBrowseId.startsWith('http') ? cleanBrowseId : `https://soundcloud.com/${cleanBrowseId}`)
          : ((cleanBrowseId.startsWith('MPREb_') || cleanBrowseId.startsWith('OLAK') || cleanBrowseId.startsWith('FEmusic_'))
              ? `https://music.youtube.com/browse/${cleanBrowseId}`
              : undefined))
      : undefined;

    if (hasCachedTracks && savedAlbum?.tracks) {
      libraryStore.setCustomPlaylistView(initialTitle, savedAlbum.tracks, {
        id: albumViewId,
        type: 'Album',
        creator: `${initialArtist}${savedAlbum.year ? ` • ${savedAlbum.year}` : ''}`,
        iconName: 'disc',
        artworkUrl: initialCover,
        playlistId: savedAlbum.playlistId,
        externalUrl: savedAlbum.externalUrl || initialExternalUrl,
      });
      libraryStore.setIsLoadingTracks(false);
    } else {
      libraryStore.setCustomPlaylistView(initialTitle, [], {
        id: albumViewId,
        type: 'Album',
        creator: initialArtist,
        iconName: 'disc',
        artworkUrl: initialCover,
        description: 'Loading album tracks...',
        playlistId: savedAlbum?.playlistId,
        externalUrl: savedAlbum?.externalUrl || initialExternalUrl,
      });
      libraryStore.setIsLoadingTracks(true);
    }

    try {
      let albumData: any = null;
      if (window.electronAPI?.getAlbum) {
        albumData = await window.electronAPI.getAlbum(targetId, source);
      } else {
        // Web API fallback for development outside Electron
        try {
          const res = await fetch(`/api/music/album?browseId=${encodeURIComponent(targetId)}&source=${source || 'YT'}`);
          if (res.ok) {
            albumData = await res.json();
          }
        } catch (webErr) {
          console.warn('[App] Web API getAlbum error:', webErr);
        }
      }

      if (albumData && albumData.tracks && albumData.tracks.length > 0) {
        // Sanitize title: NEVER allow raw ID or invalid token to replace album title
        let resolvedTitle = albumData.title?.trim();
        if (
          !resolvedTitle ||
          resolvedTitle.toLowerCase() === targetId.toLowerCase() ||
          resolvedTitle.toLowerCase().startsWith('mpreb_') ||
          resolvedTitle.toLowerCase().startsWith('album-') ||
          resolvedTitle.toLowerCase().startsWith('olak')
        ) {
          resolvedTitle = initialTitle !== 'Album' ? initialTitle : (albumTitle || 'Album');
        }

        const resolvedArtist = albumData.artist || initialArtist;
        const albumArt = albumData.artworkUrl || albumData.tracks[0]?.artworkUrl || initialCover;
        const albumTracks: Track[] = albumData.tracks.map((r: any, idx: number) => {
          const rawYr = r.releaseYear || (r as any).year || albumData.year || r.releaseDate || albumData.releaseDate;
          const relYear = rawYr ? String(rawYr).match(/\b(19|20)\d{2}\b/)?.[0] : undefined;
          return {
            id: `album-${(r.source || source || 'YT').toLowerCase()}-${idx}-${r.id || r.sourceId}`,
            number: idx + 1,
            title: r.title,
            artist: r.artist || resolvedArtist,
            artists: r.artists,
            album: resolvedTitle,
            duration: r.duration,
            durationSec: r.durationSec,
            dateAdded: (r.releaseDate && !isNaN(Date.parse(r.releaseDate)))
              ? new Date(r.releaseDate).toISOString()
              : (albumData.year && !isNaN(Date.parse(albumData.year)))
              ? new Date(albumData.year).toISOString()
              : (r.releaseDate || albumData.year || ''),
            releaseDate: r.releaseDate || albumData.releaseDate || (relYear ? String(relYear) : undefined),
            releaseYear: relYear,
            artistBrowseId: r.artistBrowseId,
            artistBrowseIds: r.artistBrowseIds,
            artistUrl: r.artistUrl,
            albumBrowseId: cleanBrowseId || r.albumBrowseId,
            albumUrl: albumData.externalUrl,
            externalUrl: r.externalUrl,
            views: r.views,
            playbackCount: r.playbackCount || r.playback_count,
            source: (r.source || source || 'YT') as SourceType,
            sourceLabel: r.sourceLabel || (r.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
            sourceId: r.sourceId,
            artworkUrl: r.artworkUrl || albumArt,
            iconName: 'disc',
            gradientFrom: '#3B82F6',
            gradientTo: '#1E1B4B',
            isLiked: false,
          };
        });

        await repo.putTracks(albumTracks);

        libraryStore.setCustomPlaylistView(resolvedTitle, albumTracks, {
          id: albumViewId,
          type: 'Album',
          releaseType: albumData.releaseType,
          source: albumData.source || source,
          creator: `${resolvedArtist}${albumData.year ? ` • ${albumData.year}` : ''}`,
          iconName: 'disc',
          artworkUrl: albumArt || albumTracks[0]?.artworkUrl,
          playlistId: albumData.playlistId || savedAlbum?.playlistId,
          externalUrl:
            albumData.externalUrl ||
            (cleanBrowseId
              ? (source === 'SC'
                  ? (cleanBrowseId.startsWith('http') ? cleanBrowseId : `https://soundcloud.com/${cleanBrowseId}`)
                  : ((cleanBrowseId.startsWith('MPREb_') || cleanBrowseId.startsWith('OLAK') || cleanBrowseId.startsWith('FEmusic_'))
                      ? `https://music.youtube.com/browse/${cleanBrowseId}`
                      : undefined))
              : undefined),
        });

        // If album was already saved or is in savedAlbums, update its cached snapshot!
        const currentSavedAlbums = useLibraryStore.getState().savedAlbums;
        const existingSaved = currentSavedAlbums.find((a) => {
          const savedCleanId = a.id.replace(/^album[-_]/i, '').trim();
          if (cleanBrowseId && (savedCleanId === cleanBrowseId || a.id === browseId || (a.playlistId && a.playlistId === cleanBrowseId))) {
            return true;
          }
          if (resolvedTitle && a.title.toLowerCase().trim() === resolvedTitle.toLowerCase().trim()) {
            return true;
          }
          return false;
        });

        if (existingSaved) {
          const updatedAlbums = currentSavedAlbums.map((a) => {
            if (a.id === existingSaved.id) {
              return {
                ...a,
                id: effectiveBrowseId || a.id,
                playlistId: albumData.playlistId || a.playlistId,
                title: resolvedTitle,
                artist: resolvedArtist,
                artworkUrl: albumArt || a.artworkUrl || '',
                year: albumData.year || a.year,
                totalTracks: albumTracks.length,
                tracks: albumTracks,
              };
            }
            return a;
          });
          await repo.setSavedAlbums(updatedAlbums);
          useLibraryStore.setState({ savedAlbums: updatedAlbums });
        }
      }
    } catch (err) {
      console.error('[App] handleOpenAlbumView error:', err);
    } finally {
      libraryStore.setIsLoadingTracks(false);
    }
  };
  const openAlbumViewRef = useRef(openAlbumViewImpl);
  openAlbumViewRef.current = openAlbumViewImpl;
  const handleOpenAlbumView = useCallback((
    browseId?: string,
    albumTitle?: string,
    artistName?: string,
    source?: 'YT' | 'SC'
  ) => {
    return openAlbumViewRef.current(browseId, albumTitle, artistName, source);
  }, []);

  return (
    <div className="relative flex flex-col h-screen w-screen overflow-hidden bg-[#E2E8F0] dark:bg-[#000000] text-[#142347] dark:text-white font-sans antialiased select-none">
      {/* Background Ambient Lighting (Audio-reactive, 0% CPU load) */}
      <div ref={mainAmbientRef} className="pointer-events-none absolute inset-0 overflow-hidden z-0">
        <div
          className="absolute -top-32 -left-24 w-[520px] h-[520px] rounded-full pointer-events-none opacity-80 dark:opacity-20"
          style={{
            background: 'radial-gradient(circle, rgba(99, 102, 241, 0.28) 0%, rgba(56, 189, 248, 0.10) 50%, transparent 70%)',
          }}
        />
        <div
          className="absolute top-1/4 left-1/3 w-[520px] h-[500px] rounded-full pointer-events-none opacity-70 dark:opacity-15"
          style={{
            background: 'radial-gradient(circle, rgba(56, 189, 248, 0.22) 0%, rgba(129, 140, 248, 0.08) 50%, transparent 70%)',
          }}
        />
        <div
          className="absolute -bottom-28 -right-20 w-[560px] h-[560px] rounded-full pointer-events-none opacity-80 dark:opacity-20"
          style={{
            background: 'radial-gradient(circle, rgba(232, 121, 249, 0.25) 0%, rgba(192, 132, 252, 0.08) 50%, transparent 70%)',
          }}
        />
      </div>

      {/* Top Navbar */}
      <TopNavbar
        viewportMode={viewportMode}
        onToggleViewport={libraryStore.setViewportMode}
        searchQuery={globalSearch}
        onSearchChange={libraryStore.setGlobalSearch}
        currentView={currentView}
        onNavigateHome={handleNavigateHome}
        onNavigateCatalog={libraryStore.openCatalog}
        onNavigateStats={libraryStore.openStats}
        onNavigateBack={libraryStore.navigateBack}
        canGoBack={libraryStore.canGoBack}
        canGoForward={libraryStore.canGoForward}
        onNavigateForward={libraryStore.navigateForward}
      />

      {/* Search Dropdown Overlay */}
      <SearchResultsOverlay
        isOpen={globalSearch.trim().length > 1 && hasSearchOverlayContent}
        onClose={() => useSearchStore.getState().clearResults()}
        onOpenArtist={handleOpenArtistView}
      />

      {/* Main Area */}
      <div
        ref={workspaceRef}
        style={{ '--sidebar-width': `${clampedSidebarWidth}px` } as React.CSSProperties}
        className="relative z-10 flex-1 flex overflow-hidden p-3 gap-3"
      >
        {viewportMode === 'desktop' ? (
          <>
            {/* Left Library Dock */}
            <LeftLibraryDock
              playlists={playlists}
              selectedPlaylistId={selectedPlaylistId}
              onSelectPlaylist={(id) => libraryStore.selectPlaylist(id)}
              isCollapsed={isSidebarCollapsed}
              onToggleCollapse={libraryStore.toggleSidebar}
              onSetCollapsed={libraryStore.setSidebarCollapsed}
              onCreatePlaylist={libraryStore.toggleCreatePlaylistModal}
              onImportCode={libraryStore.toggleImportModal}
              onSelectArtist={handleOpenArtistView}
              onSelectAlbum={handleOpenAlbumView}
              maxWidth={maxSidebarWidth}
              onWidthCommit={setSidebarWidth}
              workspaceRef={workspaceRef}
            />

            {/* Center Canvas */}
            <main
              id="center-canvas"
              className="flex-1 min-w-[360px] sm:min-w-[460px] h-full flex flex-col liquid-glass-panel rounded-2xl overflow-hidden relative"
            >
              <div className="pointer-events-none absolute top-0 inset-x-0 h-24 bg-gradient-to-b from-white/[0.50] dark:from-black/40 via-white/[0.10] dark:via-black/10 to-transparent z-10" />

              {currentView === 'home' ? (
                <HomeScreen
                  onSelectCollection={handleSelectCollection}
                  onPlayCollection={handlePlayCollection}
                  onOpenStation={handleOpenStation}
                  onPlayStation={handlePlayStation}
                  onOpenMix={handleOpenMix}
                  onPlayMix={handlePlayMix}
                  onShowAll={libraryStore.openCatalog}
                />
              ) : currentView === 'catalog' ? (
                <MoodsAndGenresView
                  onBack={() => libraryStore.setCurrentView('home')}
                />
              ) : currentView === 'settings' ? (
                <SettingsScreen />
              ) : currentView === 'stats' ? (
                <StatsScreen />
              ) : (
                <div
                  ref={mainScrollRef}
                  className="flex-1 overflow-y-auto flex flex-col"
                >
                  <div className="relative z-30">
                    <LiquidHeroHeader
                      playlist={currentPlaylist}
                      tracks={currentPlaylistTracks}
                      isPlaying={isPlaying}
                      isPlaylistActive={isCurrentPlaylistActive}
                      onPlayToggle={handleTogglePlaylistPlay}
                      isShuffle={isShuffle}
                      onShuffleToggle={handleTogglePlaylistShuffle}
                      selectedFilter={selectedFilter}
                      onSelectFilter={libraryStore.setSelectedFilter}
                      isSearchVisible={isPlaylistSearchVisible}
                      onToggleSearch={libraryStore.togglePlaylistSearch}
                      playlistSearchQuery={playlistSearch}
                      onPlaylistSearchChange={libraryStore.setPlaylistSearch}
                      isSavedInLibrary={isCurrentPlaylistInLibrary}
                      onToggleSaveToLibrary={libraryStore.saveViewingPlaylistToLibrary}
                      onSelectArtist={handleOpenArtistView}
                    />
                  </div>

                  <div className="flex-1 pb-16 relative z-10">
                    <DenseTrackTable
                      scrollContainerRef={mainScrollRef}
                      tracks={sortedTracks}
                      activeTrackId={activeTrack?.id || ''}
                      isPlaying={isPlaying}
                      isLoading={libraryStore.isLoadingTracks}
                      hideTrackNumber={currentPlaylist.type === 'Artist'}
                      isArtistView={currentPlaylist.type === 'Artist'}
                      isAlbumView={currentPlaylist.type === 'Album'}
                      playlist={currentPlaylist}
                      hasMoreTracks={currentPlaylist.type === 'Artist' && hasMoreTracks}
                      isLoadingMoreTracks={isLoadingMoreTracks}
                      onLoadMoreTracks={handleLoadMoreArtistTracks}
                      onTrackSelect={handleSelectTrack}
                      onPlayToggle={togglePlay}
                      onToggleLike={libraryStore.toggleLike}
                      onSelectArtist={handleOpenArtistView}
                      onSelectAlbum={handleOpenAlbumView}
                    />

                    {currentPlaylist.type === 'Playlist' && (
                      <SuggestedTracksSection
                        playlist={currentPlaylist}
                        tracks={currentPlaylistTracks}
                      />
                    )}

                    {currentPlaylist.type === 'Artist' && libraryStore.currentArtistDetails && (
                      <ArtistDiscographySection
                        details={libraryStore.currentArtistDetails}
                        onSelectAlbum={handleOpenAlbumView}
                        onSelectArtist={handleOpenArtistView}
                      />
                    )}
                  </div>
                </div>
              )}
            </main>

            {/* Lyrics Panel: inline sidebar when >= 1100px */}
            {isLyricsModalOpen && !isCompactLayout && (
              <LyricsPanel onClose={libraryStore.toggleLyricsModal} />
            )}
          </>
        ) : (
          /* Mobile Viewport */
          <div className="w-full max-w-md mx-auto h-full flex flex-col liquid-glass-panel rounded-3xl overflow-hidden shadow-2xl relative">
            {currentView === 'catalog' ? (
              <MoodsAndGenresView
                onBack={() => libraryStore.setCurrentView('home')}
              />
            ) : currentView === 'settings' ? (
              <SettingsScreen />
            ) : currentView === 'stats' ? (
              <StatsScreen />
            ) : mobileActiveTab === 'home' ? (
              <HomeScreen
                onSelectCollection={handleSelectCollection}
                onPlayCollection={handlePlayCollection}
                onOpenStation={handleOpenStation}
                onPlayStation={handlePlayStation}
                onOpenMix={handleOpenMix}
                onPlayMix={handlePlayMix}
                onShowAll={libraryStore.openCatalog}
              />
            ) : (
              <div
                ref={mobileScrollRef}
                className="flex-1 overflow-y-auto"
              >
                <div className="relative z-30">
                  <LiquidHeroHeader
                    playlist={currentPlaylist}
                    tracks={currentPlaylistTracks}
                    isPlaying={isPlaying}
                    isPlaylistActive={isCurrentPlaylistActive}
                    onPlayToggle={handleTogglePlaylistPlay}
                    isShuffle={isShuffle}
                    onShuffleToggle={handleTogglePlaylistShuffle}
                    selectedFilter={selectedFilter}
                    onSelectFilter={libraryStore.setSelectedFilter}
                    isSearchVisible={isPlaylistSearchVisible}
                    onToggleSearch={libraryStore.togglePlaylistSearch}
                    playlistSearchQuery={playlistSearch}
                    onPlaylistSearchChange={libraryStore.setPlaylistSearch}
                    isSavedInLibrary={isCurrentPlaylistInLibrary}
                    onToggleSaveToLibrary={libraryStore.saveViewingPlaylistToLibrary}
                    onSelectArtist={handleOpenArtistView}
                  />
                </div>
                <div className="pb-6">
                  <DenseTrackTable
                    scrollContainerRef={mobileScrollRef}
                    tracks={sortedTracks}
                    activeTrackId={activeTrack?.id || ''}
                    isPlaying={isPlaying}
                    isLoading={libraryStore.isLoadingTracks}
                    hideTrackNumber={currentPlaylist.type === 'Artist'}
                    isArtistView={currentPlaylist.type === 'Artist'}
                    isAlbumView={currentPlaylist.type === 'Album'}
                    playlist={currentPlaylist}
                    hasMoreTracks={currentPlaylist.type === 'Artist' && hasMoreTracks}
                    isLoadingMoreTracks={isLoadingMoreTracks}
                    onLoadMoreTracks={handleLoadMoreArtistTracks}
                    onTrackSelect={handleSelectTrack}
                    onPlayToggle={togglePlay}
                    onToggleLike={libraryStore.toggleLike}
                    onSelectArtist={handleOpenArtistView}
                    onSelectAlbum={handleOpenAlbumView}
                  />

                  {currentPlaylist.type === 'Playlist' && (
                    <SuggestedTracksSection
                      playlist={currentPlaylist}
                      tracks={currentPlaylistTracks}
                    />
                  )}

                  {currentPlaylist.type === 'Artist' && libraryStore.currentArtistDetails && (
                    <ArtistDiscographySection
                      details={libraryStore.currentArtistDetails}
                      onSelectAlbum={handleOpenAlbumView}
                      onSelectArtist={handleOpenArtistView}
                    />
                  )}
                </div>
              </div>
            )}

            <MobileBottomNav
              currentTrack={activeTrack || ({} as Track)}
              isPlaying={isPlaying}
              onPlayToggle={togglePlay}
              onToggleLike={() => activeTrack && libraryStore.toggleLike(activeTrack.id, activeTrack)}
              activeTab={mobileActiveTab}
              onSelectTab={(tab) => {
                libraryStore.setMobileActiveTab(tab);
                if (tab === 'home') libraryStore.setCurrentView('home');
                else if (tab === 'library') libraryStore.setCurrentView('playlist');
              }}
            />
          </div>
        )}
      </div>

      {/* Bottom Floating Player Bar */}
      {viewportMode === 'desktop' && (
        <div className="relative z-20 px-3 pb-3">
          <DockPlayerBar onSelectArtist={handleOpenArtistView} />
        </div>
      )}

      {/* Modals (conditionally mounted for maximum performance) */}
      {isEqModalOpen && <EqualizerModal isOpen={isEqModalOpen} onClose={libraryStore.toggleEqModal} />}
      {isQueueOpen && <QueueModal isOpen={isQueueOpen} onClose={libraryStore.toggleQueue} />}
      {isShareModalOpen && (
        <SharePlaylistModal
          isOpen={isShareModalOpen}
          onClose={libraryStore.toggleShareModal}
          playlistTitle={currentPlaylist?.title || 'Playlist'}
          playlistCreator={currentPlaylist?.creator || 'You'}
          playlistArtworkUrl={currentPlaylist?.artworkUrl}
          tracks={filteredTracks}
        />
      )}
      {isImportModalOpen && <ImportPlaylistModal isOpen={isImportModalOpen} onClose={libraryStore.toggleImportModal} />}
      {isCreatePlaylistModalOpen && (
        <CreatePlaylistModal isOpen={isCreatePlaylistModalOpen} onClose={libraryStore.closeCreatePlaylistModal} />
      )}
      {editingPlaylist && (
        <EditPlaylistModal
          playlist={editingPlaylist}
          isOpen={Boolean(editingPlaylist)}
          onClose={closeEditPlaylist}
        />
      )}
      {isSyncModalOpen && <AccountSyncModal isOpen={isSyncModalOpen} onClose={libraryStore.toggleSyncModal} />}
      {viewportMode === 'mobile' && isLyricsModalOpen && (
        <LyricsModal isOpen={isLyricsModalOpen} onClose={libraryStore.toggleLyricsModal} />
      )}
      {isFullscreenLyrics && <FullscreenLyricsModal />}
      {libraryStore.isUpdateModalOpen && libraryStore.updateInfo && (
        <UpdateAvailableModal
          isOpen={libraryStore.isUpdateModalOpen}
          updateInfo={libraryStore.updateInfo}
          onClose={libraryStore.closeUpdateModal}
        />
      )}
      {(!onboardingCompleted || isOnboardingModalOpen) && (
        <OnboardingModal
          isOpen={!onboardingCompleted || isOnboardingModalOpen}
          onClose={() => setIsOnboardingModalOpen(false)}
        />
      )}
      {isGenrePickerModalOpen && (
        <FavoriteGenresModal
          isOpen={isGenrePickerModalOpen}
          onClose={() => setIsGenrePickerModalOpen(false)}
        />
      )}
      {isWaveGeneratingModalOpen && (
        <WaveGeneratingModal
          isOpen={isWaveGeneratingModalOpen}
          onClose={() => setIsWaveGeneratingModalOpen(false)}
        />
      )}
      <ListenTogetherJoinRequestModal />
      <ListenTogetherLeaveConfirmModal />
      {canRenderWhatsNew && (
        <React.Suspense fallback={null}>
          <LazyWhatsNewModal
            onDismiss={() => {
              try { localStorage.setItem(WHATS_NEW_KEY, '1'); } catch {}
              setShowWhatsNew(false);
            }}
            onOpenAccount={() => {
              try { localStorage.setItem(WHATS_NEW_KEY, '1'); } catch {}
              setShowWhatsNew(false);
              libraryStore.toggleSyncModal();
            }}
          />
        </React.Suspense>
      )}

      {/* Batch Download Floating Banner */}
      <BatchDownloadBanner />

      {/* Global Track Context Menu */}
      {trackMenu && (
        <TrackContextMenu
          track={trackMenu.track}
          selectedTracks={trackMenu.selectedTracks}
          x={trackMenu.x}
          y={trackMenu.y}
          playlists={playlists}
          currentPlaylistId={trackMenu.currentPlaylistId || selectedPlaylistId}
          onClose={closeTrackMenu}
          onPlay={(t) => {
            const queue =
              trackMenu.selectedTracks && trackMenu.selectedTracks.length > 1
                ? trackMenu.selectedTracks
                : filteredTracks.length > 0
                ? filteredTracks
                : [t];
            handleSelectTrack(t, queue);
          }}
          onAddToPlaylist={(plId, t) => libraryStore.addTrackToPlaylist(plId, t)}
          onRemoveFromPlaylist={(plId, trkId) => libraryStore.removeTrackFromPlaylist(plId, trkId)}
          onCreatePlaylistWithTrack={(t) => {
            const tracksToSave =
              trackMenu.selectedTracks && trackMenu.selectedTracks.length > 1
                ? trackMenu.selectedTracks
                : [t];
            const title =
              trackMenu.selectedTracks && trackMenu.selectedTracks.length > 1
                ? `${t.title} & more`
                : t.title;
            libraryStore.createPlaylistFromTracks(title, tracksToSave);
          }}
          onToggleLike={(id, t) => libraryStore.toggleLike(id, t)}
          onSelectArtist={(a, src, bId) => handleOpenArtistView(a, src, bId)}
        />
      )}

      {/* Global Playlist Context Menu */}
      {playlistMenu && (
        <PlaylistContextMenu
          playlist={playlistMenu.playlist}
          x={playlistMenu.x}
          y={playlistMenu.y}
          onClose={closePlaylistMenu}
          onPinToggle={(pl) => libraryStore.togglePinPlaylist(pl.id)}
          onShare={async (pl) => {
            try {
              const trks = await repo.getPlaylistTracks(pl.id);
              const link = await createShortPlaylistShareLink(pl.title, pl.creator, trks, pl.artworkUrl);
              await navigator.clipboard.writeText(link);
              useToastStore.getState().success('Share Link Copied', `Link for "${pl.title}" copied to clipboard.`);
            } catch {
              useToastStore.getState().error('Share Failed', 'Could not generate share link.');
            }
          }}
          onDelete={(pl) => {
            useContextMenuStore.getState().openConfirmDelete(pl, async () => {
              await libraryStore.deletePlaylist(pl.id);
              if (selectedPlaylistId === pl.id) {
                await libraryStore.selectPlaylist('pl-liked');
              }
              useToastStore.getState().info('Playlist Deleted', `"${pl.title}" has been deleted.`);
            });
          }}
        />
      )}

      {/* Custom Liquid Glass Delete Confirmation Modal */}
      {confirmDelete && (
        <ConfirmDeleteModal
          isOpen={Boolean(confirmDelete)}
          playlist={confirmDelete.playlist}
          onConfirm={async () => {
            if (confirmDelete.onConfirm) {
              await confirmDelete.onConfirm();
            }
            closeConfirmDelete();
          }}
          onCancel={closeConfirmDelete}
        />
      )}

      {/* Floating Notifications / Error Toasts */}
      <ToastContainer />
    </div>
  );
}
