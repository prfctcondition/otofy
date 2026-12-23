import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { CoverImage } from './CoverImage';
import {
  Play,
  Pause,
  Shuffle,
  ArrowDownCircle,
  MoreHorizontal,
  Search,
  ListFilter,
  Sparkles,
  Share2,
  Plus,
  Check,
  FolderPlus,
  Trash2,
  Edit3,
  Heart,
  Radio,
  Music,
  Loader2,
  Download,
  UserPlus,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  Waves,
} from 'lucide-react';
import { Playlist, Track, isSystemPlaylist, isUserPlaylist } from '../types';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { CoverLightboxModal } from './CoverLightboxModal';
import { CoverContextMenu } from './CoverContextMenu';
import { splitArtists } from '../utils/trackUtils';
import { useLibraryStore } from '../store/libraryStore';
import { useToastStore } from '../store/toastStore';
import { useDownloadStore } from '../store/downloadStore';
import { useContextMenuStore } from '../store/contextMenuStore';
import { useTranslation, formatDurationText, formatArtistStats } from '../i18n';

interface LiquidHeroHeaderProps {
  playlist: Playlist;
  tracks?: Track[];
  isPlaying: boolean;
  isPlaylistActive?: boolean;
  onPlayToggle: () => void;
  isShuffle: boolean;
  onShuffleToggle: () => void;
  selectedFilter?: string;
  onSelectFilter?: (filter: string) => void;
  isSearchVisible: boolean;
  onToggleSearch: () => void;
  playlistSearchQuery: string;
  onPlaylistSearchChange: (q: string) => void;
  isSavedInLibrary?: boolean;
  onToggleSaveToLibrary?: () => void;
  onSelectArtist?: (artist: string, source?: 'YT' | 'SC') => void;
}

