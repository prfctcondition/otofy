import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Play,
  Pause,
  Clock,
  Heart,
  MoreHorizontal,
  Loader2,
  Download,
  Check,
  GripVertical,
  ChevronDown,
} from 'lucide-react';
import { Track, Playlist, isUserPlaylist } from '../types';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { ArtistLinks } from './ArtistLinks';
import { useLibraryStore } from '../store/libraryStore';
import { usePlayerStore } from '../store/playerStore';
import { useDownloadStore, IDLE_DOWNLOAD } from '../store/downloadStore';
import { useContextMenuStore } from '../store/contextMenuStore';
import { useToastStore } from '../store/toastStore';
import { useTranslation } from '../i18n';

interface DenseTrackTableProps {
  tracks: Track[];
  activeTrackId: string;
  isPlaying: boolean;
  isLoading?: boolean;
  hideTrackNumber?: boolean;
  isArtistView?: boolean;
  isAlbumView?: boolean;
  playlist?: Playlist;
  hasMoreTracks?: boolean;
  isLoadingMoreTracks?: boolean;
  onLoadMoreTracks?: () => void;
  onTrackSelect: (track: Track, currentQueue: Track[]) => void;
  onPlayToggle: () => void;
  onToggleLike: (trackId: string, track?: Track) => void;
  onSelectArtist?: (artist: string, source?: 'YT' | 'SC', browseId?: string) => void;
  onSelectAlbum?: (browseId?: string, albumTitle?: string, artistName?: string, source?: 'YT' | 'SC') => void;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
}

interface TrackRowProps {
  track: Track;
  index: number;
  isCurrent: boolean;
  isSelected?: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  hideTrackNumber?: boolean;
  isArtistView?: boolean;
  isAlbumView?: boolean;
  tracklistSortBy?: string;
  isReorderable?: boolean;
  isDragged?: boolean;
  isDragOver?: boolean;
  dropPosition?: 'above' | 'below' | null;
  playLabel: string;
  pauseLabel: string;
  likeLabel: string;
  unlikeLabel: string;
  onRowMouseDown?: (e: React.MouseEvent, track: Track, index: number) => void;
  onRowClick: (e: React.MouseEvent, track: Track, index: number) => void;
  onDoubleClick: (track: Track) => void;
  onPlayToggle: () => void;
  onToggleLike: (trackId: string, track?: Track) => void;
  onSelectArtist?: (artist: string, source?: 'YT' | 'SC', browseId?: string) => void;
  onSelectAlbum?: (browseId?: string, albumTitle?: string, artistName?: string, source?: 'YT' | 'SC') => void;
  onOpenContextMenu: (e: React.MouseEvent, track: Track) => void;
}

const formatPopularity = (track: Track): string => {
  const views =
    (typeof track.views === 'number' && track.views > 0 ? track.views : undefined) ??
    (typeof track.playbackCount === 'number' && track.playbackCount > 0 ? track.playbackCount : undefined) ??
    (typeof (track as any).playback_count === 'number' && (track as any).playback_count > 0 ? (track as any).playback_count : undefined);

  if (views !== undefined) {
    if (views >= 1_000_000_000) {
      return `${(views / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B plays`;
    }
    if (views >= 1_000_000) {
      return `${(views / 1_000_000).toFixed(1).replace(/\.0$/, '')}M plays`;
    }
    if (views >= 1_000) {
      return `${(views / 1_000).toFixed(1).replace(/\.0$/, '')}K plays`;
    }
    return `${views.toLocaleString()} ${views === 1 ? 'play' : 'plays'}`;
  }

  return '—';
};

const RE_YEAR_4 = /\b(19|20)\d{2}\b/;
const RE_REL_YEARS = /(\d+)\s*(?:years?|yr|лет|года?)\s*(?:ago|назад)?/i;
const RE_REL_RECENT = /(?:days?|months?|weeks?|hours?|дней|месяц|недел|дня)\s*(?:ago|назад)?/i;

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
const MONTH_DAY_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const FULL_DATE_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const MAX_FORMAT_CACHE = 4000;
const uploadedDateCache = new Map<string, string>();
const addedDateCache = new Map<string, string>();

const formatUploadedDate = (track: Track): string => {
  const relYear = track.releaseYear;
  const rawYear = (track as any).year;
  const relDate = track.releaseDate;
  const dateAdded = track.dateAdded;
  const published = (track as any).published;
  const cacheKey = `${relYear ?? ''}|${rawYear ?? ''}|${relDate ?? ''}|${dateAdded ?? ''}|${published ?? ''}`;
  const cached = uploadedDateCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let result = '—';

  // 1. Direct releaseYear check (e.g. "2024", "2018")
  if (relYear) {
    const match = String(relYear).match(RE_YEAR_4);
    if (match) result = match[0];
  }

  // 2. Direct year property if present on object
  if (result === '—' && rawYear) {
    const match = String(rawYear).match(RE_YEAR_4);
    if (match) result = match[0];
  }

  // 3. Check releaseDate (e.g. "2024", "2024-05-18", "May 18, 2024", "18 мая 2024 г.")
  if (result === '—' && relDate) {
    const str = String(relDate);
    const match = str.match(RE_YEAR_4);
    if (match) {
      result = match[0];
    } else {
      const timestamp = Date.parse(str);
      if (!isNaN(timestamp)) {
        const yr = new Date(timestamp).getFullYear();
        if (yr >= 1900 && yr <= 2100) result = String(yr);
      }
    }
  }

  // 4. Check dateAdded (if ISO timestamp or date with 4-digit year)
  if (result === '—' && dateAdded) {
    const str = String(dateAdded);
    const match = str.match(RE_YEAR_4);
    if (match) {
      result = match[0];
    } else {
      const timestamp = Date.parse(str);
      if (!isNaN(timestamp)) {
        const yr = new Date(timestamp).getFullYear();
        if (yr >= 1900 && yr <= 2100) result = String(yr);
      }
    }
  }

  // 5. Check relative date strings (e.g. "3 years ago", "3 года назад")
  if (result === '—') {
    const relStr = relDate || dateAdded || published;
    if (relStr) {
      const str = String(relStr);
      const relMatch = str.match(RE_REL_YEARS);
      if (relMatch) {
        const yearsAgo = parseInt(relMatch[1], 10);
        if (!isNaN(yearsAgo) && yearsAgo > 0 && yearsAgo < 100) {
          result = String(new Date().getFullYear() - yearsAgo);
        }
      } else if (RE_REL_RECENT.test(str)) {
        result = String(new Date().getFullYear());
      }
    }
  }

  if (uploadedDateCache.size >= MAX_FORMAT_CACHE) uploadedDateCache.clear();
  uploadedDateCache.set(cacheKey, result);
  return result;
};

