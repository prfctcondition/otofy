import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { CoverImage } from './CoverImage';
import { Play, Pause, Plus, Search, Check, User, ExternalLink, Sparkles, ListMusic, Loader2 } from 'lucide-react';
import { useSearchStore } from '../store/searchStore';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { ArtistLinks } from './ArtistLinks';
import { TrackContextMenu } from './TrackContextMenu';
import { useTranslation } from '../i18n';
import type { SearchResult, SearchPlaylistResult, Track } from '../types';

interface SearchResultsOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenArtist?: (artistName: string, source?: 'YT' | 'SC', browseId?: string) => void;
}

export const SearchResultsOverlay: React.FC<SearchResultsOverlayProps> = ({
  isOpen,
  onClose,
  onOpenArtist,
}) => {
  const { t } = useTranslation();
  const {
    query,
    results,
    playlistResults,
    playlistCard,
    resolvedType,
    contentType,
    setContentType,
    artistCard,
    isSearching,
    hasSearched,
    sourceFilter,
    setSourceFilter,
    filterMode,
    setFilterMode,
  } = useSearchStore();

  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const currentTrack = usePlayerStore((state) => state.activeTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const [activeSearchPlaylistId, setActiveSearchPlaylistId] = React.useState<string | null>(null);
  const playlistTracksCacheRef = useRef<Map<string, Track[]>>(new Map());
  const addTrackToPlaylist = useLibraryStore((state) => state.addTrackToPlaylist);
  const playlists = useLibraryStore((state) => state.playlists);
  const toggleLike = useLibraryStore((state) => state.toggleLike);
  const createPlaylist = useLibraryStore((state) => state.createPlaylist);
  const selectedPlaylistId = useLibraryStore((state) => state.selectedPlaylistId);
  const [addedIds, setAddedIds] = React.useState<Record<string, boolean>>({});
  const [loadingPlaylistId, setLoadingPlaylistId] = React.useState<string | null>(null);
  const [contextMenu, setContextMenu] = React.useState<{ track: Track; x: number; y: number } | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        onClose();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('#track-context-menu')) return;
      if (overlayRef.current && !overlayRef.current.contains(target as Node)) {
        setContextMenu(null);
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onClose, contextMenu]);

  if (!isOpen) return null;

  const currentQuery = (query || '').trim();
  const isUrlQuery =
    /^(https?:\/\/)?(www\.|m\.|on\.)?(music\.youtube\.com|youtube\.com|youtu\.be|soundcloud\.com|open\.spotify\.com)(?:\/|\?|$)/i.test(
      currentQuery
    );
  const hasEntities =
    Boolean(playlistCard) ||
    (contentType === 'tracks' && (results.length > 0 || Boolean(artistCard))) ||
    (contentType === 'playlists' && playlistResults.length > 0);

  // Compact 1-row resolving pill when a music URL is pasted and not yet resolved
  if (isUrlQuery && isSearching && !hasEntities) {
    return (
      <div
        ref={overlayRef}
        className="absolute top-16 left-4 right-4 md:left-64 md:right-64 z-50 flex justify-center pointer-events-none select-none"
      >
        <div className="pointer-events-auto inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-white dark:bg-[#0C0C10] border border-black/10 dark:border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.22)] text-xs font-bold text-[#142347] dark:text-white animate-in fade-in zoom-in-95 duration-150">
          <Loader2 size={15} className="animate-spin text-[#142347] dark:text-white shrink-0" />
          <span>{t.searchOverlay.resolvingLink}</span>
        </div>
      </div>
    );
  }

  const resultToTrack = (result: SearchResult): Track => {
    return {
      id: `online-${result.source}-${result.sourceId || result.id}`,
      number: 1,
      title: result.title,
      artist: result.artist,
      artists: result.artists,
      album: result.album || (result.source === 'YT' ? 'YouTube Music' : 'SoundCloud'),
      duration: result.duration,
      durationSec: result.durationSec,
      dateAdded: result.releaseDate && !isNaN(Date.parse(result.releaseDate)) ? new Date(result.releaseDate).toISOString() : new Date().toISOString(),
      releaseDate: result.releaseDate,
      releaseYear: result.releaseYear,
      artistBrowseId: result.artistBrowseId,
      artistBrowseIds: result.artistBrowseIds,
      artistUrl: result.artistUrl,
      albumBrowseId: result.albumBrowseId,
      externalUrl: result.externalUrl,
      views: result.views,
      playbackCount: result.playbackCount,
      source: result.source,
      sourceLabel: result.sourceLabel,
      sourceId: result.sourceId,
      artworkUrl: result.artworkUrl,
      iconName: 'music',
      gradientFrom: result.source === 'YT' ? '#DC2626' : '#EA580C',
      gradientTo: '#142347',
      isLiked: false,
    };
  };

  const handlePlay = (result: SearchResult) => {
    const track = resultToTrack(result);
    // Playing a standalone search track detaches from any previously active playlist context
    usePlayerStore.getState().setActiveQueueContextId(null);
    playTrack(track, [track]);
    onClose();
  };

  const handleAdd = async (result: SearchResult, e: React.MouseEvent) => {
    e.stopPropagation();
    const track = resultToTrack(result);
    await addTrackToPlaylist(selectedPlaylistId || 'pl-liked', track);
    setAddedIds((prev) => ({ ...prev, [result.id]: true }));
    setTimeout(() => {
      setAddedIds((prev) => ({ ...prev, [result.id]: false }));
    }, 1800);
  };

  const handleArtistClick = (artistName: string, e: React.MouseEvent, source?: 'YT' | 'SC', browseId?: string) => {
    e.stopPropagation();
    if (onOpenArtist) {
      onOpenArtist(artistName, source, browseId);
      onClose();
    }
  };

  const isSearchPlaylistActive = (playlistId: string): boolean => {
    if (!currentTrack) return false;
    const cached = playlistTracksCacheRef.current.get(playlistId);
    if (cached && cached.length > 0) {
      return cached.some(
        (tr) =>
          tr.id === currentTrack.id ||
          (Boolean(tr.sourceId) && Boolean(currentTrack.sourceId) && tr.sourceId === currentTrack.sourceId)
      );
    }
    return activeSearchPlaylistId === playlistId;
  };

  const handlePlaylistClick = async (playlist: SearchPlaylistResult, autoPlay = false) => {
    // If user clicked Play/Pause on a playlist that is already active, just toggle play/pause without navigating
    if (autoPlay && isSearchPlaylistActive(playlist.id)) {
      togglePlay();
      return;
    }

    setLoadingPlaylistId(playlist.id);
    try {
      let tracks = playlistTracksCacheRef.current.get(playlist.id) || [];
      if (tracks.length === 0 && window.electronAPI?.getPlaylistTracks) {
        const resp = await window.electronAPI.getPlaylistTracks({ id: playlist.id, source: playlist.source });
        if (resp && Array.isArray(resp.tracks)) {
          tracks = resp.tracks.map((t: any, i: number) => ({
            id: `online-${playlist.source}-${t.sourceId || t.id}`,
            number: i + 1,
            title: t.title,
            artist: t.artist,
            artists: t.artists,
            album: t.album || playlist.title,
            duration: t.duration || '0:00',
            durationSec: t.durationSec || 0,
            dateAdded: t.releaseDate && !isNaN(Date.parse(t.releaseDate)) ? new Date(t.releaseDate).toISOString() : new Date().toISOString(),
            releaseDate: t.releaseDate,
            releaseYear: t.releaseYear,
            artistBrowseId: t.artistBrowseId,
            artistBrowseIds: t.artistBrowseIds,
            albumBrowseId: t.albumBrowseId,
            externalUrl: t.externalUrl,
            source: playlist.source,
            sourceLabel: playlist.sourceLabel,
            sourceId: t.sourceId || t.id,
            artworkUrl: t.artworkUrl || playlist.artworkUrl,
            iconName: 'music',
            gradientFrom: playlist.source === 'YT' ? '#DC2626' : '#EA580C',
            gradientTo: '#142347',
            isLiked: false,
          }));
          if (tracks.length > 0) {
            playlistTracksCacheRef.current.set(playlist.id, tracks);
          }
        }
      }

      if (autoPlay) {
        if (tracks.length > 0) {
          setActiveSearchPlaylistId(playlist.id);
          void playTrack(tracks[0], tracks, 'playlist');
        }
        return;
      }

      useLibraryStore.getState().setCustomPlaylistView(playlist.title, tracks, {
        creator: playlist.creator,
        artworkUrl: playlist.artworkUrl,
        songCount: tracks.length,
        gradientFrom: playlist.source === 'YT' ? '#DC2626' : '#EA580C',
        gradientTo: '#142347',
        description: `${playlist.sourceLabel} • ${playlist.creator}`,
      });

      onClose();
    } catch (err) {
      console.error('[Search] Failed to load playlist tracks:', err);
    } finally {
      setLoadingPlaylistId(null);
    }
  };

  const handleOpenResolvedPlaylist = async (playlist: SearchPlaylistResult) => {
    if (results.length > 0) {
      const tracks: Track[] = results.map((r, i) => ({
        ...resultToTrack(r),
        number: i + 1,
        album: r.album || playlist.title,
      }));
      useLibraryStore.getState().setCustomPlaylistView(playlist.title, tracks, {
        creator: playlist.creator,
        artworkUrl: playlist.artworkUrl || tracks[0]?.artworkUrl,
        songCount: tracks.length,
        gradientFrom: playlist.source === 'YT' ? '#DC2626' : '#EA580C',
        gradientTo: '#142347',
        description: `${playlist.sourceLabel} • ${playlist.creator}`,
      });
      onClose();
      return;
    }
    await handlePlaylistClick(playlist);
  };

  const handlePlayResolvedPlaylist = async (playlist: SearchPlaylistResult, e: React.MouseEvent) => {
    e.stopPropagation();
    if (results.length > 0) {
      const tracks: Track[] = results.map((r, i) => ({
        ...resultToTrack(r),
        number: i + 1,
        album: r.album || playlist.title,
      }));
      playTrack(tracks[0], tracks, 'playlist');
      onClose();
      return;
    }
    await handlePlaylistClick(playlist, true);
  };

  const isEmpty =
    !isSearching &&
    hasSearched &&
    !artistCard &&
    !playlistCard &&
    ((contentType === 'tracks' && results.length === 0) ||
      (contentType === 'playlists' && playlistResults.length === 0));

  return (
    <div
      ref={overlayRef}
      className="absolute top-16 left-4 right-4 md:left-64 md:right-64 z-50 max-h-[520px] overflow-y-auto rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.3)] p-3.5 bg-white dark:bg-[#0C0C10] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white animate-in fade-in zoom-in-95 duration-150 select-none custom-scrollbar"
    >
      {/* Subtle top loading bar when refreshing results while preserving list */}
      {isSearching && hasEntities && (
        <div className="h-0.5 w-full bg-black/[0.06] dark:bg-white/10 rounded-full overflow-hidden mb-2">
          <div className="h-full w-1/3 bg-[#142347] dark:bg-white rounded-full animate-pulse" />
        </div>
      )}

      {/* Header with Type, Source & Clean/Raw Filters */}
      <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-bold text-[#475569] dark:text-white/70 uppercase tracking-wider border-b border-black/[0.06] dark:border-white/[0.08] mb-2 gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {/* Content Type: Tracks vs Playlists */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-black/[0.05] dark:bg-white/10 border border-black/[0.05] dark:border-white/10 text-[10px] font-bold">
            <button
              onClick={() => setContentType('tracks')}
              className={`px-2.5 py-0.5 rounded-md uppercase font-bold tracking-tight transition-all cursor-pointer ${
                contentType === 'tracks'
                  ? 'bg-[#142347] dark:bg-white text-white dark:text-black shadow-xs'
                  : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white'
              }`}
            >
              {t.searchOverlay.tracks}
            </button>
            <button
              onClick={() => setContentType('playlists')}
              className={`px-2.5 py-0.5 rounded-md uppercase font-bold tracking-tight transition-all cursor-pointer ${
                contentType === 'playlists'
                  ? 'bg-[#142347] dark:bg-white text-white dark:text-black shadow-xs'
                  : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white'
              }`}
            >
              {t.searchOverlay.playlists}
            </button>
          </div>

          {/* Source Filter: ALL, YT, SC */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-black/[0.05] dark:bg-white/10 border border-black/[0.05] dark:border-white/10 text-[10px] font-bold">
            {(
              [
                { id: 'ALL', label: t.searchOverlay.sourceAll },
                { id: 'YT', label: 'YT' },
                { id: 'SC', label: 'SC' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                onClick={() => setSourceFilter(item.id)}
                className={`px-2 py-0.5 rounded-md uppercase font-bold tracking-tight transition-all cursor-pointer ${
                  sourceFilter === item.id
                    ? 'bg-[#142347] dark:bg-white text-white dark:text-black shadow-xs'
                    : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Clean / Raw Filter Mode */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-black/[0.05] dark:bg-white/10 border border-black/[0.05] dark:border-white/10 text-[10px] font-bold"
            title={t.searchOverlay.filterModeTooltip}
          >
            {(
              [
                { id: 'clean', label: t.searchOverlay.filterClean },
                { id: 'raw', label: t.searchOverlay.filterRaw },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                onClick={() => setFilterMode(mode.id)}
                className={`px-2 py-0.5 rounded-md uppercase font-bold tracking-tight transition-all cursor-pointer ${
                  filterMode === mode.id
                    ? 'bg-[#142347] dark:bg-white text-white dark:text-black shadow-xs'
                    : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 text-[#142347] dark:text-white font-bold">
          {isSearching && hasEntities && <Loader2 size={12} className="animate-spin opacity-75" />}
          {resolvedType === 'playlist' && playlistCard
            ? `${t.searchOverlay.playlistLabel} (${playlistCard.songCount || results.length})`
            : contentType === 'tracks'
            ? `${t.searchOverlay.tracks} (${results.length})`
            : `${t.searchOverlay.playlists} (${playlistResults.length})`}
        </span>
      </div>

      {/* Compact immediate skeleton/spinner state on initial text search */}
      {isSearching && !hasEntities && (
        <div className="flex flex-col gap-2 py-2 px-1">
          <div className="flex items-center gap-2 px-2 py-1 text-xs font-bold uppercase tracking-wider text-[#142347] dark:text-white">
            <Loader2 size={14} className="animate-spin shrink-0" />
            <span>
              {contentType === 'playlists' ? t.searchOverlay.searchingPlaylists : t.searchOverlay.searchingTracks}
            </span>
          </div>
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="flex items-center justify-between p-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] animate-pulse"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-11 h-11 rounded-lg bg-black/10 dark:bg-white/10 shrink-0" />
                <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                  <div className="h-3.5 w-44 max-w-[65%] rounded bg-black/10 dark:bg-white/10" />
                  <div className="h-2.5 w-28 max-w-[45%] rounded bg-black/[0.07] dark:bg-white/[0.07]" />
                </div>
              </div>
              <div className="h-3 w-8 rounded bg-black/10 dark:bg-white/10 ml-3 shrink-0" />
            </div>
          ))}
        </div>
      )}

      {/* Resolved Direct Playlist Card */}
      {playlistCard && (
        <div
          onClick={() => handleOpenResolvedPlaylist(playlistCard)}
          className="mb-2.5 p-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 flex items-center justify-between gap-3 hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-all cursor-pointer group shadow-xs"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-14 h-14 rounded-lg overflow-hidden flex-shrink-0 bg-slate-900 border border-black/10 dark:border-white/15 shadow-md">
              {playlistCard.artworkUrl ? (
                <CoverImage
                  src={playlistCard.artworkUrl}
                  alt={playlistCard.title}
                  tier="thumb"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-[#142347] dark:bg-white text-white dark:text-black">
                  <ListMusic size={22} />
                </div>
              )}
              <span
                className={`absolute top-1 right-1 px-1 py-0.2 rounded text-[9px] font-black text-white shadow-xs ${
                  playlistCard.source === 'YT' ? 'bg-red-600' : 'bg-orange-500'
                }`}
              >
                {playlistCard.source}
              </span>
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-sm text-[#142347] dark:text-white truncate">
                  {playlistCard.title}
                </span>
                <span className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#142347] dark:bg-white text-white dark:text-black shrink-0">
                  <ListMusic size={10} /> {t.searchOverlay.playlistLabel}
                </span>
              </div>
              <span className="text-xs text-[#334155] dark:text-white/80 font-semibold truncate mt-0.5">
                {playlistCard.creator}
                {typeof playlistCard.songCount === 'number' && playlistCard.songCount > 0
                  ? ` • ${playlistCard.songCount} tracks`
                  : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={(e) => handlePlayResolvedPlaylist(playlistCard, e)}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-full bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 shadow-xs transition-all cursor-pointer"
            >
              <Play size={12} fill="currentColor" />
              <span>Play</span>
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleOpenResolvedPlaylist(playlistCard);
              }}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-full bg-white/80 dark:bg-white/20 hover:bg-white dark:hover:bg-white/30 text-[#142347] dark:text-white shadow-xs border border-black/10 dark:border-white/20 transition-all cursor-pointer"
            >
              <span>Open Playlist</span>
              <ExternalLink size={12} />
            </button>
          </div>
        </div>
      )}

      {isEmpty && (
        <div className="flex flex-col items-center justify-center py-12 gap-3 text-[#334155] dark:text-white/70">
          <Search size={32} className="opacity-40 text-[#64748B] dark:text-white/40" />
          <p className="text-sm font-bold text-[#142347] dark:text-white">
            {contentType === 'playlists' ? 'No playlists found' : 'No ad-free streams found'}
          </p>
          <p className="text-xs text-[#475569] dark:text-white/60">
            {contentType === 'playlists'
              ? 'Try searching for genres, artists, moods or playlist names'
              : 'Try searching by song title, artist, or album'}
          </p>
        </div>
      )}

      {/* Playlist Grid View */}
      {contentType === 'playlists' && playlistResults.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-1">
          {playlistResults.map((playlist) => {
            const isLoadingThis = loadingPlaylistId === playlist.id;
            const isActiveThis = isSearchPlaylistActive(playlist.id);
            const isPlayingThis = isActiveThis && isPlaying;
            return (
              <div
                key={`${playlist.source}-${playlist.id}`}
                onClick={() => !isLoadingThis && handlePlaylistClick(playlist)}
                className="group relative flex flex-col p-2.5 rounded-xl bg-black/[0.02] dark:bg-white/[0.03] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-all duration-200 cursor-pointer border border-transparent hover:border-black/5 dark:hover:border-white/10"
              >
                {/* Artwork with source badge and hover play */}
                <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-slate-900 border border-black/5 dark:border-white/10 mb-2 shadow-xs">
                  {playlist.artworkUrl ? (
                    <CoverImage
                      src={playlist.artworkUrl}
                      alt={playlist.title}
                      tier="thumb"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#142347] dark:bg-white text-white dark:text-black">
                      <ListMusic size={32} />
                    </div>
                  )}

                  {/* Source Badge */}
                  <div className="absolute top-1.5 right-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold text-white shadow-xs ${
                        playlist.source === 'YT' ? 'bg-red-600' : 'bg-orange-500'
                      }`}
                    >
                      {playlist.source}
                    </span>
                  </div>

                  {/* Hover Play / Pause / Loading Overlay */}
                  <div
                    className={`absolute inset-0 bg-black/40 flex items-center justify-center transition-opacity ${
                      isLoadingThis || isActiveThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isLoadingThis) void handlePlaylistClick(playlist, true);
                      }}
                      title={isPlayingThis ? 'Pause' : t.menu.playNow}
                      className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg transform hover:scale-105 active:scale-95 transition-transform cursor-pointer"
                    >
                      {isLoadingThis ? (
                        <Loader2 size={18} className="animate-spin text-black" />
                      ) : isPlayingThis ? (
                        <Pause size={18} fill="currentColor" />
                      ) : (
                        <Play size={18} fill="currentColor" className="ml-0.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Playlist Info */}
                <h5 className="text-xs font-bold text-[#142347] dark:text-white truncate leading-snug" title={playlist.title}>
                  {playlist.title}
                </h5>
                <p className="text-[11px] text-[#64748B] dark:text-white/60 truncate mt-0.5">
                  {playlist.creator}
                </p>
                {playlist.songCount ? (
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-white/70 mt-1">
                    {playlist.songCount} tracks
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* Tracks List View */}
      {contentType === 'tracks' && (results.length > 0 || Boolean(artistCard)) && (
        <div className="flex flex-col gap-1">
          {/* Official Artist Card Banner */}
          {artistCard && (
            <div
              className="mb-2.5 p-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 flex items-center justify-between gap-3 hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-all cursor-pointer group shadow-xs"
              onClick={(e) => handleArtistClick(artistCard.name, e, artistCard.source || 'YT', artistCard.browseId)}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-12 h-12 rounded-full overflow-hidden flex-shrink-0 bg-black/80 dark:bg-white/20 border-2 border-white/90 shadow-md">
                  {artistCard.avatarUrl ? (
                    <CoverImage
                      src={artistCard.avatarUrl}
                      alt={artistCard.name}
                      tier="thumb"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-white">
                      <User size={20} />
                    </div>
                  )}
                </div>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm text-[#142347] dark:text-white truncate">
                      {artistCard.name}
                    </span>
                    <span
                      className={`flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded text-white shadow-xs ${
                        artistCard.source === 'SC' ? 'bg-orange-500' : 'bg-red-600'
                      }`}
                    >
                      <Sparkles size={10} /> {artistCard.source === 'SC' ? 'SoundCloud' : 'Official Artist'}
                    </span>
                  </div>
                  <span className="text-xs text-[#334155] dark:text-white/80 font-semibold truncate mt-0.5">
                    {artistCard.subtitle ||
                      (artistCard.source === 'SC'
                        ? 'SoundCloud Artist & Discography'
                        : 'Official YouTube Music Channel & Discography')}
                  </span>
                </div>
              </div>

              <button
                onClick={(e) => handleArtistClick(artistCard.name, e, artistCard.source || 'YT', artistCard.browseId)}
                className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-full bg-white/80 dark:bg-white/20 hover:bg-white dark:hover:bg-white/30 text-[#142347] dark:text-white shadow-xs border border-black/10 dark:border-white/20 flex-shrink-0 transition-all"
              >
                <span>View Discography</span>
                <ExternalLink size={12} />
              </button>
            </div>
          )}

          {results.map((result) => (
            <div
              key={result.id}
              className="group flex items-center justify-between p-2.5 hover:bg-white/65 dark:hover:bg-white/10 active:bg-white/85 dark:active:bg-white/15 rounded-xl transition-all cursor-pointer"
              onClick={() => handlePlay(result)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({
                  track: resultToTrack(result),
                  x: e.clientX,
                  y: e.clientY,
                });
              }}
            >
              <div className="flex items-center gap-3 overflow-hidden min-w-0">
                {/* Artwork with specular highlight */}
                <div className="relative w-12 h-12 flex-shrink-0 rounded-lg overflow-hidden bg-slate-900 border border-white/80 dark:border-white/10 shadow-xs">
                  {result.artworkUrl ? (
                    <CoverImage src={result.artworkUrl} alt={result.title} tier="thumb" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#142347] text-white/70">
                      <Play size={18} fill="currentColor" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <Play size={18} className="text-white fill-white ml-0.5" />
                  </div>
                </div>

                <div className="flex flex-col overflow-hidden min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-bold text-sm text-[#142347] dark:text-white">
                      {result.title}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded font-mono font-black text-white flex-shrink-0 shadow-xs ${
                        result.source === 'YT' ? 'bg-red-600' : 'bg-orange-500'
                      }`}
                    >
                      {result.source}
                    </span>
                  </div>
                  <ArtistLinks
                    artist={result.artist}
                    artists={result.artists}
                    source={result.source}
                    browseId={result.artistBrowseId}
                    artistBrowseIds={result.artistBrowseIds}
                    onSelectArtist={(art, src, bId) => {
                      if (onOpenArtist) {
                        onOpenArtist(art, src, bId);
                        onClose();
                      }
                    }}
                    className="truncate text-xs font-semibold text-[#1E293B] dark:text-white/80 mt-0.5"
                    artistClassName="cursor-pointer hover:text-[#142347] dark:hover:text-white hover:underline transition-colors"
                    suffix={result.album ? <span className="text-[#64748B] dark:text-white/60"> • {result.album}</span> : undefined}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2.5 pl-2 flex-shrink-0">
                <span className="text-xs font-mono font-bold text-[#334155] dark:text-white/70">
                  {result.duration}
                </span>
                <button
                  onClick={(e) => handleAdd(result, e)}
                  className={`p-2 rounded-full transition-all cursor-pointer ${
                    addedIds[result.id]
                      ? 'bg-[#142347] dark:bg-white text-white dark:text-black shadow-sm'
                      : 'hover:bg-white/80 dark:hover:bg-white/15 text-[#334155] dark:text-white/80 hover:text-[#142347] dark:hover:text-white'
                  }`}
                  title={addedIds[result.id] ? 'Added to playlist!' : 'Add to current playlist'}
                >
                  {addedIds[result.id] ? <Check size={16} /> : <Plus size={16} />}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {contextMenu &&
        createPortal(
          <TrackContextMenu
            track={contextMenu.track}
            x={contextMenu.x}
            y={contextMenu.y}
            playlists={playlists}
            onClose={() => setContextMenu(null)}
            onPlay={(tr) => {
              playTrack(tr, [tr]);
              setContextMenu(null);
              onClose();
            }}
            onAddToPlaylist={(plId, tr) => addTrackToPlaylist(plId, tr)}
            onCreatePlaylistWithTrack={(tr) => {
              void (async () => {
                const created = await createPlaylist({
                  title: tr.title,
                  description: `${tr.artist}`,
                  artworkUrl: tr.artworkUrl,
                });
                if (created?.id) {
                  await addTrackToPlaylist(created.id, tr);
                }
              })();
              setContextMenu(null);
              onClose();
            }}
            onToggleLike={(trackId, tr) => {
              void toggleLike(trackId, tr);
            }}
            onSelectArtist={(art, src, bId) => {
              if (onOpenArtist) {
                onOpenArtist(art, src, bId);
                setContextMenu(null);
                onClose();
              }
            }}
          />,
          document.body
        )}
    </div>
  );
};

export default SearchResultsOverlay;
