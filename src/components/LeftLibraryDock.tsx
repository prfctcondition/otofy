import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { CoverImage } from './CoverImage';
import {
  Library,
  Plus,
  ArrowLeft,
  Search,
  ListFilter,
  Pin,
  Download,
  RefreshCw,
  Trash2,
  Check,
  User,
  Disc,
  Loader2,
  Maximize2,
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { Playlist, isSystemPlaylist, FollowedArtist, SavedAlbum } from '../types';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { useLibraryStore } from '../store/libraryStore';
import { useImportStore } from '../store/importStore';
import { useNetworkStore } from '../store/networkStore';
import { usePlayerStore } from '../store/playerStore';
import { useDownloadStore } from '../store/downloadStore';
import { useContextMenuStore } from '../store/contextMenuStore';
import { useToastStore } from '../store/toastStore';
import { fuzzyMatch } from '../utils/fuzzySearch';
import { isVisualSleep } from '../utils/windowVisibility';
import { SpotifyLogo, YouTubeMusicLogo, SoundCloudLogo } from './PlatformLogos';
import { useTranslation } from '../i18n';

interface LeftLibraryDockProps {
  playlists: Playlist[];
  selectedPlaylistId: string;
  onSelectPlaylist: (id: string) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onSetCollapsed?: (collapsed: boolean) => void;
  onCreatePlaylist: () => void;
  onImportCode: () => void;
  onSelectArtist?: (artist: string, source?: 'YT' | 'SC', browseId?: string) => void;
  onSelectAlbum?: (browseId?: string, albumTitle?: string, artistName?: string, source?: 'YT' | 'SC') => void;
  maxWidth?: number;
  onWidthCommit?: (width: number) => void;
  workspaceRef?: React.RefObject<HTMLDivElement | null>;
}

type LibraryItem =
  | {
      kind: 'playlist';
      id: string;
      title: string;
      subtitle: string;
      playlist: Playlist;
      isPinned?: boolean;
      dateAdded?: number | string;
      lastOpenedAt?: number | string;
      artworkUrl?: string;
      iconName?: string;
      gradientFrom?: string;
      gradientTo?: string;
    }
  | {
      kind: 'artist';
      id: string;
      title: string;
      subtitle: string;
      artist: FollowedArtist;
      isPinned?: boolean;
      dateAdded?: number | string;
      lastOpenedAt?: number | string;
      avatarUrl?: string;
    }
  | {
      kind: 'album';
      id: string;
      title: string;
      subtitle: string;
      album: SavedAlbum;
      isPinned?: boolean;
      dateAdded?: number | string;
      lastOpenedAt?: number | string;
      artworkUrl?: string;
    };

export const LeftLibraryDock: React.FC<LeftLibraryDockProps> = ({
  playlists,
  selectedPlaylistId,
  onSelectPlaylist,
  isCollapsed,
  onToggleCollapse,
  onSetCollapsed,
  onCreatePlaylist,
  onImportCode,
  onSelectArtist,
  onSelectAlbum,
  maxWidth = 420,
  onWidthCommit,
  workspaceRef,
}) => {
  const { t } = useTranslation();
  const [filterTag, setFilterTag] = useState<'all' | 'playlists' | 'artists' | 'albums'>('all');
  const [searchFilter, setSearchFilter] = useState('');
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const titleTextRef = useRef<HTMLSpanElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const maxWidthRef = useRef(maxWidth);
  maxWidthRef.current = maxWidth;
  const isCollapsedRef = useRef(isCollapsed);
  isCollapsedRef.current = isCollapsed;
  const lastExpandedWidthRef = useRef(288);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const workspaceEl = workspaceRef?.current;
    if (!workspaceEl) return;
    if (!isCollapsed) {
      const measured = asideRef.current?.getBoundingClientRect().width;
      const cssVal = parseInt(workspaceEl.style.getPropertyValue('--sidebar-width'), 10);
      const validWidth = measured && measured >= 220
        ? Math.round(measured)
        : Number.isFinite(cssVal) && cssVal >= 220
          ? cssVal
          : 288;
      lastExpandedWidthRef.current = Math.max(220, Math.min(maxWidthRef.current, validWidth));
    } else {
      const cssVal = parseInt(workspaceEl.style.getPropertyValue('--sidebar-width'), 10);
      if (Number.isFinite(cssVal) && cssVal >= 220) {
        lastExpandedWidthRef.current = Math.max(220, Math.min(maxWidthRef.current, cssVal));
      }
    }
  }, [isCollapsed, workspaceRef]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  useLayoutEffect(() => {
    const asideEl = asideRef.current;
    const headerEl = headerRef.current;
    const titleEl = titleTextRef.current;
    const actionsEl = actionsRef.current;
    if (!asideEl || !headerEl || !titleEl || isCollapsed) return;

    let minWidthForTitle = 270;

    const recalcTitleMetrics = () => {
      const titleW = Math.ceil(titleEl.scrollWidth);
      const actionsW = Math.ceil(actionsEl?.getBoundingClientRect().width || 122);
      // 24px horizontal header padding + 32px icon button + 8px title margin + 6px breathing gap
      minWidthForTitle = 70 + titleW + actionsW;
      headerEl.style.setProperty('--lib-title-max', `${Math.max(40, titleW + 2)}px`);
      const currentW = asideEl.getBoundingClientRect().width;
      headerEl.classList.toggle('lib-title-hidden', currentW < minWidthForTitle);
    };

    recalcTitleMetrics();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? asideEl.getBoundingClientRect().width;
      headerEl.classList.toggle('lib-title-hidden', width < minWidthForTitle);
    });
    observer.observe(asideEl);
    return () => observer.disconnect();
  }, [isCollapsed, t.library.title]);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!workspaceRef?.current || !onWidthCommit) return;
    e.preventDefault();
    e.stopPropagation();

    // Ensure no stale drag listeners remain active
    dragCleanupRef.current?.();

    const workspaceEl = workspaceRef.current;
    const setCollapsedState = (collapsed: boolean) => {
      isCollapsedRef.current = collapsed;
      if (onSetCollapsed) {
        onSetCollapsed(collapsed);
      } else {
        onToggleCollapse();
      }
    };

    const startX = e.clientX;
    const initialCollapsed = isCollapsedRef.current;
    const measuredWidth = initialCollapsed
      ? 72
      : Math.round(asideRef.current?.getBoundingClientRect().width || lastExpandedWidthRef.current);
    const prevCssWidth = parseInt(workspaceEl.style.getPropertyValue('--sidebar-width'), 10);
    const preservedValid = initialCollapsed
      ? Number.isFinite(prevCssWidth) && prevCssWidth >= 220
        ? prevCssWidth
        : lastExpandedWidthRef.current
      : measuredWidth;
    const lastValidWidth = Math.max(220, Math.min(maxWidthRef.current, preservedValid));
    lastExpandedWidthRef.current = lastValidWidth;

    let collapsedNow = initialCollapsed;
    let reachedFullExpandedWidth = !initialCollapsed;
    let latestWidth = lastValidWidth;
    let pendingClientX = startX;
    let dragRafId = 0;

    workspaceEl.classList.add('sidebar-resizing');
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    const applyDragFrame = () => {
      dragRafId = 0;
      const nextRaw = measuredWidth + (pendingClientX - startX);

      if (collapsedNow) {
        // Hysteresis avoids rapid collapse/expand chatter when hovering around the threshold
        const expandThreshold = initialCollapsed ? 130 : 165;
        if (nextRaw >= expandThreshold) {
          collapsedNow = false;
          latestWidth = Math.max(220, Math.min(maxWidthRef.current, Math.round(nextRaw)));
          if (nextRaw >= 220) {
            reachedFullExpandedWidth = true;
          }
          lastExpandedWidthRef.current = latestWidth;
          workspaceEl.style.setProperty('--sidebar-width', `${latestWidth}px`);
          setCollapsedState(false);
        }
        return;
      }

      if (nextRaw >= 220) {
        reachedFullExpandedWidth = true;
      }

      const collapseThreshold = !initialCollapsed || reachedFullExpandedWidth ? 150 : 115;
      if (nextRaw < collapseThreshold) {
        collapsedNow = true;
        // Keep lastValidWidth on --sidebar-width and keep dragging active until pointerup
        workspaceEl.style.setProperty('--sidebar-width', `${lastValidWidth}px`);
        setCollapsedState(true);
        return;
      }

      latestWidth = Math.max(220, Math.min(maxWidthRef.current, Math.round(nextRaw)));
      lastExpandedWidthRef.current = latestWidth;
      workspaceEl.style.setProperty('--sidebar-width', `${latestWidth}px`);
    };

    const cleanup = () => {
      if (dragRafId) {
        cancelAnimationFrame(dragRafId);
        dragRafId = 0;
      }
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      workspaceEl.classList.remove('sidebar-resizing');
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      dragCleanupRef.current = null;
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      pendingClientX = moveEvent.clientX;
      if (!dragRafId) {
        dragRafId = requestAnimationFrame(applyDragFrame);
      }
    };

    const handlePointerUp = () => {
      if (dragRafId) {
        cancelAnimationFrame(dragRafId);
        applyDragFrame();
      }
      cleanup();
      if (!collapsedNow) {
        lastExpandedWidthRef.current = latestWidth;
        onWidthCommit(latestWidth);
      } else {
        workspaceEl.style.setProperty('--sidebar-width', `${lastValidWidth}px`);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  const handleResizeDoubleClick = () => {
    if (!onWidthCommit) return;
    if (isCollapsed) {
      if (onSetCollapsed) {
        onSetCollapsed(false);
      } else {
        onToggleCollapse();
      }
      return;
    }
    const defaultWidth = Math.max(220, Math.min(maxWidthRef.current, 288));
    workspaceRef?.current?.style.setProperty('--sidebar-width', `${defaultWidth}px`);
    onWidthCommit(defaultWidth);
  };

  const isImportModalOpen = useLibraryStore((s) => s.isImportModalOpen);
  const {
    activeTab: importTab,
    isMinimized: isImportMinimized,
    isInspecting: isImportInspecting,
    isImporting: isImportDirectRunning,
    isMatching: isImportMatching,
    spotifyStage,
    playlistTitle: importPlaylistTitle,
    createdPlaylistId: importCreatedPlaylistId,
    importedCount: importCompletedCount,
    error: importError,
    success: importSuccess,
    matchProgress,
    directImportProgress,
    otoProgress,
    expandFromBackground: expandImportModal,
    cancelOrDismissImport,
    openCreatedPlaylist: openImportedPlaylist,
  } = useImportStore();

  const isImportActive = isImportMatching || isImportDirectRunning || isImportInspecting;
  const showImportMiniWidget =
    isImportMinimized &&
    !isImportModalOpen &&
    (isImportActive || importSuccess || Boolean(importError));

  const miniImportPercent = (() => {
    if (importSuccess || spotifyStage === 'done') return 100;
    if (importTab === 'oto') return Math.max(0, Math.min(100, otoProgress.percent || 0));
    if (importTab === 'spotify') {
      if (spotifyStage === 'saving') return 98;
      if (spotifyStage === 'scanning') return 15;
      if (matchProgress.total > 0) {
        return Math.min(95, Math.round((matchProgress.current / matchProgress.total) * 95));
      }
      return 0;
    }
    return directImportProgress.current > 0 && directImportProgress.total > 0 ? 100 : 85;
  })();

  const miniImportStatusText = (() => {
    if (importError) return t.importWidget?.failed || 'Import failed';
    if (importSuccess) {
      return (t.importWidget?.doneCount || 'Done: {count} tracks').replace(
        '{count}',
        String(importCompletedCount)
      );
    }
    if (importTab === 'spotify') {
      if (spotifyStage === 'scanning') return t.importWidget?.scanning || 'Scanning playlist...';
      if (spotifyStage === 'saving') return t.importWidget?.saving || 'Saving to library...';
      return (t.importWidget?.matching || 'Matching ({matched}/{total})')
        .replace('{matched}', String(matchProgress.matched))
        .replace('{total}', String(matchProgress.total));
    }
    if (importTab === 'oto') {
      return otoProgress.message || (t.importWidget?.saving || 'Saving to library...');
    }
    return t.importWidget?.saving || 'Saving to library...';
  })();

  const [draggedPlaylistId, setDraggedPlaylistId] = useState<string | null>(null);
  const [dragOverPlaylistId, setDragOverPlaylistId] = useState<string | null>(null);

  const isOnline = useNetworkStore((state) => state.isOnline);
  const cachedTracks = usePlayerStore((state) => state.cachedTracks);
  const deletePlaylist = useLibraryStore((state) => state.deletePlaylist);
  const reorderPlaylists = useLibraryStore((state) => state.reorderPlaylists);
  const downloadedCount = useDownloadStore((state) => state.downloadedIds.length);

  const followedArtists = useLibraryStore((state) => state.followedArtists);
  const savedAlbums = useLibraryStore((state) => state.savedAlbums);
  const librarySortBy = useLibraryStore((state) => state.librarySortBy);
  const setLibrarySortBy = useLibraryStore((state) => state.setLibrarySortBy);
  const recordEntityOpened = useLibraryStore((state) => state.recordEntityOpened);
  const toggleFollowArtist = useLibraryStore((state) => state.toggleFollowArtist);
  const toggleSaveAlbum = useLibraryStore((state) => state.toggleSaveAlbum);

  // Smoothly cycle import button icon between Spotify, YouTube, and SoundCloud (slow, calm 8.4s pace)
  const [importLogoIdx, setImportLogoIdx] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!isVisualSleep()) {
        setImportLogoIdx((prev) => (prev + 1) % 3);
      }
    }, 8400);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const handleDocClick = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setIsSortMenuOpen(false);
      }
    };
    if (isSortMenuOpen) {
      document.addEventListener('mousedown', handleDocClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleDocClick);
    };
  }, [isSortMenuOpen]);

  const displayedPlaylists = React.useMemo(() => {
    const list = [...playlists];
    const dlIdx = list.findIndex((p) => p.id === 'pl-downloads');
    if (dlIdx === -1) {
      list.push({
        id: 'pl-downloads',
        title: t.library.downloads,
        type: 'Playlist',
        creator: 'System',
        songCount: downloadedCount,
        duration: `${downloadedCount} ${t.library.tracksCount}`,
        isPinned: true,
        iconName: 'download',
        gradientFrom: '#10B981',
        gradientTo: '#059669',
        description: 'Tracks downloaded to your local device for offline listening.',
      });
    } else {
      list[dlIdx] = {
        ...list[dlIdx],
        title: t.library.downloads,
        songCount: downloadedCount,
        duration: `${downloadedCount} ${t.library.tracksCount}`,
      };
    }

    if (!isOnline && !list.some((p) => p.id === 'pl-cached')) {
      list.push({
        id: 'pl-cached',
        title: t.library.cachedSongs,
        type: 'Playlist',
        creator: 'System',
        songCount: cachedTracks.length,
        duration: `${cachedTracks.length} ${t.library.tracksCount}`,
        isPinned: true,
        iconName: 'music',
        gradientFrom: '#06B6D4',
        gradientTo: '#0284C7',
        description: 'Songs cached during your current session for offline playback.',
      });
    }
    return list;
  }, [playlists, isOnline, cachedTracks.length, downloadedCount, t]);

  const unifiedItems: LibraryItem[] = React.useMemo(() => {
    const items: LibraryItem[] = [];

    // Playlists (Strictly type === 'Playlist')
    if (filterTag === 'all' || filterTag === 'playlists') {
      displayedPlaylists.forEach((pl) => {
        if (pl.type === 'Playlist') {
          items.push({
            kind: 'playlist',
            id: pl.id,
            title: pl.title,
            subtitle: `${pl.type} · ${pl.creator}`,
            playlist: pl,
            isPinned: Boolean(pl.isPinned),
            dateAdded: pl.createdAt,
            lastOpenedAt: pl.lastOpenedAt,
            artworkUrl: pl.artworkUrl,
            iconName: pl.iconName,
            gradientFrom: pl.gradientFrom,
            gradientTo: pl.gradientTo,
          });
        }
      });
    }

    // Artists
    if (filterTag === 'all' || filterTag === 'artists') {
      followedArtists.forEach((art) => {
        items.push({
          kind: 'artist',
          id: art.id,
          title: art.name,
          subtitle: 'Artist',
          artist: art,
          isPinned: false,
          dateAdded: art.followedAt,
          lastOpenedAt: art.lastOpenedAt,
          avatarUrl: art.avatarUrl,
        });
      });
    }

    // Albums
    if (filterTag === 'all' || filterTag === 'albums') {
      savedAlbums.forEach((alb) => {
        items.push({
          kind: 'album',
          id: alb.id,
          title: alb.title,
          subtitle: `Album · ${alb.artist}`,
          album: alb,
          isPinned: false,
          dateAdded: alb.savedAt,
          lastOpenedAt: alb.lastOpenedAt,
          artworkUrl: alb.artworkUrl,
        });
      });
    }

    // Search query filter with typo-tolerant fuzzy matching
    const query = searchFilter.trim();
    const filtered = query
      ? items.filter(
          (item) =>
            fuzzyMatch(query, item.title) ||
            fuzzyMatch(query, item.subtitle)
        )
      : items;

    // Isolate pinned items completely: pinned items NEVER participate in sorting
    const pinned: LibraryItem[] = [];
    const unpinned: LibraryItem[] = [];

    filtered.forEach((item) => {
      if (item.isPinned) {
        pinned.push(item);
      } else {
        unpinned.push(item);
      }
    });

    // Only unpinned items are sorted by librarySortBy
    unpinned.sort((a, b) => {
      if (librarySortBy === 'alphabetical') {
        return a.title.localeCompare(b.title);
      }
      if (librarySortBy === 'recentlyAdded') {
        const tA = a.dateAdded ? new Date(a.dateAdded).getTime() : 0;
        const tB = b.dateAdded ? new Date(b.dateAdded).getTime() : 0;
        return tB - tA;
      }
      // 'recents' (strictly user-driven lastOpenedAt descending, fallback to deterministic title alphabetical)
      const tA = typeof a.lastOpenedAt === 'number'
        ? a.lastOpenedAt
        : a.lastOpenedAt
        ? new Date(a.lastOpenedAt).getTime()
        : 0;
      const tB = typeof b.lastOpenedAt === 'number'
        ? b.lastOpenedAt
        : b.lastOpenedAt
        ? new Date(b.lastOpenedAt).getTime()
        : 0;
      if (tA !== tB) {
        return tB - tA;
      }
      return a.title.localeCompare(b.title);
    });

    return [...pinned, ...unpinned];
  }, [displayedPlaylists, followedArtists, savedAlbums, filterTag, searchFilter, librarySortBy]);

  return (
    <>
      <aside
        ref={asideRef}
        id="left-library-dock"
        className={`h-full flex flex-col liquid-glass-panel rounded-2xl select-none transition-[width] duration-200 [.sidebar-resizing_&]:!transition-none overflow-hidden relative shrink-0 ${
          isCollapsed
            ? 'w-[72px] min-w-[72px]'
            : 'w-[var(--sidebar-width,288px)] min-w-[220px] max-w-[420px]'
        }`}
      >
        <div className="pointer-events-none absolute top-0 inset-x-0 h-16 bg-gradient-to-b from-white/70 dark:from-white/[0.05] to-transparent" />

        {/* Header */}
        <div
          ref={headerRef}
          className={`flex items-center ${
            isCollapsed ? 'justify-center p-2.5' : 'justify-between px-3 py-3.5'
          } border-b border-black/[0.06] dark:border-white/10 relative z-10`}
        >
          <button
            id="toggle-library-collapse-btn"
            onClick={onToggleCollapse}
            className={`flex items-center ${
              isCollapsed ? 'justify-center w-11 h-11 p-0' : 'min-w-0'
            } text-[#142347] dark:text-white hover:opacity-80 transition-opacity group`}
            title={isCollapsed ? t.library.expand : t.library.collapse}
          >
            <div
              title={t.library.title}
              className="p-1.5 rounded-lg group-hover:bg-white/50 dark:group-hover:bg-white/10 transition-colors flex items-center justify-center shrink-0"
            >
              <Library size={20} className="text-[#142347] dark:text-white group-hover:scale-105 transition-transform" />
            </div>
            {!isCollapsed && (
              <span className="lib-title-wrap">
                <span
                  ref={titleTextRef}
                  className="inline-block font-bold text-sm tracking-tight text-[#142347] dark:text-white whitespace-nowrap"
                >
                  {t.library.title}
                </span>
              </span>
            )}
          </button>

          {!isCollapsed && (
            <div ref={actionsRef} className="flex items-center gap-0.5 text-[#64748B] dark:text-white/80 shrink-0">
              <button
                id="import-playlist-btn"
                onClick={onImportCode}
                className="relative w-7 h-7 rounded-full hover:bg-white/60 dark:hover:bg-white/10 text-[#142347] dark:text-white transition-colors cursor-pointer flex items-center justify-center group"
                title="Import from Spotify, YouTube Music, SoundCloud & .oto"
                aria-label="Import playlists"
              >
                <span
                  className={`absolute inset-0 flex items-center justify-center transition-all duration-500 ${
                    importLogoIdx === 0 ? 'opacity-100 scale-100' : 'opacity-0 scale-75 pointer-events-none'
                  }`}
                >
                  <SpotifyLogo size={16} />
                </span>
                <span
                  className={`absolute inset-0 flex items-center justify-center transition-all duration-500 ${
                    importLogoIdx === 1 ? 'opacity-100 scale-100' : 'opacity-0 scale-75 pointer-events-none'
                  }`}
                >
                  <YouTubeMusicLogo size={17} />
                </span>
                <span
                  className={`absolute inset-0 flex items-center justify-center transition-all duration-500 ${
                    importLogoIdx === 2 ? 'opacity-100 scale-100' : 'opacity-0 scale-75 pointer-events-none'
                  }`}
                >
                  <SoundCloudLogo size={18} />
                </span>
              </button>
              <button
                id="create-playlist-btn"
                onClick={onCreatePlaylist}
                className="p-1.5 rounded-full hover:bg-white/60 dark:hover:bg-white/10 hover:text-[#142347] dark:hover:text-white transition-colors"
                title={t.library.createPlaylist}
                aria-label={t.library.createPlaylist}
              >
                <Plus size={18} />
              </button>
              <button
                id="collapse-arrow-btn"
                onClick={onToggleCollapse}
                className="p-1.5 rounded-full hover:bg-white/60 dark:hover:bg-white/10 hover:text-[#142347] dark:hover:text-white transition-colors"
                title={t.library.collapse}
                aria-label={t.library.collapse}
              >
                <ArrowLeft size={16} />
              </button>
            </div>
          )}
        </div>

        {/* Filter Pills & Search in Expanded State */}
        {!isCollapsed && (
          <div className="px-2.5 pt-2.5 pb-1.5 flex flex-col gap-2 relative z-30">
            <div className="grid grid-cols-3 gap-1.5 w-full">
              <button
                onClick={() => setFilterTag(filterTag === 'playlists' ? 'all' : 'playlists')}
                title={t.library.playlists}
                className={`w-full text-center flex items-center justify-center py-1.5 px-1 rounded-full text-xs font-medium tracking-tight truncate transition-all ${
                  filterTag === 'playlists'
                    ? 'bg-[#142347] dark:bg-white text-white dark:text-black font-semibold shadow-[0_4px_14px_rgba(20, 35, 71,0.25)] border border-[#142347] dark:border-white'
                    : 'bg-white/65 dark:bg-white/[0.08] hover:bg-white/85 dark:hover:bg-white/[0.14] text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border border-white/95 dark:border-white/10 shadow-[inset_0_1px_1.5px_#FFFFFF,0_2px_8px_rgba(0,0,0,0.05)] dark:shadow-none'
                }`}
              >
                <span className="truncate">{t.library.playlists}</span>
              </button>
              <button
                onClick={() => setFilterTag(filterTag === 'artists' ? 'all' : 'artists')}
                title={t.library.artists}
                className={`w-full text-center flex items-center justify-center py-1.5 px-1 rounded-full text-xs font-medium tracking-tight truncate transition-all ${
                  filterTag === 'artists'
                    ? 'bg-[#142347] dark:bg-white text-white dark:text-black font-semibold shadow-[0_4px_14px_rgba(20, 35, 71,0.25)] border border-[#142347] dark:border-white'
                    : 'bg-white/65 dark:bg-white/[0.08] hover:bg-white/85 dark:hover:bg-white/[0.14] text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border border-white/95 dark:border-white/10 shadow-[inset_0_1px_1.5px_#FFFFFF,0_2px_8px_rgba(0,0,0,0.05)] dark:shadow-none'
                }`}
              >
                <span className="truncate">{t.library.artists}</span>
              </button>
              <button
                onClick={() => setFilterTag(filterTag === 'albums' ? 'all' : 'albums')}
                title={t.library.albums}
                className={`w-full text-center flex items-center justify-center py-1.5 px-1 rounded-full text-xs font-medium tracking-tight truncate transition-all ${
                  filterTag === 'albums'
                    ? 'bg-[#142347] dark:bg-white text-white dark:text-black font-semibold shadow-[0_4px_14px_rgba(20, 35, 71,0.25)] border border-[#142347] dark:border-white'
                    : 'bg-white/65 dark:bg-white/[0.08] hover:bg-white/85 dark:hover:bg-white/[0.14] text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border border-white/95 dark:border-white/10 shadow-[inset_0_1px_1.5px_#FFFFFF,0_2px_8px_rgba(0,0,0,0.05)] dark:shadow-none'
                }`}
              >
                <span className="truncate">{t.library.albums}</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-[#64748B] dark:text-white/70 text-xs px-1">
              {isSearchActive ? (
                <div className="flex items-center w-full bg-white/70 dark:bg-white/10 px-2 py-1 rounded-md border border-white/90 dark:border-white/15 shadow-[inset_0_1px_1px_rgba(0,0,0,0.04)]">
                  <Search size={13} className="text-[#64748B] dark:text-white/70 mr-1.5 shrink-0" />
                  <input
                    type="text"
                    value={searchFilter}
                    onChange={(e) => setSearchFilter(e.target.value)}
                    placeholder={t.library.searchPlaceholder}
                    className="w-full bg-transparent text-xs text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/40 focus:outline-none"
                    autoFocus
                    onBlur={() => {
                      if (!searchFilter) setIsSearchActive(false);
                    }}
                  />
                </div>
              ) : (
                <button
                  onClick={() => setIsSearchActive(true)}
                  className="p-1 rounded-full hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  title={t.library.searchPlaceholder}
                >
                  <Search size={15} />
                </button>
              )}

              {!isSearchActive && (
                <div className="relative" ref={sortMenuRef}>
                  <button
                    onClick={() => setIsSortMenuOpen((prev) => !prev)}
                    className="flex items-center gap-1 hover:text-[#142347] dark:hover:text-white cursor-pointer transition-colors text-[#64748B] dark:text-white/70 text-xs py-1"
                  >
                    <span>
                      {librarySortBy === 'alphabetical'
                        ? t.library.alphabetical
                        : librarySortBy === 'recentlyAdded'
                        ? t.library.recentlyAdded
                        : t.library.recents}
                    </span>
                    <ListFilter size={13} />
                  </button>

                  {isSortMenuOpen && (
                    <div className="absolute right-0 top-full mt-1 w-44 rounded-xl bg-white dark:bg-neutral-900 border border-slate-200/90 dark:border-neutral-700 shadow-2xl py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                      <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-white/40">
                        {t.library.sortBy}
                      </div>
                      <button
                        onClick={() => {
                          setLibrarySortBy('recents');
                          setIsSortMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left transition-colors ${
                          librarySortBy === 'recents'
                            ? 'text-[#142347] dark:text-white font-bold bg-black/[0.04] dark:bg-white/[0.08]'
                            : 'text-slate-600 dark:text-white/70 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <span>{t.library.recents}</span>
                        {librarySortBy === 'recents' && <Check size={13} className="text-[#142347] dark:text-white" />}
                      </button>
                      <button
                        onClick={() => {
                          setLibrarySortBy('recentlyAdded');
                          setIsSortMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left transition-colors ${
                          librarySortBy === 'recentlyAdded'
                            ? 'text-[#142347] dark:text-white font-bold bg-black/[0.04] dark:bg-white/[0.08]'
                            : 'text-slate-600 dark:text-white/70 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <span>{t.library.recentlyAdded}</span>
                        {librarySortBy === 'recentlyAdded' && <Check size={13} className="text-[#142347] dark:text-white" />}
                      </button>
                      <button
                        onClick={() => {
                          setLibrarySortBy('alphabetical');
                          setIsSortMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left transition-colors ${
                          librarySortBy === 'alphabetical'
                            ? 'text-[#142347] dark:text-white font-bold bg-black/[0.04] dark:bg-white/[0.08]'
                            : 'text-slate-600 dark:text-white/70 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <span>{t.library.alphabetical}</span>
                        {librarySortBy === 'alphabetical' && <Check size={13} className="text-[#142347] dark:text-white" />}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Unified Item Rows */}
        <div
          className={`flex-1 overflow-y-auto ${
            isCollapsed ? 'px-0 py-2.5 flex flex-col items-center gap-2.5 no-scrollbar' : 'px-2 py-1.5 space-y-1'
          } relative z-10`}
        >
          {unifiedItems.map((item) => {
            if (item.kind === 'playlist') {
              const pl = item.playlist;
              const isSelected = pl.id === selectedPlaylistId;
              const isDragged = draggedPlaylistId === pl.id;
              const isDragOver = dragOverPlaylistId === pl.id;

              return (
                <div
                  key={`pl-${pl.id}`}
                  id={`playlist-item-${pl.id}`}
                  draggable={!searchFilter.trim() && (filterTag === 'all' || filterTag === 'playlists')}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', pl.id);
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggedPlaylistId(pl.id);
                  }}
                  onDragEnd={() => {
                    setDraggedPlaylistId(null);
                    setDragOverPlaylistId(null);
                  }}
                  onDragOver={(e) => {
                    if (!draggedPlaylistId || draggedPlaylistId === pl.id) return;
                    const sourcePl = displayedPlaylists.find((p) => p.id === draggedPlaylistId);
                    if (!sourcePl || Boolean(sourcePl.isPinned) !== Boolean(pl.isPinned)) {
                      e.dataTransfer.dropEffect = 'none';
                      return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverPlaylistId !== pl.id) {
                      setDragOverPlaylistId(pl.id);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                    if (dragOverPlaylistId === pl.id) {
                      setDragOverPlaylistId(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = e.dataTransfer.getData('text/plain') || draggedPlaylistId;
                    setDraggedPlaylistId(null);
                    setDragOverPlaylistId(null);
                    if (!sourceId || sourceId === pl.id) return;
                    const sourcePl = displayedPlaylists.find((p) => p.id === sourceId);
                    if (!sourcePl || Boolean(sourcePl.isPinned) !== Boolean(pl.isPinned)) return;
                    reorderPlaylists(sourceId, pl.id);
                  }}
                  onClick={() => {
                    onSelectPlaylist(pl.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    useContextMenuStore.getState().openPlaylistMenu(pl, e.clientX, e.clientY);
                  }}
                  className={`group relative flex items-center ${
                    isCollapsed
                      ? `justify-center w-10 h-10 p-0 mx-auto rounded-lg shrink-0 ${
                          isSelected
                            ? 'ring-2 ring-[#142245] dark:ring-white'
                            : 'hover:scale-[1.04] hover:opacity-90'
                        }`
                      : `gap-3 p-2 rounded-xl w-full ${
                          isSelected
                            ? 'bg-white/85 dark:bg-white/15 border border-white dark:border-white/20 shadow-[0_4px_14px_rgba(0,0,0,0.06),inset_0_1px_1.5px_#FFFFFF] dark:shadow-none text-[#142347] dark:text-white'
                            : 'hover:bg-white/45 dark:hover:bg-white/[0.07] hover:border hover:border-white/75 dark:hover:border-white/10 text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border border-transparent'
                        }`
                  } cursor-pointer transition-all duration-150 ${
                    isDragged ? 'opacity-40 scale-[0.98]' : ''
                  } ${
                    isDragOver
                      ? isCollapsed
                        ? 'ring-2 ring-[#142245]/60 dark:ring-white/60'
                        : 'border-t-2 border-[#142347] dark:border-white bg-black/[0.04] dark:bg-white/[0.08]'
                      : ''
                  }`}
                  title={`${pl.id === 'pl-liked' || pl.title === 'Liked Songs' ? t.library.likedSongs : pl.title} · ${pl.type === 'Playlist' ? t.library.playlistSingle : pl.type}`}
                >
                  <PlaceholderArtwork
                    icon={pl.iconName}
                    imageUrl={pl.artworkUrl}
                    gradientFrom={pl.gradientFrom}
                    gradientTo={pl.gradientTo}
                    size={isCollapsed ? 40 : 46}
                    rounded="rounded-lg"
                    specularBorder={!isCollapsed}
                    className={
                      isCollapsed
                        ? 'shrink-0'
                        : 'shadow-sm border border-white/80 dark:border-white/20 shrink-0'
                    }
                  />

                  {!isCollapsed && (
                    <>
                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <span
                          className={`text-sm font-semibold truncate ${
                            isSelected ? 'text-[#142347] dark:text-white font-bold' : 'text-[#142347] dark:text-white'
                          }`}
                        >
                          {pl.id === 'pl-liked' || pl.title === 'Liked Songs' ? t.library.likedSongs : pl.title}
                        </span>
                        <div className="flex items-center gap-1 text-[11px] leading-tight text-[#64748B] dark:text-white/70 truncate mt-0.5 min-w-0">
                          {pl.isPinned && (
                            <span className="text-[#142347] dark:text-white font-medium flex items-center gap-0.5 shrink-0">
                              <Pin size={10} className="rotate-45" />
                              {t.library.pinned} ·
                            </span>
                          )}
                          <span className="shrink-0">{pl.type === 'Playlist' ? t.library.playlistSingle : pl.type}</span>
                          <span className="shrink-0">·</span>
                          <span className="truncate">{pl.creator === 'You' ? t.library.creatorYou : pl.creator === 'System' ? t.library.creatorSystem : pl.creator}</span>
                        </div>
                      </div>

                      {/* Delete button on hover for custom playlists */}
                      {!isSystemPlaylist(pl) && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            useContextMenuStore.getState().openConfirmDelete(pl, async () => {
                              await deletePlaylist(pl.id);
                            });
                          }}
                          className="p-1 rounded-md text-[#94A3B8] dark:text-white/60 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white/80 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                          title={`Delete ${pl.title}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}

                      {isSelected && pl.id === 'pl-liked' && (
                        <div className="w-1.5 h-1.5 rounded-full bg-[#142347] dark:bg-white shadow-[0_0_6px_rgba(255,255,255,0.4)] shrink-0 mr-1" />
                      )}
                    </>
                  )}
                </div>
              );
            }

            if (item.kind === 'artist') {
              const art = item.artist;
              return (
                <div
                  key={`art-${art.id}`}
                  onClick={() => {
                    onSelectArtist?.(art.name, art.source, art.browseId || (art.id.startsWith('UC') ? art.id : undefined));
                  }}
                  className={`group relative flex items-center ${
                    isCollapsed
                      ? 'justify-center w-10 h-10 p-0 mx-auto rounded-full shrink-0 hover:scale-[1.04] hover:opacity-90'
                      : 'gap-3 p-2 rounded-xl w-full hover:bg-white/45 dark:hover:bg-white/[0.07] hover:border hover:border-white/75 dark:hover:border-white/10 text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border border-transparent'
                  } cursor-pointer transition-all duration-150`}
                  title={`${art.name} · ${t.library.artistSingle}`}
                >
                  {art.avatarUrl ? (
                    <CoverImage
                      src={art.avatarUrl}
                      alt={art.name}
                      tier="thumb"
                      className={`${
                        isCollapsed
                          ? 'w-[40px] h-[40px]'
                          : 'w-[46px] h-[46px] shadow-sm border border-white/80 dark:border-white/20'
                      } rounded-full object-cover shrink-0`}
                    />
                  ) : (
                    <div
                      className={`${
                        isCollapsed
                          ? 'w-[40px] h-[40px]'
                          : 'w-[46px] h-[46px] shadow-sm border border-white/80 dark:border-white/20'
                      } rounded-full bg-slate-200 dark:bg-white/10 flex items-center justify-center text-slate-500 dark:text-white/60 font-semibold shrink-0`}
                    >
                      <User size={isCollapsed ? 18 : 22} />
                    </div>
                  )}

                  {!isCollapsed && (
                    <>
                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <span className="text-sm font-semibold truncate text-[#142347] dark:text-white">
                          {art.name}
                        </span>
                        <span className="text-[11px] leading-tight text-[#64748B] dark:text-white/70 truncate mt-0.5">
                          {t.library.artistSingle}
                        </span>
                      </div>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFollowArtist({
                            name: art.name,
                            avatarUrl: art.avatarUrl,
                            source: art.source,
                          });
                        }}
                        className="p-1 rounded-md text-[#94A3B8] dark:text-white/60 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white/80 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                        title={`Unfollow ${art.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              );
            }

            if (item.kind === 'album') {
              const alb = item.album;
              return (
                <div
                  key={`alb-${alb.id}`}
                  onClick={() => {
                    onSelectAlbum?.(alb.id, alb.title, alb.artist, alb.source);
                  }}
                  className={`group relative flex items-center ${
                    isCollapsed
                      ? 'justify-center w-10 h-10 p-0 mx-auto rounded-lg shrink-0 hover:scale-[1.04] hover:opacity-90'
                      : 'gap-3 p-2 rounded-xl w-full hover:bg-white/45 dark:hover:bg-white/[0.07] hover:border hover:border-white/75 dark:hover:border-white/10 text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border border-transparent'
                  } cursor-pointer transition-all duration-150`}
                  title={`${alb.title} · ${t.library.albumSingle} · ${alb.artist}`}
                >
                  {alb.artworkUrl ? (
                    <CoverImage
                      src={alb.artworkUrl}
                      alt={alb.title}
                      tier="thumb"
                      className={`${
                        isCollapsed
                          ? 'w-[40px] h-[40px]'
                          : 'w-[46px] h-[46px] shadow-sm border border-white/80 dark:border-white/20'
                      } rounded-lg object-cover shrink-0`}
                    />
                  ) : (
                    <div
                      className={`${
                        isCollapsed
                          ? 'w-[40px] h-[40px]'
                          : 'w-[46px] h-[46px] shadow-sm border border-white/80 dark:border-white/20'
                      } rounded-lg bg-slate-200 dark:bg-white/10 flex items-center justify-center text-slate-500 dark:text-white/60 font-semibold shrink-0`}
                    >
                      <Disc size={isCollapsed ? 18 : 22} />
                    </div>
                  )}

                  {!isCollapsed && (
                    <>
                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <span className="text-sm font-semibold truncate text-[#142347] dark:text-white">
                          {alb.title}
                        </span>
                        <div className="flex items-center gap-1 text-[11px] leading-tight text-[#64748B] dark:text-white/70 truncate mt-0.5 min-w-0">
                          <span className="shrink-0">{t.library.albumSingle}</span>
                          <span className="shrink-0">·</span>
                          <span className="truncate">{alb.artist}</span>
                        </div>
                      </div>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSaveAlbum({
                            id: alb.id,
                            title: alb.title,
                            artist: alb.artist,
                            artworkUrl: alb.artworkUrl,
                            source: alb.source,
                          });
                        }}
                        className="p-1 rounded-md text-[#94A3B8] dark:text-white/60 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white/80 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                        title={`Remove ${alb.title} from Saved Albums`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              );
            }

            return null;
          })}
        </div>

        {/* Background Import Progress Mini-Widget */}
        {showImportMiniWidget &&
          (isCollapsed ? (
            <div className="relative z-10 pb-2.5 pt-1 flex justify-center">
              <button
                type="button"
                onClick={expandImportModal}
                title={`${importPlaylistTitle || t.importWidget?.importingBg || 'Importing'} · ${miniImportStatusText}`}
                aria-label={t.importWidget?.expand || 'Expand'}
                className="relative w-10 h-10 rounded-lg bg-white/80 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] border border-slate-200/80 dark:border-white/15 flex items-center justify-center text-[#142347] dark:text-white cursor-pointer transition-colors shadow-xs"
              >
                <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 36 36">
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.16"
                    strokeWidth="2.5"
                  />
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray={87.96}
                    strokeDashoffset={87.96 * (1 - miniImportPercent / 100)}
                    className="transition-[stroke-dashoffset] duration-150"
                  />
                </svg>
                {importError ? (
                  <AlertCircle size={14} className="text-rose-500" />
                ) : importSuccess ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <Download size={13} />
                )}
              </button>
            </div>
          ) : (
            <div className="relative z-10 mx-2.5 mb-2.5 p-2.5 rounded-xl bg-white/85 dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/10 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {importError ? (
                    <AlertCircle size={14} className="text-rose-500 shrink-0" />
                  ) : importSuccess ? (
                    <CheckCircle2 size={14} className="text-[#142347] dark:text-white shrink-0" />
                  ) : (
                    <Loader2 size={14} className="text-[#142347] dark:text-white animate-spin shrink-0" />
                  )}
                  <span className="text-xs font-bold text-[#142347] dark:text-white truncate">
                    {importPlaylistTitle || t.importWidget?.importingBg || 'Importing in background'}
                  </span>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={expandImportModal}
                    title={t.importWidget?.expand || 'Expand'}
                    aria-label={t.importWidget?.expand || 'Expand'}
                    className="p-1 rounded-md text-[#64748B] dark:text-white/65 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <Maximize2 size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={cancelOrDismissImport}
                    title={isImportActive ? (t.importWidget?.cancel || 'Cancel') : (t.importWidget?.dismiss || 'Dismiss')}
                    aria-label={isImportActive ? (t.importWidget?.cancel || 'Cancel') : (t.importWidget?.dismiss || 'Dismiss')}
                    className="p-1 rounded-md text-[#64748B] dark:text-white/65 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {!importError && (
                <div className="w-full h-1.5 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden mt-2">
                  <div
                    className="h-full bg-[#142347] dark:bg-white rounded-full transition-[width] duration-150"
                    style={{ width: `${miniImportPercent}%` }}
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2 mt-1.5">
                {importSuccess && importCreatedPlaylistId ? (
                  <button
                    type="button"
                    onClick={() => void openImportedPlaylist()}
                    className="text-[11px] font-semibold text-[#142347] dark:text-white hover:underline truncate cursor-pointer text-left"
                    title={t.importWidget?.openPlaylist || 'Open playlist'}
                  >
                    {miniImportStatusText}
                  </button>
                ) : (
                  <span className="text-[11px] text-[#64748B] dark:text-white/65 truncate">
                    {miniImportStatusText}
                  </span>
                )}
                {!importError && (
                  <span className="text-[10px] font-mono font-bold text-[#64748B] dark:text-white/70 shrink-0 tabular-nums">
                    {miniImportPercent}%
                  </span>
                )}
              </div>
            </div>
          ))}

        {/* Interactive Right Border Resize Handle (active in both expanded & collapsed states) */}
        {onWidthCommit && workspaceRef && (
          <div
            onPointerDown={handleResizePointerDown}
            onDoubleClick={handleResizeDoubleClick}
            role="separator"
            aria-orientation="vertical"
            aria-label={isCollapsed ? 'Drag right to expand library sidebar' : 'Resize library sidebar'}
            className="group/resize absolute right-0 top-3 bottom-3 w-2 cursor-col-resize z-30 flex items-center justify-end pr-[1px] touch-none"
          >
            <div className="w-[2px] h-10 rounded-full bg-transparent group-hover/resize:bg-[#142347]/35 dark:group-hover/resize:bg-white/35 [.sidebar-resizing_&]:bg-[#142347]/55 dark:[.sidebar-resizing_&]:bg-white/55 transition-colors duration-150" />
          </div>
        )}
      </aside>
    </>
  );
};