const formatAddedDate = (track: Track): string => {
  const dateStr = track.dateAdded;
  if (!dateStr) return 'Just now';

  const lower = dateStr.toLowerCase();
  if (lower.includes('ago') || lower.includes('yesterday') || lower.includes('today')) {
    return dateStr;
  }

  const nowMs = Date.now();
  const minuteBucket = Math.floor(nowMs / 60_000);
  const recentKey = `${dateStr}|m${minuteBucket}`;
  const recentHit = addedDateCache.get(recentKey);
  if (recentHit !== undefined) return recentHit;

  const timestamp = Date.parse(dateStr);
  if (isNaN(timestamp)) {
    return dateStr;
  }

  const diffMs = nowMs - timestamp;
  // For dates older than 48h, day-level cache key survives across minutes
  if (diffMs > 172_800_000) {
    const currentYear = new Date(nowMs).getFullYear();
    const stableKey = `${dateStr}|y${currentYear}`;
    const stableHit = addedDateCache.get(stableKey);
    if (stableHit !== undefined) return stableHit;

    const date = new Date(timestamp);
    const timeStr = TIME_FMT.format(date);
    const formatted =
      date.getFullYear() === currentYear
        ? `${MONTH_DAY_FMT.format(date)}, ${timeStr}`
        : `${FULL_DATE_FMT.format(date)}, ${timeStr}`;

    if (addedDateCache.size >= MAX_FORMAT_CACHE) addedDateCache.clear();
    addedDateCache.set(stableKey, formatted);
    return formatted;
  }

  const diffMinutes = Math.floor(diffMs / 60_000);
  let formatted: string;
  if (diffMinutes < 1) {
    formatted = 'Just now';
  } else if (diffMinutes < 60) {
    formatted = `${diffMinutes}m ago`;
  } else {
    const date = new Date(timestamp);
    const now = new Date(nowMs);
    const timeStr = TIME_FMT.format(date);

    const isToday =
      date.getDate() === now.getDate() &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear();

    if (isToday) {
      formatted = `Today at ${timeStr}`;
    } else {
      const yesterday = new Date(nowMs - 86_400_000);
      const isYesterday =
        date.getDate() === yesterday.getDate() &&
        date.getMonth() === yesterday.getMonth() &&
        date.getFullYear() === yesterday.getFullYear();

      if (isYesterday) {
        formatted = `Yesterday at ${timeStr}`;
      } else if (date.getFullYear() === now.getFullYear()) {
        formatted = `${MONTH_DAY_FMT.format(date)}, ${timeStr}`;
      } else {
        formatted = `${FULL_DATE_FMT.format(date)}, ${timeStr}`;
      }
    }
  }

  if (addedDateCache.size >= MAX_FORMAT_CACHE) addedDateCache.clear();
  addedDateCache.set(recentKey, formatted);
  return formatted;
};