export const LiquidHeroHeader: React.FC<LiquidHeroHeaderProps> = ({
  playlist,
  tracks = [],
  isPlaying,
  isPlaylistActive = false,
  onPlayToggle,
  isShuffle,
  onShuffleToggle,
  selectedFilter,
  onSelectFilter,
  isSearchVisible,
  onToggleSearch,
  playlistSearchQuery,
  onPlaylistSearchChange,
  isSavedInLibrary = false,
  onToggleSaveToLibrary,
  onSelectArtist,
}) => {
  const { t } = useTranslation();
  const [isCoverPreviewOpen, setIsCoverPreviewOpen] = useState(false);
  const [coverMenu, setCoverMenu] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 0,
    y: 0,
  });
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  const isLikedSongs =
    playlist.id === 'pl-liked' ||
    (playlist.title ? playlist.title.toLowerCase().includes('liked') : false);
  const isWave = playlist.id === 'view-my-wave';
  const isCurrentlyPlayingThisPlaylist = isPlaylistActive && isPlaying;

  const [isOptionsMenuOpen, setIsOptionsMenuOpen] = useState(false);
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameTitle, setRenameTitle] = useState(playlist.title || '');
  const descriptionRef = useRef<HTMLParagraphElement>(null);
  const [isDescriptionOverflowing, setIsDescriptionOverflowing] = useState(false);

  useEffect(() => {
    const el = descriptionRef.current;
    if (!el || !playlist.description) {
      setIsDescriptionOverflowing(false);
      return;
    }
    const checkOverflow = () => {
      setIsDescriptionOverflowing(el.scrollHeight > el.clientHeight + 2);
    };
    checkOverflow();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(checkOverflow);
    ro.observe(el);
    return () => ro.disconnect();
  }, [playlist.description, playlist.id]);

  const isBatchDownloading = useDownloadStore((s) => Boolean(s.batchState?.active));
  const downloadPlaylist = useDownloadStore((s) => s.downloadPlaylist);

  const tracklistSortBy = useLibraryStore((s) => s.tracklistSortBy);
  const tracklistSortOrder = useLibraryStore((s) => s.tracklistSortOrder);
  const setTracklistSort = useLibraryStore((s) => s.setTracklistSort);
  const currentArtistDetails = useLibraryStore((s) => s.currentArtistDetails);
  const isArtistFollowed = useLibraryStore((s) => s.isArtistFollowed(playlist.title || ''));
  const albumArtist = playlist.creator?.split(/[•·]|\u00E2\u20AC\u00A2/)[0]?.trim() || playlist.creator;
  const isAlbumSaved = useLibraryStore((s) => s.isAlbumSaved(playlist.id, playlist.title, albumArtist));

  const allDownloaded = useDownloadStore(
    useCallback(
      (s) => {
        if (tracks.length === 0 || s.downloadedIds.length < tracks.length) return false;
        const downloadsMap = s.downloads;
        for (let i = 0; i < tracks.length; i++) {
          if (downloadsMap[tracks[i].id]?.status !== 'completed') return false;
        }
        return true;
      },
      [tracks]
    )
  );

  useEffect(() => {
    setRenameTitle(playlist.title || '');
  }, [playlist.title]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (optionsMenuRef.current && !optionsMenuRef.current.contains(e.target as Node)) {
        setIsOptionsMenuOpen(false);
      }
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setIsSortMenuOpen(false);
      }
    };
    const handleScroll = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest?.('#lyrics-panel') ||
          target.closest?.('.lyrics-scroll-container') ||
          optionsMenuRef.current?.contains(target) ||
          sortMenuRef.current?.contains(target))
      ) {
        return;
      }
      setIsOptionsMenuOpen(false);
      setIsSortMenuOpen(false);
    };
    if (isOptionsMenuOpen || isSortMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('scroll', handleScroll, true);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOptionsMenuOpen, isSortMenuOpen]);

  const handleCreateNewPlaylistFromThis = async () => {
    const activeTracks =
      tracks && tracks.length > 0
        ? tracks
        : useLibraryStore.getState().currentPlaylistTracks;

    if (!activeTracks || activeTracks.length === 0) {
      useToastStore.getState().warning('Empty Playlist', 'No tracks to save in new playlist.');
      return;
    }
    const newTitle = `${playlist.title} (Custom)`;
    const created = await useLibraryStore.getState().createPlaylistFromTracks(newTitle, activeTracks);
    setIsOptionsMenuOpen(false);
    useToastStore.getState().success(
      'New Playlist Created',
      `Created "${created.title}" with ${activeTracks.length} tracks.`
    );
  };

  const handleRename = async () => {
    const trimmed = renameTitle.trim();
    if (!trimmed) return;
    await useLibraryStore.getState().renamePlaylist(playlist.id, trimmed);
    setIsRenaming(false);
    setIsOptionsMenuOpen(false);
    useToastStore.getState().success('Playlist Renamed', `Renamed to "${trimmed}".`);
  };

  const handleDelete = () => {
    if (isSystemPlaylist(playlist)) {
      useToastStore.getState().warning('Action Not Allowed', `${playlist.title} is a system playlist.`);
      return;
    }
    setIsOptionsMenuOpen(false);
    useContextMenuStore.getState().openConfirmDelete(playlist, async () => {
      await useLibraryStore.getState().deletePlaylist(playlist.id);
      await useLibraryStore.getState().selectPlaylist('pl-liked');
      useToastStore.getState().info('Playlist Deleted', `"${playlist.title}" has been deleted.`);
    });
  };

  const isRadioOrMix =
    playlist.iconName === 'radio' ||
    playlist.id.startsWith('st-') ||
    playlist.id.startsWith('mix-') ||
    playlist.title.toLowerCase().includes('radio') ||
    playlist.title.toLowerCase().includes('mix');

  // Collect top 3 distinct artwork images for the 3-circle collage
  const topTrackArtworks = useMemo(() => {
    const list: { artworkUrl: string; artist: string }[] = [];
    const seenUrls = new Set<string>();

    for (const t of tracks || []) {
      if (t.artworkUrl && !seenUrls.has(t.artworkUrl)) {
        seenUrls.add(t.artworkUrl);
        list.push({ artworkUrl: t.artworkUrl, artist: t.artist });
        if (list.length >= 3) break;
      }
    }
    return list;
  }, [tracks]);

  // Subtitle: Spotify style "With DVRST, Kaito Shoma, Pharmacist and more"
  const artistsList = useMemo(() => {
    if (playlist.type === 'Artist' || playlist.id === 'pl-history' || Boolean(playlist.description)) {
      return [];
    }
    const artistSet = new Set<string>();
    const list = tracks || [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const parsed = splitArtists(t.artist, t.artists);
      for (let j = 0; j < parsed.length; j++) {
        const a = parsed[j];
        const low = a?.toLowerCase();
        if (a && low !== 'unknown artist' && low !== 'unknown' && low !== 'song') {
          artistSet.add(a);
          if (artistSet.size >= 6) {
            return Array.from(artistSet);
          }
        }
      }
    }
    return Array.from(artistSet);
  }, [tracks, playlist.type, playlist.id, playlist.description]);

  // Duration & song count stats
  const { formattedDuration, totalSongCount } = useMemo(() => {
    const trackList = tracks && tracks.length > 0 ? tracks : [];
    const count = (playlist.type === 'Artist' && playlist.songCount && playlist.songCount > trackList.length)
      ? playlist.songCount
      : (trackList.length || playlist.songCount || 0);
    const totalSec = trackList.reduce((sum, t) => sum + (t.durationSec || 0), 0);
    if (totalSec > 0) {
      return { formattedDuration: formatDurationText(totalSec, t), totalSongCount: count };
    }
    return {
      formattedDuration: playlist.duration || `${count} ${t.hero.songsCount}`,
      totalSongCount: count,
    };
  }, [tracks, playlist.songCount, playlist.duration, playlist.type, t]);

  const renderedArtistStats = useMemo(() => {
    if (playlist.type !== 'Artist') return '';
    let tracksCount = totalSongCount || (tracks ? tracks.length : 0);
    if (tracksCount === 0 && playlist.creator) {
      const match = playlist.creator.match(/([0-9]+)\s+(?:Official|Tracks)/i);
      if (match) tracksCount = parseInt(match[1], 10);
    }

    const effectiveSource: 'YT' | 'SC' =
      playlist.source ||
      currentArtistDetails?.source ||
      (playlist.externalUrl?.includes('soundcloud.com') || currentArtistDetails?.externalUrl?.includes('soundcloud.com')
        ? 'SC'
        : 'YT');

    let audience = currentArtistDetails?.subscribers;
    if (!audience && playlist.creator) {
      const parts = playlist.creator.split(/[•·]|\u00E2\u20AC\u00A2/);
      for (const p of parts) {
        const trimmed = p.trim();
        if (/([0-9.,KkMmBb]+)/.test(trimmed) && !trimmed.includes('Official') && !trimmed.includes('Tracks') && !trimmed.includes('Releases')) {
          audience = trimmed;
          break;
        }
      }
    }

    let releaseCount = (currentArtistDetails?.albums?.length || 0) + (currentArtistDetails?.singles?.length || 0);
    if (releaseCount === 0 && playlist.creator) {
      const match = playlist.creator.match(/([0-9]+)\s+Releases/i);
      if (match) releaseCount = parseInt(match[1], 10);
    }

    return formatArtistStats({
      tracksCount,
      audience,
      releaseCount,
      source: effectiveSource,
      t,
    });
  }, [playlist.type, playlist.creator, playlist.source, playlist.externalUrl, totalSongCount, tracks, currentArtistDetails, t]);

  // Dynamic Spotify / Liked Songs style square artwork rendering
  const renderCoverArtwork = () => {
    if (isLikedSongs) {
      return (
        <div className="relative w-44 h-44 sm:w-52 sm:h-52 rounded-2xl bg-gradient-to-br from-[#2C303B] via-[#1E2128] to-[#13151A] flex items-center justify-center shadow-[0_16px_36px_rgba(0,0,0,0.4)] border border-white/20 overflow-hidden group select-none shrink-0">
          <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
          <Heart size={68} className="text-white fill-white drop-shadow-md group-hover:scale-110 transition-transform duration-300" />
        </div>
      );
    }

    if (isWave) {
      return (
        <div className="relative w-44 h-44 sm:w-52 sm:h-52 rounded-2xl bg-gradient-to-br from-[#1E1B4B] via-[#0F172A] to-[#090D16] flex items-center justify-center shadow-[0_16px_36px_rgba(0,0,0,0.4)] border border-white/20 overflow-hidden group select-none shrink-0">
          <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
          <Waves size={68} className="text-white drop-shadow-md group-hover:scale-110 transition-transform duration-300" />
        </div>
      );
    }

    const resolvedArtwork = playlist.artworkUrl || tracks?.[0]?.artworkUrl;

    if (playlist.type === 'Artist') {
      return (
        <div
          onClick={() => resolvedArtwork && setIsCoverPreviewOpen(true)}
          onContextMenu={(e) => {
            if (!resolvedArtwork) return;
            e.preventDefault();
            e.stopPropagation();
            setCoverMenu({ open: true, x: e.clientX, y: e.clientY });
          }}
          className={`relative w-44 h-44 sm:w-52 sm:h-52 rounded-full shadow-[0_16px_36px_rgba(0,0,0,0.4)] border-2 border-white/90 dark:border-white/20 overflow-hidden group select-none shrink-0 p-1 bg-white/75 dark:bg-white/10 ring-4 ring-black/5 dark:ring-white/15 ${
            resolvedArtwork ? 'cursor-pointer' : ''
          }`}
        >
          <PlaceholderArtwork
            icon="user"
            imageUrl={resolvedArtwork}
            gradientFrom={playlist.gradientFrom || '#4338CA'}
            gradientTo={playlist.gradientTo || '#7C3AED'}
            size="100%"
            iconSize={72}
            rounded="rounded-full"
            className="w-full h-full group-hover:scale-105 transition-transform duration-500"
          />
        </div>
      );
    }

    if (resolvedArtwork) {
      return (
        <div
          onClick={() => setIsCoverPreviewOpen(true)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setCoverMenu({ open: true, x: e.clientX, y: e.clientY });
          }}
          className="relative w-44 h-44 sm:w-52 sm:h-52 rounded-2xl shadow-[0_16px_36px_rgba(0,0,0,0.3)] border border-white/40 dark:border-white/15 overflow-hidden group select-none shrink-0 cursor-pointer"
        >
          <PlaceholderArtwork
            icon={playlist.iconName || 'disc'}
            imageUrl={resolvedArtwork}
            gradientFrom={playlist.gradientFrom || '#1E1B4B'}
            gradientTo={playlist.gradientTo || '#142347'}
            size="100%"
            iconSize={72}
            rounded="rounded-2xl"
            className="w-full h-full group-hover:scale-105 transition-transform duration-500"
          />
        </div>
      );
    }

    return (
      <div
        className={`relative group shrink-0 shadow-[0_12px_28px_rgba(0,0,0,0.2)] p-1 bg-white/85 dark:bg-white/10 border border-white dark:border-white/15 ${
          playlist.type === 'Artist' ? 'rounded-full' : 'rounded-2xl'
        }`}
      >
        <PlaceholderArtwork
          icon={playlist.iconName}
          imageUrl={playlist.artworkUrl || tracks?.[0]?.artworkUrl}
          gradientFrom={playlist.gradientFrom}
          gradientTo={playlist.gradientTo}
          size={180}
          iconSize={70}
          rounded={playlist.type === 'Artist' ? 'rounded-full' : 'rounded-xl'}
          className={`shadow-md ${playlist.type === 'Artist' ? 'border-2 border-white/90 dark:border-white/20' : ''}`}
        />
      </div>
    );
  };

  const creatorInitial = (playlist.creator?.[0] || 'U').toUpperCase();

  return (
    <div id="liquid-hero-header" className="relative z-20 w-full select-none">
      {/* Ambient background glow for banner */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden z-0">
        <div
          className="absolute -top-20 -left-16 w-[560px] h-[340px] rounded-full opacity-30 dark:opacity-20"
          style={{
            background: playlist.type === 'Artist'
              ? 'radial-gradient(circle, rgba(20, 35, 71, 0.35) 0%, rgba(51, 65, 85, 0.15) 50%, transparent 75%)'
              : `radial-gradient(circle, ${playlist.gradientFrom || '#334155'}44 0%, ${playlist.gradientTo || '#142347'}11 60%, transparent 80%)`,
          }}
        />
      </div>

      <div className="relative z-10 bg-white/75 dark:bg-black/85 border-b border-black/[0.05] dark:border-white/10 shadow-[inset_0_1.2px_1.5px_rgba(255,255,255,0.95)] dark:shadow-none px-7 pt-7 pb-5">
        {/* Top Hero Layout: Artwork on Left, Spotify-Style Meta on Right */}
        <div className="flex flex-col sm:flex-row items-start sm:items-end gap-6 mb-6">
          {renderCoverArtwork()}

          <div className="flex-1 min-w-0">
            {/* Category / Type Badge */}
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="text-[11px] font-black uppercase tracking-wider text-[#142347] dark:text-white bg-white/70 dark:bg-white/10 px-2.5 py-0.5 rounded-full border border-white/95 dark:border-white/15 shadow-[inset_0_1px_1px_#FFFFFF,0_1px_3px_rgba(0,0,0,0.04)] dark:shadow-none">
                {playlist.type === 'Album' && playlist.releaseType ? playlist.releaseType : (playlist.type || 'Playlist')}
              </span>
              {(playlist.isSynced || playlist.id.startsWith('pl-yt-') || playlist.id.startsWith('pl-sc-')) && (
                <span
                  className="text-[10px] font-bold uppercase tracking-wider text-[#142347] dark:text-white bg-slate-900/10 dark:bg-white/10 px-2.5 py-0.5 rounded-full border border-slate-900/20 dark:border-white/20 flex items-center gap-1.5 shadow-xs"
                  title={playlist.syncSource === 'youtube' ? 'Synced with YouTube Music' : playlist.syncSource === 'soundcloud' ? 'Synced with SoundCloud' : 'Synced Playlist'}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#142347] dark:bg-white animate-pulse" />
                  {playlist.syncSource === 'youtube'
                    ? 'Synced • YouTube Music'
                    : playlist.syncSource === 'soundcloud'
                    ? 'Synced • SoundCloud'
                    : 'Synced'}
                </span>
              )}
              <span className="text-[#94A3B8] dark:text-white/40">·</span>
              <span className="text-xs text-[#64748B] dark:text-white/80 font-medium flex items-center gap-1">
                <Sparkles size={12} className="text-[#142347] dark:text-white" />
                Hi-Res Master Audio
              </span>
              {playlist.externalUrl && playlist.type !== 'Artist' && playlist.type !== 'Album' && (
                <>
                  <span className="text-[#94A3B8] dark:text-white/40">·</span>
                  <a
                    href={playlist.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.stopPropagation();
                      if ((window as any).electronAPI?.openExternal) {
                        e.preventDefault();
                        (window as any).electronAPI.openExternal(playlist.externalUrl);
                      }
                    }}
                    className="text-[11px] font-semibold text-[#142347] dark:text-white/90 bg-white/70 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 px-2 py-0.5 rounded-full border border-black/10 dark:border-white/15 flex items-center gap-1 transition-colors cursor-pointer"
                    title="Open on official website"
                  >
                    <span>{playlist.externalUrl.includes('soundcloud.com') ? 'SoundCloud' : 'YouTube Music'}</span>
                    <ExternalLink size={10} className="opacity-70" />
                  </a>
                </>
              )}
            </div>

            {/* Giant Bold Title */}
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-[#142347] dark:text-white leading-tight mb-2 drop-shadow-xs">
              {playlist.id === 'pl-history' ? 'Listening History' : playlist.title}
            </h1>

            {/* Playlist Description or Clickable Artists Subtitle */}
            {playlist.id === 'pl-history' ? (
              <p className="text-sm text-[#475569] dark:text-white/85 font-medium leading-relaxed max-w-2xl mb-3">
                {t.hero.historyDescription}
              </p>
            ) : playlist.description ? (
              <div
                className={`relative max-w-2xl mb-3 group/desc ${
                  isDescriptionOverflowing ? 'cursor-default' : ''
                }`}
              >
                <p
                  ref={descriptionRef}
                  className="text-sm text-[#475569] dark:text-white/85 font-medium leading-[1.55] max-h-[4.15rem] overflow-hidden"
                  style={
                    isDescriptionOverflowing
                      ? {
                          maskImage: 'linear-gradient(to bottom, #000 50%, transparent 100%)',
                          WebkitMaskImage: 'linear-gradient(to bottom, #000 50%, transparent 100%)',
                        }
                      : undefined
                  }
                >
                  {playlist.description}
                </p>

                {isDescriptionOverflowing && (
                  <div className="pointer-events-none opacity-0 translate-y-1 group-hover/desc:pointer-events-auto group-hover/desc:opacity-100 group-hover/desc:translate-y-0 transition-all duration-150 absolute left-0 top-full pt-2 z-40 w-full max-w-xl">
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0E0E11] border border-slate-200/90 dark:border-white/15 shadow-[0_18px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_40px_-8px_rgba(0,0,0,0.92)] text-xs text-[#334155] dark:text-white/85 leading-relaxed max-h-56 overflow-y-auto custom-scrollbar select-text">
                      {playlist.description}
                    </div>
                  </div>
                )}
              </div>
            ) : artistsList.length > 0 ? (
              <p className="text-sm text-[#475569] dark:text-white/85 font-medium leading-relaxed max-w-2xl mb-3">
                <span className="text-[#64748B] dark:text-white/70">{t.hero.withPrefix}</span>
                {artistsList.slice(0, 5).map((art, idx, arr) => (
                  <React.Fragment key={`${art}-${idx}`}>
                    <span
                      onClick={() => onSelectArtist?.(art, 'YT')}
                      className="cursor-pointer hover:underline hover:text-[#142347] dark:hover:text-white text-[#142347] dark:text-white font-semibold transition-colors"
                      title={`View ${art}`}
                    >
                      {art}
                    </span>
                    {idx < arr.length - 1 && <span className="text-[#64748B] dark:text-white/60">, </span>}
                  </React.Fragment>
                ))}
                {artistsList.length > 5 && (
                  <span className="text-[#64748B] dark:text-white/70"> {t.hero.andMore}</span>
                )}
              </p>
            ) : playlist.creator && playlist.type !== 'Artist' ? (
              <p className="text-sm text-[#475569] dark:text-white/85 font-medium leading-relaxed max-w-2xl mb-3">
                {playlist.creator}
              </p>
            ) : null}

            {/* Creator & Stats Row */}
            <div className="flex items-center flex-wrap gap-2 text-xs text-[#64748B] dark:text-white/80 font-normal">
              {playlist.type === 'Artist' ? (
                <span className="font-bold text-[#142347] dark:text-white">
                  {renderedArtistStats || playlist.creator}
                </span>
              ) : (
                <div className="flex items-center gap-1.5">
                  <div className="w-5 h-5 rounded-full bg-[#142347] dark:bg-white text-white dark:text-[#142347] flex items-center justify-center text-[10px] font-bold shadow-xs">
                    {creatorInitial}
                  </div>
                  <span className="font-bold text-[#142347] dark:text-white hover:underline cursor-pointer">
                    {playlist.creator || 'Otofy'}
                  </span>
                </div>
              )}
              {playlist.type !== 'Artist' && (
                <>
                  <span>·</span>
                  <span>{playlist.type === 'Album' ? (playlist.releaseType || t.library.albumSingle) : t.hero.publicPlaylist}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#142347] dark:text-white">
                    {totalSongCount} {t.hero.songsCount}, {formattedDuration}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Action Bar: Spotify Controls */}
        <div className="flex items-center justify-between gap-4 mb-3 flex-wrap">
          <div className="flex items-center gap-3">
            {/* Main Play / Pause Button - MATCHED with bottom player */}
            <button
              id="hero-play-button"
              onClick={onPlayToggle}
              className="w-14 h-14 rounded-full bg-[#142347] text-white hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 flex items-center justify-center border-0 shadow-none hover:scale-105 active:scale-95 transition-all duration-150 shrink-0 cursor-pointer"
              title={isCurrentlyPlayingThisPlaylist ? 'Pause' : 'Play'}
              aria-label={isCurrentlyPlayingThisPlaylist ? 'Pause' : 'Play'}
            >
              {isCurrentlyPlayingThisPlaylist ? (
                <Pause size={24} fill="currentColor" />
              ) : (
                <Play size={24} fill="currentColor" />
              )}
            </button>

            {/* Mini Cover Preview Thumbnail next to Play */}
            <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 shadow-xs border border-white/60 dark:border-white/20 hidden sm:flex items-center justify-center bg-slate-900">
              {topTrackArtworks[0]?.artworkUrl || playlist.artworkUrl ? (
                <CoverImage
                  src={topTrackArtworks[0]?.artworkUrl || playlist.artworkUrl}
                  alt="Thumb"
                  tier="thumb"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music size={16} className="text-white/80" />
              )}
            </div>

            {/* Shuffle Toggle Button */}
            <button
              id="hero-shuffle-button"
              onClick={onShuffleToggle}
              className={`p-2.5 rounded-full transition-all relative cursor-pointer ${
                isShuffle
                  ? 'text-[#142347] dark:text-white font-bold bg-white/90 dark:bg-white/10 border border-white dark:border-white/10 shadow-xs'
                  : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10'
              }`}
              title="Shuffle collection"
              aria-label="Shuffle"
            >
              <Shuffle size={20} />
              {isShuffle && (
                <span className="absolute bottom-1 right-2 w-1.5 h-1.5 rounded-full bg-[#142347] dark:bg-white shadow-[0_0_6px_rgba(255,255,255,0.6)]" />
              )}
            </button>

            {/* Prominent Action Button: Follow artist / Save to My Albums / Save to My Playlists */}
            {onToggleSaveToLibrary && !isSystemPlaylist(playlist) && (
              <button
                id="hero-save-library-btn"
                onClick={onToggleSaveToLibrary}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold transition-all shadow-xs active:scale-95 cursor-pointer ${
                  (playlist.type === 'Artist' ? isArtistFollowed : playlist.type === 'Album' ? isAlbumSaved : isSavedInLibrary)
                    ? 'bg-[#142347] dark:bg-white text-white dark:text-black shadow-[0_4px_14px_rgba(20, 35, 71,0.25)] dark:shadow-[0_4px_14px_rgba(255,255,255,0.2)]'
                    : 'bg-white/85 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] text-[#142347] dark:text-white border border-white/95 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_1.5px_#FFFFFF] dark:shadow-none hover:shadow-md'
                }`}
                title={
                  playlist.type === 'Artist'
                    ? isArtistFollowed
                      ? t.hero.followingArtist
                      : t.hero.followArtist
                    : playlist.type === 'Album'
                    ? isAlbumSaved
                      ? t.hero.inAlbums
                      : t.hero.saveToAlbums
                    : isSavedInLibrary
                    ? t.hero.inPlaylists
                    : t.hero.saveToPlaylists
                }
                aria-label={
                  playlist.type === 'Artist'
                    ? isArtistFollowed
                      ? t.hero.followingArtist
                      : t.hero.followArtist
                    : playlist.type === 'Album'
                    ? isAlbumSaved
                      ? t.hero.inAlbums
                      : t.hero.saveToAlbums
                    : isSavedInLibrary
                    ? t.hero.inPlaylists
                    : t.hero.saveToPlaylists
                }
              >
                {playlist.type === 'Artist' ? (
                  isArtistFollowed ? (
                    <>
                      <Check size={16} strokeWidth={2.5} className="text-white dark:text-black" />
                      <span>{t.hero.followingArtist}</span>
                    </>
                  ) : (
                    <>
                      <UserPlus size={16} strokeWidth={2.5} className="text-[#142347] dark:text-white" />
                      <span>{t.hero.followArtist}</span>
                    </>
                  )
                ) : playlist.type === 'Album' ? (
                  isAlbumSaved ? (
                    <>
                      <Check size={16} strokeWidth={2.5} className="text-white dark:text-black" />
                      <span>{t.hero.inAlbums}</span>
                    </>
                  ) : (
                    <>
                      <Plus size={16} strokeWidth={2.5} className="text-[#142347] dark:text-white" />
                      <span>{t.hero.saveToAlbums}</span>
                    </>
                  )
                ) : isSavedInLibrary ? (
                  <>
                    <Check size={16} strokeWidth={2.5} className="text-white dark:text-black" />
                    <span>{t.hero.inPlaylists}</span>
                  </>
                ) : (
                  <>
                    <Plus size={16} strokeWidth={2.5} className="text-[#142347] dark:text-white" />
                    <span>{t.hero.saveToPlaylists}</span>
                  </>
                )}
              </button>
            )}

            {/* External Official Link Button (YouTube Music ↗ / SoundCloud ↗) */}
            {(playlist.type === 'Artist' || playlist.type === 'Album') && (
              (() => {
                let targetUrl =
                  playlist.externalUrl ||
                  (playlist as any).artistUrl ||
                  (playlist.type === 'Artist' ? currentArtistDetails?.externalUrl : undefined);
                if (!targetUrl && playlist.type === 'Artist') {
                  const channelId = currentArtistDetails?.channelId || currentArtistDetails?.browseId;
                  if (channelId && channelId.startsWith('UC')) {
                    targetUrl = `https://music.youtube.com/channel/${channelId}`;
                  } else if (currentArtistDetails?.source === 'SC' || playlist.source === 'SC') {
                    // Fallback to artist's SoundCloud permalink from their loaded tracks when profile URL is missing
                    const trackArtistUrl = tracks?.find((tr) => tr.artistUrl?.includes('soundcloud.com'))?.artistUrl;
                    if (trackArtistUrl) targetUrl = trackArtistUrl;
                  }
                }
                if (!targetUrl && playlist.type === 'Album') {
                  const bId = playlist.id?.replace(/^album[-_]/i, '');
                  if (bId && (bId.startsWith('MPREb_') || bId.startsWith('OLAK'))) {
                    targetUrl = `https://music.youtube.com/browse/${bId}`;
                  }
                }
                // Strictly refuse to render external button if no direct canonical link is present or if it's a search query
                if (!targetUrl || targetUrl.includes('/search?') || targetUrl.includes('/search/')) {
                  return null;
                }
                const isSC =
                  targetUrl.includes('soundcloud.com') ||
                  playlist.source === 'SC' ||
                  currentArtistDetails?.source === 'SC' ||
                  playlist.id?.startsWith('artist-sc-') ||
                  playlist.creator?.toLowerCase().includes('soundcloud');
                const label = isSC ? 'SoundCloud' : 'YouTube Music';
                return (
                  <button
                    onClick={() => {
                      if ((window as any).electronAPI?.openExternal) {
                        (window as any).electronAPI.openExternal(targetUrl);
                      } else {
                        window.open(targetUrl, '_blank');
                      }
                    }}
                    className="flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold transition-all shadow-xs active:scale-95 cursor-pointer bg-white/70 dark:bg-white/[0.08] hover:bg-white/95 dark:hover:bg-white/[0.14] text-[#142347] dark:text-white border border-white/90 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_1.5px_#FFFFFF] dark:shadow-none hover:shadow-md"
                    title={`Open ${playlist.title} on ${label}`}
                  >
                    <span>{label}</span>
                    <ExternalLink size={13} strokeWidth={2.2} className="opacity-80" />
                  </button>
                );
              })()
            )}

            {/* Clear History Button (when viewing listening history) */}
            {playlist.id === 'pl-history' && (
              <button
                id="hero-clear-history-btn"
                onClick={async () => {
                  await useLibraryStore.getState().clearListeningHistory?.();
                  useToastStore.getState().success('History Cleared', 'Listening history has been cleared.');
                }}
                className="flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold transition-all shadow-xs active:scale-95 cursor-pointer bg-white/85 dark:bg-white/[0.08] hover:bg-red-500/10 hover:text-red-500 dark:hover:text-red-400 text-[#142347] dark:text-white border border-white/95 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_1.5px_#FFFFFF] dark:shadow-none hover:shadow-md"
                title="Clear all listening history"
              >
                <Trash2 size={16} strokeWidth={2.5} />
                <span>Clear History</span>
              </button>
            )}

            {/* Download Button */}
            <button
              id="hero-download-button"
              onClick={() => {
                if (tracks.length > 0) {
                  downloadPlaylist(tracks, playlist.title);
                }
              }}
              disabled={isBatchDownloading || allDownloaded || tracks.length === 0}
              className={`p-2.5 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${
                allDownloaded
                  ? 'text-[#142347] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  : isBatchDownloading
                  ? 'text-[#142347] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10'
              }`}
              title={
                allDownloaded
                  ? 'All tracks downloaded'
                  : isBatchDownloading
                  ? 'Downloading playlist tracks...'
                  : 'Download entire playlist'
              }
              aria-label="Download"
            >
              {isBatchDownloading ? (
                <Loader2 size={21} className="animate-spin" />
              ) : allDownloaded ? (
                <Check size={21} strokeWidth={2.5} />
              ) : (
                <ArrowDownCircle size={21} />
              )}
            </button>

            {/* 3-dots dropdown menu */}
            <div className="relative" ref={optionsMenuRef}>
              <button
                id="hero-options-button"
                onClick={() => setIsOptionsMenuOpen((v) => !v)}
                className={`p-2.5 rounded-full transition-colors cursor-pointer ${
                  isOptionsMenuOpen
                    ? 'bg-white dark:bg-white/20 text-[#142347] dark:text-white shadow-xs'
                    : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10'
                }`}
                title="More options for collection"
                aria-label="Options"
              >
                <MoreHorizontal size={20} />
              </button>

              {isOptionsMenuOpen && (
                <div className="absolute left-0 top-full mt-2 w-64 bg-white/[0.98] dark:bg-[#111116] border border-white/95 dark:border-white/10 rounded-2xl shadow-[0_20px_45px_rgba(0,0,0,0.5)] py-2 z-50 animate-in fade-in zoom-in-95 duration-150">
                  {onToggleSaveToLibrary && !isSystemPlaylist(playlist) && (
                    <button
                      onClick={() => {
                        setIsOptionsMenuOpen(false);
                        onToggleSaveToLibrary();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                    >
                      {playlist.type === 'Artist' ? (
                        isArtistFollowed ? (
                          <>
                            <Check size={15} className="text-[#142347] dark:text-white" />
                            <span>Unfollow artist</span>
                          </>
                        ) : (
                          <>
                            <UserPlus size={15} className="text-slate-600 dark:text-white/70" />
                            <span>Follow artist</span>
                          </>
                        )
                      ) : playlist.type === 'Album' ? (
                        isAlbumSaved ? (
                          <>
                            <Check size={15} className="text-[#142347] dark:text-white" />
                            <span>Remove from My Albums</span>
                          </>
                        ) : (
                          <>
                            <Plus size={15} className="text-slate-600 dark:text-white/70" />
                            <span>Save to My Albums</span>
                          </>
                        )
                      ) : isSavedInLibrary ? (
                        <>
                          <Check size={15} className="text-[#142347] dark:text-white" />
                          <span>Remove from Your Library</span>
                        </>
                      ) : (
                        <>
                          <Plus size={15} className="text-slate-600 dark:text-white/70" />
                          <span>Add to Your Library</span>
                        </>
                      )}
                    </button>
                  )}

                  {!isSystemPlaylist(playlist) && playlist.type === 'Playlist' && (
                    <button
                      onClick={() => {
                        setIsOptionsMenuOpen(false);
                        useContextMenuStore.getState().openEditPlaylist(playlist);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <Edit3 size={15} className="text-[#64748B] dark:text-white/70" />
                      <span>Edit details</span>
                    </button>
                  )}

                  <button
                    onClick={handleCreateNewPlaylistFromThis}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <FolderPlus size={15} className="text-[#142347] dark:text-white" />
                    <span>Create new playlist from this</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsOptionsMenuOpen(false);
                      useLibraryStore.getState().toggleShareModal();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Share2 size={15} className="text-[#64748B] dark:text-white/70" />
                    <span>Share playlist</span>
                  </button>

                  {/* Open Official Artist Channel / Official Album */}
                  {(() => {
                    let externalLinkUrl =
                      playlist.externalUrl ||
                      (playlist as any).artistUrl ||
                      (playlist.type === 'Artist' ? currentArtistDetails?.externalUrl : undefined);
                    if (!externalLinkUrl && playlist.type === 'Artist') {
                      const channelId = currentArtistDetails?.channelId || currentArtistDetails?.browseId;
                      if (channelId && channelId.startsWith('UC')) {
                        externalLinkUrl = `https://music.youtube.com/channel/${channelId}`;
                      } else if (currentArtistDetails?.source === 'SC' || playlist.source === 'SC') {
                        const trackArtistUrl = tracks?.find((tr) => tr.artistUrl?.includes('soundcloud.com'))?.artistUrl;
                        if (trackArtistUrl) externalLinkUrl = trackArtistUrl;
                      }
                    }
                    if (!externalLinkUrl && playlist.type === 'Album') {
                      const bId = playlist.id?.replace(/^album[-_]/i, '');
                      if (bId && (bId.startsWith('MPREb_') || bId.startsWith('OLAK'))) {
                        externalLinkUrl = `https://music.youtube.com/browse/${bId}`;
                      }
                    }
                    if (!externalLinkUrl || externalLinkUrl.includes('/search?') || externalLinkUrl.includes('/search/')) {
                      return null;
                    }
                    const isSC =
                      externalLinkUrl.includes('soundcloud.com') ||
                      playlist.source === 'SC' ||
                      currentArtistDetails?.source === 'SC' ||
                      playlist.id?.startsWith('artist-sc-') ||
                      playlist.creator?.toLowerCase().includes('soundcloud');
                    const platformName = isSC ? 'SoundCloud' : 'YouTube Music';
                    const menuLabel =
                      playlist.type === 'Artist'
                        ? `Open channel on ${platformName}`
                        : playlist.type === 'Album'
                        ? `Open album on ${platformName}`
                        : `Open on ${platformName}`;

                    return (
                      <button
                        onClick={() => {
                          setIsOptionsMenuOpen(false);
                          if ((window as any).electronAPI?.openExternal) {
                            (window as any).electronAPI.openExternal(externalLinkUrl);
                          } else {
                            window.open(externalLinkUrl, '_blank');
                          }
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10 flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <ExternalLink size={15} className="text-[#64748B] dark:text-white/70" />
                          <span>{menuLabel}</span>
                        </div>
                        <span className="text-[10px] text-slate-400 dark:text-white/40">↗</span>
                      </button>
                    );
                  })()}

                  {tracks.length > 0 && (
                    <div className="border-t border-slate-100 dark:border-white/10 my-1 pt-1">
                      <button
                        onClick={() => {
                          setIsOptionsMenuOpen(false);
                          downloadPlaylist(tracks, playlist.title, 'mp3');
                        }}
                        disabled={isBatchDownloading}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Download size={15} className="text-[#64748B] dark:text-white/70" />
                        <span>Download all tracks (MP3 320kbps)</span>
                      </button>
                    </div>
                  )}

                  {playlist.id === 'pl-history' && (
                    <div className="border-t border-slate-100 dark:border-white/10 my-1 pt-1">
                      <button
                        onClick={async () => {
                          setIsOptionsMenuOpen(false);
                          await useLibraryStore.getState().clearListeningHistory?.();
                          useToastStore.getState().success('History Cleared', 'Listening history has been cleared.');
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                      >
                        <Trash2 size={15} className="text-red-500" />
                        <span>Clear Listening History</span>
                      </button>
                    </div>
                  )}

                  {!isSystemPlaylist(playlist) && (
                    <div className="border-t border-slate-100 dark:border-white/10 my-1 pt-1">
                      <button
                        onClick={handleDelete}
                        className="w-full px-3.5 py-2 text-left text-xs font-semibold text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                      >
                        <Trash2 size={15} className="text-red-500" />
                        <span>Delete playlist</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Side: Search & Sort Controls */}
          <div className="flex items-center gap-3">
            {isSearchVisible ? (
              <div className="flex items-center bg-white/90 dark:bg-white/10 px-3 py-1 rounded-full border border-white/90 dark:border-white/15 shadow-inner text-xs w-52">
                <Search size={14} className="text-[#64748B] dark:text-white/70 mr-2 shrink-0" />
                <input
                  id="playlist-search-input"
                  type="text"
                  value={playlistSearchQuery}
                  onChange={(e) => onPlaylistSearchChange(e.target.value)}
                  placeholder={t.library.searchPlaceholder}
                  className="w-full bg-transparent text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/40 focus:outline-none"
                  autoFocus
                />
              </div>
            ) : (
              <button
                id="toggle-playlist-search-btn"
                onClick={onToggleSearch}
                className="p-2 rounded-full text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                title={t.library.searchPlaceholder}
              >
                <Search size={18} />
              </button>
            )}

            {/* Tracklist Sorting Dropdown */}
            <div className="relative" ref={sortMenuRef}>
              <button
                id="playlist-sort-dropdown"
                onClick={() => setIsSortMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-[#334155] dark:text-white/70 hover:text-[#142347] dark:hover:text-white cursor-pointer px-3 py-1.5 rounded-full bg-white/65 dark:bg-white/[0.08] hover:bg-white/85 dark:hover:bg-white/[0.14] border border-white/95 dark:border-white/10 shadow-[inset_0_1px_1.5px_#FFFFFF,0_2px_8px_rgba(0,0,0,0.05)] dark:shadow-none transition-all"
                title={t.hero.sortTracks}
              >
                <span>
                  {tracklistSortBy === 'custom'
                    ? playlist.type === 'Album'
                      ? t.hero.albumOrder
                      : t.hero.customOrder
                    : tracklistSortBy === 'popularity'
                    ? t.table.popularity
                    : tracklistSortBy === 'dateAdded'
                    ? playlist.type === 'Artist' || playlist.type === 'Album'
                      ? t.table.year
                      : t.table.dateAdded
                    : tracklistSortBy === 'title'
                    ? t.hero.titleAZ
                    : tracklistSortBy === 'artist'
                    ? t.library.artistSingle
                    : t.table.duration}
                </span>
                {tracklistSortBy !== 'custom' && (
                  tracklistSortOrder === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />
                )}
              </button>

              {isSortMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-52 bg-white/[0.98] dark:bg-[#111116] border border-white/95 dark:border-white/10 rounded-2xl shadow-[0_20px_45px_rgba(0,0,0,0.5)] py-2 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-3.5 py-1 text-[10px] font-bold text-[#94A3B8] dark:text-white/50 uppercase tracking-wider">
                    {t.hero.sortTracksBy}
                  </div>
                  {[
                    ...(isUserPlaylist(playlist) ? [{ key: 'custom', label: t.hero.customOrder }] : []),
                    ...(playlist.type === 'Album' ? [{ key: 'custom', label: t.hero.albumOrder }] : []),
                    { key: 'popularity', label: t.table.popularity },
                    { key: 'dateAdded', label: playlist.type === 'Artist' || playlist.type === 'Album' ? t.table.year : t.table.dateAdded },
                    { key: 'title', label: t.hero.titleAZ },
                    { key: 'artist', label: t.library.artistSingle },
                    { key: 'duration', label: t.table.duration },
                  ].map((opt) => {
                    const isActive = tracklistSortBy === opt.key;
                    return (
                      <button
                        key={opt.key}
                        onClick={() => {
                          setTracklistSort(opt.key as any);
                          setIsSortMenuOpen(false);
                        }}
                        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                          isActive
                            ? 'text-[#142347] dark:text-white bg-black/[0.04] dark:bg-white/[0.08] font-bold'
                            : 'text-[#142347] dark:text-white hover:bg-slate-100/80 dark:hover:bg-white/10'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {isActive && (
                          <div className="flex items-center gap-1.5 text-[#142347] dark:text-white">
                            {opt.key !== 'custom' && (
                              tracklistSortOrder === 'asc' ? (
                                <ArrowUp size={13} strokeWidth={2.5} />
                              ) : (
                                <ArrowDown size={13} strokeWidth={2.5} />
                              )
                            )}
                            <Check size={14} strokeWidth={2.5} />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Rename Dialog Modal */}
      {isRenaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50">
          <div className="bg-white dark:bg-[#111116] border border-white/80 dark:border-white/10 rounded-2xl p-5 w-80 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-[#142347] dark:text-white">Rename playlist</h3>
            <input
              type="text"
              value={renameTitle}
              onChange={(e) => setRenameTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-white/10 border border-slate-200 dark:border-white/15 rounded-xl focus:outline-none focus:border-black/30 dark:focus:border-white/40 text-[#142347] dark:text-white"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRename();
                if (e.key === 'Escape') setIsRenaming(false);
              }}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setIsRenaming(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[#64748B] dark:text-white/70 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleRename}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black transition-colors shadow-xs"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      <CoverLightboxModal
        isOpen={isCoverPreviewOpen}
        imageUrl={playlist.artworkUrl || tracks?.[0]?.artworkUrl}
        title={playlist.title}
        subtitle={playlist.creator}
        onClose={() => setIsCoverPreviewOpen(false)}
      />
      <CoverContextMenu
        isOpen={coverMenu.open}
        x={coverMenu.x}
        y={coverMenu.y}
        imageUrl={playlist.artworkUrl || tracks?.[0]?.artworkUrl}
        suggestedName={playlist.title}
        onClose={() => setCoverMenu((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