const renderSourceBadge = (source: Track['source']) => {
  return (
    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide bg-white/75 dark:bg-white/10 text-[#334155] dark:text-white/70 border border-black/10 dark:border-white/10">
      {source === 'Master' ? 'MQA' : source}
    </span>
  );
};

const TrackRow = React.memo<TrackRowProps>(({
  track,
  index,
  isCurrent,
  isSelected,
  isPlaying,
  isBuffering,
  hideTrackNumber,
  isArtistView = false,
  isAlbumView = false,
  tracklistSortBy,
  isReorderable = false,
  isDragged = false,
  isDragOver = false,
  dropPosition = null,
  playLabel,
  pauseLabel,
  likeLabel,
  unlikeLabel,
  onRowClick,
  onDoubleClick,
  onPlayToggle,
  onToggleLike,
  onSelectArtist,
  onSelectAlbum,
  onOpenContextMenu,
  onRowMouseDown,
}) => {
  const dlStatus = useDownloadStore((s) => s.downloads[track.id] || IDLE_DOWNLOAD);

  const metaColumnText = useMemo(() => {
    if (tracklistSortBy === 'popularity') {
      return formatPopularity(track);
    }
    if (isArtistView || isAlbumView) {
      return formatUploadedDate(track) || '—';
    }
    return formatAddedDate(track);
  }, [
    track,
    tracklistSortBy,
    isArtistView,
    isAlbumView,
    track.views,
    track.playbackCount,
    track.releaseYear,
    track.releaseDate,
    track.dateAdded,
  ]);

  return (
    <div
      id={`track-row-${track.id}`}
      data-track-row-id={track.id}
      draggable={false}
      style={{ contain: 'layout style paint' }}
      onMouseDown={(e) => onRowMouseDown?.(e, track, index)}
      onClick={(e) => onRowClick(e, track, index)}
      onDoubleClick={() => onDoubleClick(track)}
      onContextMenu={(e) => onOpenContextMenu(e, track)}
      className={`group grid grid-cols-[36px_minmax(0,1fr)_120px] md:grid-cols-[36px_minmax(0,1fr)_minmax(120px,220px)_120px] lg:grid-cols-[36px_minmax(0,4fr)_minmax(140px,2.5fr)_140px_130px] items-center gap-3 px-3 h-[58px] rounded-xl text-xs transition-colors duration-100 relative border select-none ${
        isReorderable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      } ${
        isDragged ? 'opacity-40 scale-[0.99] border-dashed border-[#142347]/40 bg-[#142347]/5 dark:border-white/40 dark:bg-white/5' : ''
      } ${
        isDragOver && dropPosition === 'above'
          ? 'before:content-[""] before:absolute before:top-[-2px] before:left-2 before:right-2 before:h-[3px] before:bg-[#142347] dark:before:bg-white before:rounded-full before:z-30'
          : ''
      } ${
        isDragOver && dropPosition === 'below'
          ? 'after:content-[""] after:absolute after:bottom-[-2px] after:left-2 after:right-2 after:h-[3px] after:bg-[#142347] dark:after:bg-white after:rounded-full after:z-30'
          : ''
      } ${
        isSelected
          ? 'bg-black/[0.08] dark:bg-white/[0.14] border-black/20 dark:border-white/20'
          : !isDragged
          ? 'border-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
          : ''
      } ${
        isCurrent
          ? 'text-[#142347] dark:text-white font-semibold'
          : 'text-[#334155] dark:text-white/80'
      }`}
    >
      {/* 1. Track Number / Play Button Column */}
      <div className="w-9 shrink-0 flex items-center justify-center relative">
        <button
          draggable={false}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (isCurrent) {
              onPlayToggle();
            } else {
              onDoubleClick(track);
            }
          }}
          className={`w-7 h-7 rounded-full items-center justify-center text-[#142347] dark:text-white hover:scale-110 active:scale-95 transition-transform cursor-pointer ${
            isCurrent && isBuffering ? 'hidden' : 'hidden group-hover:flex'
          }`}
          title={isCurrent && isPlaying ? pauseLabel : playLabel}
        >
          {isCurrent && isPlaying ? (
            <Pause size={14} fill="currentColor" />
          ) : (
            <Play size={14} fill="currentColor" />
          )}
        </button>

        <div className={`items-center justify-center ${isCurrent && isBuffering ? 'flex' : 'flex group-hover:hidden'}`}>
          {isCurrent && isBuffering ? (
            <Loader2 size={14} className="animate-spin text-[#142347] dark:text-white" title="Loading audio..." />
          ) : isCurrent && isPlaying ? (
            <div className="flex items-end gap-0.5 h-3.5" title="Playing">
              <span className="w-0.5 bg-[#142347] dark:bg-white animate-[bounce_0.8s_infinite] h-full rounded-full" />
              <span className="w-0.5 bg-[#142347]/80 dark:bg-white/80 animate-[bounce_0.6s_infinite] h-2/3 rounded-full" />
              <span className="w-0.5 bg-[#142347]/90 dark:bg-white/90 animate-[bounce_1.0s_infinite] h-5/6 rounded-full" />
            </div>
          ) : (
            !hideTrackNumber && (
              <div className="flex items-center justify-center gap-0.5">
                {isReorderable && (
                  <GripVertical
                    size={12}
                    className="text-[#94A3B8] dark:text-white/40 group-hover:text-[#142347] dark:group-hover:text-white transition-colors shrink-0 -ml-1 mr-0.5"
                    title="Drag to reorder"
                  />
                )}
                <span
                  className={`text-xs ${
                    isCurrent ? 'text-[#142347] dark:text-white font-bold' : 'text-[#94A3B8] dark:text-white/70'
                  }`}
                >
                  {index + 1}
                </span>
              </div>
            )
          )}
        </div>
      </div>

      <div className="min-w-0 flex items-center gap-3">
        <PlaceholderArtwork
          icon={track.iconName}
          imageUrl={track.artworkUrl}
          source={track.source}
          sourceId={track.sourceId}
          gradientFrom={track.gradientFrom}
          gradientTo={track.gradientTo}
          size={42}
          rounded="rounded-lg"
          className="shrink-0 border border-white/80 dark:border-white/10"
        />
        <div className="flex flex-col min-w-0 flex-1">
          <span
            className={`text-sm truncate ${
              isCurrent ? 'font-bold text-[#142347] dark:text-white' : 'font-semibold text-[#142347] dark:text-white'
            }`}
          >
            {track.title}
          </span>
          <ArtistLinks
            artist={track.artist}
            artists={track.artists}
            source={track.source === 'SC' ? 'SC' : 'YT'}
            browseId={track.artistBrowseId}
            artistBrowseIds={track.artistBrowseIds}
            onSelectArtist={onSelectArtist}
            className="text-xs text-[#64748B] dark:text-white/80 truncate"
            artistClassName="cursor-pointer hover:underline hover:text-[#142347] dark:hover:text-white transition-colors"
          />
        </div>
      </div>

      <div className="hidden md:flex items-center gap-2 min-w-0">
        <span
          draggable={false}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (track.album && onSelectAlbum) {
              onSelectAlbum(track.albumBrowseId || undefined, track.album, track.artist, track.source === 'SC' ? 'SC' : 'YT');
            }
          }}
          className={`text-xs text-[#64748B] dark:text-white/80 truncate transition-colors ${
            track.album ? 'hover:text-[#142347] dark:hover:text-white hover:underline cursor-pointer' : ''
          }`}
          title={track.album ? `View album ${track.album}` : undefined}
        >
          {track.album || '—'}
        </span>
        <div className="shrink-0">{renderSourceBadge(track.source)}</div>
      </div>

      <div className="hidden lg:flex items-center text-xs text-[#64748B] dark:text-white/70 min-w-0 truncate">
        {metaColumnText}
      </div>

      <div className="flex items-center justify-end gap-1.5 pr-1 shrink-0 whitespace-nowrap">
        <button
          draggable={false}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleLike(track.id, track);
          }}
          className={`p-1 rounded-full transition-colors shrink-0 ${
            track.isLiked
              ? 'text-rose-500 hover:text-rose-600 opacity-100'
              : 'text-[#94A3B8] hover:text-[#142347] dark:hover:text-white opacity-0 group-hover:opacity-100'
          }`}
          title={track.isLiked ? unlikeLabel : likeLabel}
        >
          <Heart
            size={15}
            fill={track.isLiked ? 'currentColor' : 'none'}
          />
        </button>

        {/* Background download button */}
        {dlStatus.status === 'downloading' ? (
          <button
            draggable={false}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useDownloadStore.getState().pauseTrack(track.id);
            }}
            className="group/dl flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/[0.12] hover:bg-amber-500/20 text-[10px] font-semibold text-[#142347] dark:text-white hover:text-amber-500 transition-colors cursor-pointer shrink-0"
            title={`Downloading... ${Math.round(dlStatus.progress)}% (Click to pause)`}
          >
            <Loader2 size={12} className="animate-spin shrink-0 group-hover/dl:hidden" />
            <Pause size={12} className="hidden group-hover/dl:inline shrink-0" />
            <span className="tabular-nums">{Math.round(dlStatus.progress)}%</span>
          </button>
        ) : dlStatus.status === 'queued' ? (
          <button
            draggable={false}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useDownloadStore.getState().pauseTrack(track.id);
            }}
            className="p-1 rounded-full text-[#64748B] dark:text-white/70 hover:text-amber-500 transition-colors cursor-pointer shrink-0"
            title="Queued in download list (Click to pause)"
          >
            <Clock size={15} className="animate-pulse" />
          </button>
        ) : dlStatus.status === 'paused' ? (
          <button
            draggable={false}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useDownloadStore.getState().resumeTrack(track.id);
            }}
            className="p-1 rounded-full text-amber-500 hover:text-[#142347] dark:hover:text-white transition-colors cursor-pointer shrink-0"
            title="Download paused (Click to resume)"
          >
            <Pause size={15} />
          </button>
        ) : dlStatus.status === 'completed' ? (
          <button
            draggable={false}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useDownloadStore.getState().openDownloadedFile(track);
            }}
            className="p-1 rounded-full text-[#142347] dark:text-white hover:opacity-80 transition-colors cursor-pointer shrink-0"
            title="Downloaded (Click to show in folder)"
          >
            <Check size={15} strokeWidth={2.5} />
          </button>
        ) : (
          <button
            draggable={false}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useDownloadStore.getState().startDownload(track);
            }}
            className={`p-1 rounded-full transition-colors cursor-pointer shrink-0 ${
              dlStatus.status === 'error'
                ? 'text-rose-500 hover:text-rose-400 opacity-100'
                : 'text-[#94A3B8] hover:text-[#142347] dark:hover:text-white opacity-0 group-hover:opacity-100'
            }`}
            title={dlStatus.status === 'error' ? `Download error: ${dlStatus.error}. Click to retry` : 'Download track (MP3 320kbps)'}
          >
            <Download size={15} />
          </button>
        )}

        <span className="text-xs text-[#64748B] dark:text-white/80 w-9 text-right tabular-nums shrink-0">
          {track.duration}
        </span>

        <button
          draggable={false}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenContextMenu(e, track);
          }}
          className="p-1 rounded-full text-[#94A3B8] hover:text-[#142347] dark:hover:text-white transition-colors shrink-0 opacity-0 group-hover:opacity-100"
          title="More actions"
        >
          <MoreHorizontal size={15} />
        </button>
      </div>
    </div>
  );
});

export const DenseTrackTable: React.FC<DenseTrackTableProps> = ({
  tracks,
  activeTrackId,
  isPlaying,
  isLoading = false,
  hideTrackNumber = false,
  isArtistView = false,
  isAlbumView = false,
  playlist,
  hasMoreTracks = false,
  isLoadingMoreTracks = false,
  onLoadMoreTracks,
  onTrackSelect,
  onPlayToggle,
  onToggleLike,
  onSelectArtist,
  onSelectAlbum,
  scrollContainerRef,
}) => {
  const { t } = useTranslation();
  const playLabel = t.player.play;
  const pauseLabel = t.player.pause;
  const likeLabel = t.player.like;
  const unlikeLabel = t.player.unlike;
  const selectedPlaylistId = useLibraryStore((s) => s.selectedPlaylistId);
  const viewingPlaylist = useLibraryStore((s) => s.viewingPlaylist);
  const playlists = useLibraryStore((s) => s.playlists);
  const tracklistSortBy = useLibraryStore((s) => s.tracklistSortBy);
  const reorderCurrentPlaylistTracks = useLibraryStore((s) => s.reorderCurrentPlaylistTracks);
  const removeTrackFromPlaylist = useLibraryStore((s) => s.removeTrackFromPlaylist);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const checkStatus = useDownloadStore((s) => s.checkStatus);

  const activePlaylist = playlist || viewingPlaylist || playlists.find((p) => p.id === selectedPlaylistId);
  const isAlbum = Boolean(
    isAlbumView ||
    playlist?.type === 'Album' ||
    viewingPlaylist?.type === 'Album' ||
    activePlaylist?.type === 'Album'
  );
  const isArtist = Boolean(
    isArtistView ||
    playlist?.type === 'Artist' ||
    viewingPlaylist?.type === 'Artist' ||
    activePlaylist?.type === 'Artist'
  );
  const isReorderable = Boolean((isUserPlaylist(activePlaylist) || activePlaylist?.id === 'view-my-wave') && tracklistSortBy === 'custom' && !isLoading);

  const tableRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const fallbackScrollElRef = useRef<HTMLElement | null>(null);
  const checkedTrackIdsRef = useRef<Set<string>>(new Set());
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(
    () => scrollContainerRef?.current ?? null
  );
  const [scrollMargin, setScrollMargin] = useState<number>(0);

  const isDraggingRef = useRef<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [draggedTrackIds, setDraggedTrackIds] = useState<Set<string>>(new Set());
  const draggedTrackIdsRef = useRef<Set<string>>(new Set());
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null);
  const dragOverTrackIdRef = useRef<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'above' | 'below' | null>(null);
  const dropPositionRef = useRef<'above' | 'below' | null>(null);
  const [leadTrack, setLeadTrack] = useState<Track | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);

  const dragPendingRef = useRef<{
    startX: number;
    startY: number;
    track: Track;
    index: number;
    didDrag: boolean;
  } | null>(null);

  const justDraggedRef = useRef<boolean>(false);
  const autoScrollSpeedRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);

  const tracksRef = useRef<Track[]>(tracks);
  tracksRef.current = tracks;

  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(new Set());
  const selectedTrackIdsRef = useRef<Set<string>>(new Set());
  selectedTrackIdsRef.current = selectedTrackIds;

  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const lastSelectedIdRef = useRef<string | null>(null);
  lastSelectedIdRef.current = lastSelectedId;

  const selectedPlaylistIdRef = useRef(selectedPlaylistId);
  selectedPlaylistIdRef.current = selectedPlaylistId;
  const isReorderableRef = useRef(isReorderable);
  isReorderableRef.current = isReorderable;
  const onTrackSelectRef = useRef(onTrackSelect);
  onTrackSelectRef.current = onTrackSelect;

  const resolveScrollElement = useCallback((): HTMLElement | null => {
    if (scrollContainerRef?.current) {
      fallbackScrollElRef.current = scrollContainerRef.current;
      return scrollContainerRef.current;
    }
    if (fallbackScrollElRef.current && fallbackScrollElRef.current.isConnected) {
      return fallbackScrollElRef.current;
    }
    const found =
      (tableRef.current?.closest('.overflow-y-auto') as HTMLElement | null) ||
      (document.querySelector('.overflow-y-auto') as HTMLElement | null);
    fallbackScrollElRef.current = found;
    return found;
  }, [scrollContainerRef]);

  useLayoutEffect(() => {
    const scrollEl = resolveScrollElement();
    setScrollElement((prev) => (prev === scrollEl ? prev : scrollEl));

    const updateMargin = () => {
      const currentScrollEl = resolveScrollElement();
      const listEl = listContainerRef.current;
      if (!currentScrollEl || !listEl) return;
      const scrollRect = currentScrollEl.getBoundingClientRect();
      const listRect = listEl.getBoundingClientRect();
      const nextMargin = Math.max(0, Math.round(listRect.top - scrollRect.top + currentScrollEl.scrollTop));
      setScrollMargin((prev) => (prev === nextMargin ? prev : nextMargin));
    };

    updateMargin();

    if (!scrollEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateMargin);
    // Observe the hero header sibling and scroll container only (never tableRef, whose height changes with tracks.length)
    const headerSibling = (
      tableRef.current?.previousElementSibling ||
      tableRef.current?.parentElement?.previousElementSibling
    ) as HTMLElement | null;
    if (headerSibling) ro.observe(headerSibling);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [isLoading, isArtist, isAlbum, selectedPlaylistId, resolveScrollElement]);

  const rowVirtualizer = useVirtualizer({
    count: !isLoading ? tracks.length : 0,
    getScrollElement: () => scrollContainerRef?.current ?? scrollElement,
    estimateSize: () => 62,
    overscan: 6,
    scrollMargin,
  });

  const getScrollContainer = useCallback((): HTMLElement | null => {
    return resolveScrollElement();
  }, [resolveScrollElement]);

  const updateDropTarget = useCallback((clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY);
    const rowEl = el?.closest('[data-track-row-id]') as HTMLElement | null;
    if (rowEl) {
      const targetTrackId = rowEl.getAttribute('data-track-row-id');
      if (targetTrackId && !draggedTrackIdsRef.current.has(targetTrackId)) {
        const rect = rowEl.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        const pos: 'above' | 'below' = clientY < midY ? 'above' : 'below';

        if (dragOverTrackIdRef.current !== targetTrackId || dropPositionRef.current !== pos) {
          dragOverTrackIdRef.current = targetTrackId;
          dropPositionRef.current = pos;
          setDragOverTrackId(targetTrackId);
          setDropPosition(pos);
        }
        return;
      }
    } else if (tableRef.current?.contains(el)) {
      const firstRow = tableRef.current.querySelector('[data-track-row-id]') as HTMLElement | null;
      if (firstRow) {
        const firstRect = firstRow.getBoundingClientRect();
        if (clientY < firstRect.top) {
          const firstId = firstRow.getAttribute('data-track-row-id');
          if (firstId && !draggedTrackIdsRef.current.has(firstId)) {
            if (dragOverTrackIdRef.current !== firstId || dropPositionRef.current !== 'above') {
              dragOverTrackIdRef.current = firstId;
              dropPositionRef.current = 'above';
              setDragOverTrackId(firstId);
              setDropPosition('above');
            }
            return;
          }
        }
      }
    }

    if (dragOverTrackIdRef.current !== null) {
      dragOverTrackIdRef.current = null;
      dropPositionRef.current = null;
      setDragOverTrackId(null);
      setDropPosition(null);
    }
  }, []);

  const startAutoScrollLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    let lastNow = 0;
    let scrollRemainder = 0;
    const loop = (now: number) => {
      if (!isDraggingRef.current) {
        rafIdRef.current = null;
        return;
      }
      const dt = lastNow > 0 ? Math.min(Math.max((now - lastNow) / 1000, 0.001), 0.1) : 1 / 60;
      lastNow = now;
      if (autoScrollSpeedRef.current !== 0) {
        const scrollContainer = getScrollContainer();
        if (scrollContainer) {
          scrollRemainder += autoScrollSpeedRef.current * (dt * 60);
          const step = Math.trunc(scrollRemainder);
          if (step !== 0) {
            scrollRemainder -= step;
            scrollContainer.scrollTop += step;
          }
          if (lastMousePosRef.current) {
            updateDropTarget(lastMousePosRef.current.x, lastMousePosRef.current.y);
          }
        }
      }
      rafIdRef.current = requestAnimationFrame(loop);
    };
    rafIdRef.current = requestAnimationFrame(loop);
  }, [getScrollContainer, updateDropTarget]);

  const stopAutoScrollLoop = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    autoScrollSpeedRef.current = 0;
  }, []);

  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => {
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };

      if (dragPendingRef.current && !isDraggingRef.current) {
        const dist = Math.hypot(
          e.clientX - dragPendingRef.current.startX,
          e.clientY - dragPendingRef.current.startY
        );
        if (dist >= 5) {
          dragPendingRef.current.didDrag = true;
          isDraggingRef.current = true;
          setIsDragging(true);

          const curTrack = dragPendingRef.current.track;
          let idsToDrag: string[] = [];
          if (selectedTrackIdsRef.current.has(curTrack.id)) {
            idsToDrag = tracksRef.current.filter((t) => selectedTrackIdsRef.current.has(t.id)).map((t) => t.id);
          } else {
            idsToDrag = [curTrack.id];
            setSelectedTrackIds(new Set([curTrack.id]));
            setLastSelectedId(curTrack.id);
          }

          const idsSet = new Set(idsToDrag);
          draggedTrackIdsRef.current = idsSet;
          setDraggedTrackIds(idsSet);
          setLeadTrack(curTrack);

          document.body.style.cursor = 'grabbing';
          document.body.style.userSelect = 'none';

          startAutoScrollLoop();
        }
      }

      if (isDraggingRef.current) {
        setGhostPos({ x: e.clientX + 14, y: e.clientY + 14 });

        const scrollContainer = getScrollContainer();
        if (scrollContainer) {
          const rect = scrollContainer.getBoundingClientRect();
          const topDist = e.clientY - rect.top;
          const bottomDist = rect.bottom - e.clientY;
          const edgeThreshold = 60;

          if (topDist >= 0 && topDist < edgeThreshold) {
            const factor = (edgeThreshold - topDist) / edgeThreshold;
            autoScrollSpeedRef.current = -Math.round(4 + factor * 14);
          } else if (bottomDist >= 0 && bottomDist < edgeThreshold) {
            const factor = (edgeThreshold - bottomDist) / edgeThreshold;
            autoScrollSpeedRef.current = Math.round(4 + factor * 14);
          } else {
            autoScrollSpeedRef.current = 0;
          }
        }

        updateDropTarget(e.clientX, e.clientY);
      }
    };

    const handleGlobalWheel = (e: WheelEvent) => {
      if (!isDraggingRef.current) return;
      const scrollContainer = getScrollContainer();
      if (scrollContainer) {
        scrollContainer.scrollTop += e.deltaY;
        updateDropTarget(e.clientX, e.clientY);
      }
    };

    const handleGlobalMouseUp = () => {
      stopAutoScrollLoop();

      if (isDraggingRef.current) {
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 80);

        const dropTarget = dragOverTrackIdRef.current;
        const pos = dropPositionRef.current;
        const ids = tracksRef.current.filter((t) => draggedTrackIdsRef.current.has(t.id)).map((t) => t.id);

        if (dropTarget && pos && ids.length > 0 && !draggedTrackIdsRef.current.has(dropTarget)) {
          reorderCurrentPlaylistTracks(ids, dropTarget, pos);
        }

        isDraggingRef.current = false;
        draggedTrackIdsRef.current = new Set();
        dragOverTrackIdRef.current = null;
        dropPositionRef.current = null;
        setIsDragging(false);
        setDraggedTrackIds(new Set());
        setDragOverTrackId(null);
        setDropPosition(null);
        setLeadTrack(null);
        setGhostPos(null);

        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }

      dragPendingRef.current = null;
    };

    const handleWindowBlur = () => {
      if (isDraggingRef.current) {
        stopAutoScrollLoop();
        isDraggingRef.current = false;
        draggedTrackIdsRef.current = new Set();
        dragOverTrackIdRef.current = null;
        dropPositionRef.current = null;
        setIsDragging(false);
        setDraggedTrackIds(new Set());
        setDragOverTrackId(null);
        setDropPosition(null);
        setLeadTrack(null);
        setGhostPos(null);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        dragPendingRef.current = null;
      }
    };

    window.addEventListener('mousemove', handleGlobalMouseMove);
    window.addEventListener('mouseup', handleGlobalMouseUp);
    window.addEventListener('wheel', handleGlobalWheel, { passive: true });
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('wheel', handleGlobalWheel);
      window.removeEventListener('blur', handleWindowBlur);
      stopAutoScrollLoop();
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [getScrollContainer, updateDropTarget, startAutoScrollLoop, stopAutoScrollLoop, reorderCurrentPlaylistTracks]);

  useEffect(() => {
    if (!tracks || tracks.length === 0) return;
    const unchecked: Track[] = [];
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (t?.id && !checkedTrackIdsRef.current.has(t.id)) {
        unchecked.push(t);
      }
    }
    if (unchecked.length === 0) return;

    const timer = setTimeout(() => {
      if (checkedTrackIdsRef.current.size + unchecked.length > 5000) {
        checkedTrackIdsRef.current.clear();
      }
      for (let i = 0; i < unchecked.length; i++) {
        checkedTrackIdsRef.current.add(unchecked[i].id);
      }
      void checkStatus(unchecked);
    }, 60);

    return () => clearTimeout(timer);
  }, [tracks, checkStatus]);

  const clearSelection = useCallback(() => {
    setSelectedTrackIds(new Set());
    setLastSelectedId(null);
  }, []);

  // Clear selection when navigating to another playlist
  useEffect(() => {
    clearSelection();
  }, [selectedPlaylistId, clearSelection]);

  // Click outside listener to clear row selection when clicking empty space
  useEffect(() => {
    const handleGlobalMouseDown = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[id^="track-row-"]') ||
        target?.closest('#track-context-menu') ||
        target?.closest('.track-context-menu')
      ) {
        return;
      }
      clearSelection();
    };
    window.addEventListener('mousedown', handleGlobalMouseDown);
    return () => window.removeEventListener('mousedown', handleGlobalMouseDown);
  }, [clearSelection]);

  // Cmd/Ctrl + A to select all tracks in current table, Escape to clear selection
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isDraggingRef.current) {
          stopAutoScrollLoop();
          isDraggingRef.current = false;
          draggedTrackIdsRef.current = new Set();
          dragOverTrackIdRef.current = null;
          dropPositionRef.current = null;
          setIsDragging(false);
          setDraggedTrackIds(new Set());
          setDragOverTrackId(null);
          setDropPosition(null);
          setLeadTrack(null);
          setGhostPos(null);
          document.body.style.cursor = '';
          document.body.style.userSelect = '';
          dragPendingRef.current = null;
          return;
        }
        clearSelection();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.code === 'KeyA' || e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'ф')
      ) {
        const activeEl = document.activeElement;
        if (
          activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            (activeEl as HTMLElement).isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        const currentTracks = tracksRef.current;
        if (currentTracks && currentTracks.length > 0) {
          setSelectedTrackIds(new Set(currentTracks.map((t) => t.id)));
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const activeEl = document.activeElement;
        if (
          activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            (activeEl as HTMLElement).isContentEditable)
        ) {
          return;
        }
        const effectivePlaylistId = selectedPlaylistId || activePlaylist?.id;
        const canDeleteFromPl =
          effectivePlaylistId === 'view-my-wave' ||
          (effectivePlaylistId &&
            effectivePlaylistId !== 'pl-liked' &&
            effectivePlaylistId !== 'home' &&
            !effectivePlaylistId.startsWith('artist-') &&
            !effectivePlaylistId.startsWith('album-') &&
            !effectivePlaylistId.startsWith('mix-'));

        if (canDeleteFromPl && effectivePlaylistId) {
          const selected = Array.from(selectedTrackIdsRef.current) as string[];
          if (selected.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            selected.forEach((id) => removeTrackFromPlaylist(effectivePlaylistId, id));
            clearSelection();
            if (effectivePlaylistId === 'view-my-wave') {
              useToastStore.getState().info(
                t.wave?.title || 'Моя волна',
                selected.length > 1
                  ? `Удалено ${selected.length} треков`
                  : t.wave?.removeFromWave || 'Трек удален из Моей волны'
              );
            } else {
              useToastStore.getState().info(
                'Removed',
                `Removed ${selected.length} tracks from playlist.`
              );
            }
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [clearSelection, stopAutoScrollLoop, selectedPlaylistId, activePlaylist, removeTrackFromPlaylist, t]);

  const handleContainerClick = (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('[id^="track-row-"]') ||
      target?.closest('#track-context-menu') ||
      target?.closest('button') ||
      target?.closest('input')
    ) {
      return;
    }
    clearSelection();
  };

  const handleRowMouseDown = useCallback((e: React.MouseEvent, track: Track, index: number) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('button') ||
      target?.closest('a') ||
      target?.closest('input') ||
      target?.closest('.track-action-btn')
    ) {
      return;
    }

    if (!isReorderableRef.current) return;

    dragPendingRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      track,
      index,
      didDrag: false,
    };
  }, []);

  const handleRowClick = useCallback((e: React.MouseEvent, track: Track, index: number) => {
    if (justDraggedRef.current) return;

    if (e.metaKey || e.ctrlKey) {
      // Toggle selection
      setSelectedTrackIds((prev) => {
        const next = new Set(prev);
        if (next.has(track.id)) {
          next.delete(track.id);
        } else {
          next.add(track.id);
        }
        return next;
      });
      setLastSelectedId(track.id);
    } else if (e.shiftKey && lastSelectedIdRef.current) {
      // Range selection
      const currentTracks = tracksRef.current;
      const lastIndex = currentTracks.findIndex((t) => t.id === lastSelectedIdRef.current);
      if (lastIndex !== -1) {
        const start = Math.min(lastIndex, index);
        const end = Math.max(lastIndex, index);
        const next = new Set(selectedTrackIdsRef.current);
        for (let i = start; i <= end; i++) {
          next.add(currentTracks[i].id);
        }
        setSelectedTrackIds(next);
      } else {
        setSelectedTrackIds(new Set([track.id]));
        setLastSelectedId(track.id);
      }
    } else {
      // Single selection (does NOT start playback)
      setSelectedTrackIds(new Set([track.id]));
      setLastSelectedId(track.id);
    }
  }, []);

  const handleDoubleClick = useCallback((track: Track) => {
    onTrackSelectRef.current(track, tracksRef.current);
  }, []);

  const handleOpenContextMenu = useCallback((e: React.MouseEvent, track: Track) => {
    e.preventDefault();
    e.stopPropagation();
    let x = e.clientX;
    let y = e.clientY;

    const target = e.currentTarget as HTMLElement | null;
    if (target && target.tagName.toLowerCase() === 'button') {
      const rect = target.getBoundingClientRect();
      x = rect.right - 240;
      y = rect.bottom + 6;
    }

    const sel = selectedTrackIdsRef.current;
    const plId = selectedPlaylistIdRef.current;
    if (sel.has(track.id) && sel.size > 1) {
      // Multi-track context menu
      const selected = tracksRef.current.filter((t) => sel.has(t.id));
      useContextMenuStore.getState().openTrackMenu(track, x, y, plId, selected);
    } else {
      // Single track context menu
      setSelectedTrackIds(new Set([track.id]));
      setLastSelectedId(track.id);
      useContextMenuStore.getState().openTrackMenu(track, x, y, plId, [track]);
    }
  }, []);

  return (
    <div
      ref={tableRef}
      id="dense-track-table"
      onClick={handleContainerClick}
      className="w-full px-6 py-2 select-none"
    >
      <div className="grid grid-cols-[36px_minmax(0,1fr)_120px] md:grid-cols-[36px_minmax(0,1fr)_minmax(120px,220px)_120px] lg:grid-cols-[36px_minmax(0,4fr)_minmax(140px,2.5fr)_140px_130px] items-center gap-3 px-3 py-2 border-b border-black/[0.05] dark:border-white/[0.08] text-[11px] font-bold text-[#94A3B8] dark:text-white/70 uppercase tracking-wider">
        <div className="w-9 shrink-0 flex items-center justify-center">
          {hideTrackNumber ? '' : (t.table.trackNumber || '#')}
        </div>
        <div className="min-w-0 flex items-center">{t.table.title}</div>
        <div className="hidden md:flex items-center min-w-0">{t.table.album}</div>
        <div className="hidden lg:flex items-center min-w-0">
          {tracklistSortBy === 'popularity'
            ? t.table.popularity
            : (isArtist || isAlbum)
            ? t.table.year
            : t.table.dateAdded}
        </div>
        <div className="flex items-center justify-end pr-1 text-right">
          <span className="w-9 flex justify-end mr-6" title={t.table.duration}>
            <Clock size={14} />
          </span>
        </div>
      </div>

      <div ref={listContainerRef} className="mt-1.5">
        {isLoading ? (
          <div className="py-20 px-4 flex flex-col items-center justify-center text-center animate-in fade-in duration-200">
            <div className="w-12 h-12 rounded-2xl bg-black/[0.05] dark:bg-white/10 border border-black/10 dark:border-white/15 flex items-center justify-center text-[#142347] dark:text-white mb-3 shadow-xs">
              <Loader2 size={24} className="animate-spin" />
            </div>
            <h4 className="text-sm font-bold text-[#142347] dark:text-white mb-0.5">Loading tracks...</h4>
            <p className="text-xs text-[#64748B] dark:text-white/70">Fetching songs and metadata</p>
          </div>
        ) : tracks.length === 0 ? (
          <div className="py-16 px-4 flex flex-col items-center justify-center text-center">
            <div className="w-16 h-16 rounded-2xl bg-white/40 dark:bg-white/10 border border-white/80 dark:border-white/15 flex items-center justify-center text-[#64748B] dark:text-white/70 mb-3 shadow-xs">
              <Clock size={28} className="opacity-80" />
            </div>
            <h4 className="text-base font-bold text-[#142347] dark:text-white mb-1">No songs in this collection</h4>
            <p className="text-xs text-[#64748B] dark:text-white/70 max-w-sm leading-relaxed">
              Use the top search bar to find and add ad-free songs from YouTube Music & SoundCloud, or import an Otofy share code.
            </p>
          </div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const track = tracks[virtualRow.index];
              if (!track) return null;
              const isCurrent = track.id === activeTrackId;
              return (
                <div
                  key={track.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${virtualRow.size}px`,
                    transform: `translate3d(0, ${virtualRow.start - rowVirtualizer.options.scrollMargin}px, 0)`,
                  }}
                >
                  <TrackRow
                    track={track}
                    index={virtualRow.index}
                    isCurrent={isCurrent}
                    isSelected={selectedTrackIds.has(track.id)}
                    isPlaying={isCurrent ? isPlaying : false}
                    isBuffering={isCurrent ? isBuffering : false}
                    hideTrackNumber={hideTrackNumber}
                    isArtistView={isArtist}
                    isAlbumView={isAlbum}
                    tracklistSortBy={tracklistSortBy}
                    isReorderable={isReorderable}
                    isDragged={draggedTrackIds.has(track.id)}
                    isDragOver={dragOverTrackId === track.id}
                    dropPosition={dragOverTrackId === track.id ? dropPosition : null}
                    playLabel={playLabel}
                    pauseLabel={pauseLabel}
                    likeLabel={likeLabel}
                    unlikeLabel={unlikeLabel}
                    onRowMouseDown={handleRowMouseDown}
                    onRowClick={handleRowClick}
                    onDoubleClick={handleDoubleClick}
                    onPlayToggle={onPlayToggle}
                    onToggleLike={onToggleLike}
                    onSelectArtist={onSelectArtist}
                    onSelectAlbum={onSelectAlbum}
                    onOpenContextMenu={handleOpenContextMenu}
                  />
                </div>
              );
            })}
          </div>
        )}

        {hasMoreTracks && (
          <div className="flex justify-center py-6">
            <button
              onClick={onLoadMoreTracks}
              disabled={isLoadingMoreTracks}
              className="flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-bold transition-all cursor-pointer bg-white/80 dark:bg-white/[0.08] hover:bg-white/95 dark:hover:bg-white/[0.14] text-[#142347] dark:text-white border border-white/90 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_1.5px_#FFFFFF] dark:shadow-none hover:shadow-md active:scale-95 disabled:opacity-50"
            >
              {isLoadingMoreTracks ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Loading remaining tracks...</span>
                </>
              ) : (
                <>
                  <ChevronDown size={14} strokeWidth={2.5} />
                  <span>Show more tracks</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {typeof document !== 'undefined' && isDragging && ghostPos && leadTrack && createPortal(
        <div
          style={{
            position: 'fixed',
            left: ghostPos.x,
            top: ghostPos.y,
            pointerEvents: 'none',
            zIndex: 999999,
            transform: 'translate3d(0, 0, 0)',
          }}
          className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-bold shadow-2xl border select-none bg-[#142347] text-white border-slate-700/50 shadow-slate-950/40 dark:bg-black dark:text-white dark:border-white/20 dark:shadow-[0_10px_25px_rgba(0,0,0,0.9)] animate-in fade-in zoom-in-95 duration-100"
        >
          <GripVertical size={13} className="text-white/60 shrink-0 -ml-1" />
          <span className="max-w-[200px] truncate">{leadTrack.title}</span>
          {draggedTrackIds.size > 1 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/20 dark:bg-white/20 text-white font-mono shrink-0">
              +{draggedTrackIds.size - 1}
            </span>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};
