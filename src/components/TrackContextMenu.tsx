import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Plus,
  FolderPlus,
  Heart,
  User,
  Share2,
  Check,
  ChevronRight,
  Download,
  Loader2,
  Trash2,
  Pause,
  X,
  Clock,
  Radio,
  ExternalLink,
  Link2,
  ListPlus,
  RefreshCw,
} from 'lucide-react';
import { Track, Playlist } from '../types';
import db from '../db/database';
import repo from '../db/repository';
import { enqueueSyncOp, toCanonicalCloudTrack } from '../services/otofyCloudService';
import { generateTrackShareLink } from '../services/shareCodeService';
import { useDownloadStore, IDLE_DOWNLOAD } from '../store/downloadStore';
import { usePlayerStore, cleanTrackId } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useToastStore } from '../store/toastStore';
import { useTranslation } from '../i18n';

const getTrackCanonicalUrl = (track: Track): string => {
  if (track.source === 'SC') {
    if (track.externalUrl) return track.externalUrl;
    if (track.sourceId && track.sourceId.startsWith('http')) return track.sourceId;
    return `https://soundcloud.com/search?q=${encodeURIComponent(`${track.artist} - ${track.title}`)}`;
  }

  // YouTube / YouTube Music
  if (track.externalUrl && !track.externalUrl.includes('googlevideo.com')) {
    return track.externalUrl;
  }

  const cleanId = cleanTrackId(track.sourceId || track.id);
  if (cleanId && /^[a-zA-Z0-9_-]{11}$/.test(cleanId)) {
    return `https://www.youtube.com/watch?v=${cleanId}`;
  }

  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${track.artist} - ${track.title}`)}`;
};

const resolveTrackCanonicalUrl = async (track: Track): Promise<string> => {
  if (track.source === 'SC') {
    if (track.externalUrl && !track.externalUrl.includes('/search?')) {
      return track.externalUrl;
    }
    if (track.sourceId && track.sourceId.startsWith('http')) {
      return track.sourceId;
    }
    const cleanId = cleanTrackId(track.sourceId || track.id);
    if (cleanId && /^\d+$/.test(cleanId) && window.electronAPI?.resolveTrackUrl) {
      try {
        const permalink = await window.electronAPI.resolveTrackUrl(cleanId, 'SC');
        if (permalink) {
          track.externalUrl = permalink;
          void repo.putTrack({ ...track, externalUrl: permalink }).catch(() => {});
          return permalink;
        }
      } catch {}
    }
  }
  return getTrackCanonicalUrl(track);
};

interface TrackContextMenuProps {
  track: Track;
  selectedTracks?: Track[];
  x: number;
  y: number;
  playlists: Playlist[];
  currentPlaylistId?: string;
  onClose: () => void;
  onPlay: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => Promise<boolean> | Promise<void> | boolean | void;
  onRemoveFromPlaylist?: (playlistId: string, trackId: string) => void;
  onCreatePlaylistWithTrack: (track: Track) => void;
  onToggleLike: (trackId: string, track?: Track) => void;
  onSelectArtist?: (artist: string, source?: 'YT' | 'SC', browseId?: string) => void;
}

const getInitialCoords = (clickX: number, clickY: number, menuW = 256, menuH = 360) => {
  const dockHeight = 90;
  const padding = 12;
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 800;

  let left = clickX;
  let top = clickY;

  if (left + menuW > winW - padding) {
    left = Math.max(padding, winW - menuW - padding);
  }
  if (left < padding) {
    left = padding;
  }

  if (top + menuH > winH - dockHeight) {
    top = Math.max(padding, clickY - menuH);
  }
  if (top < padding) {
    top = padding;
  }

  return { top, left };
};

export const TrackContextMenu: React.FC<TrackContextMenuProps> = ({
  track,
  selectedTracks,
  x,
  y,
  playlists,
  currentPlaylistId,
  onClose,
  onPlay,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onCreatePlaylistWithTrack,
  onToggleLike,
  onSelectArtist,
}) => {
  const { t, language } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const [showPlaylistsSubmenu, setShowPlaylistsSubmenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [containingPlaylistIds, setContainingPlaylistIds] = useState<Set<string>>(new Set());

  const activeTracks = selectedTracks && selectedTracks.length > 1 ? selectedTracks : [track];
  const isMulti = activeTracks.length > 1;
  const activeTracksKey = activeTracks.map((item) => item.id).join('|');
  const isCurrentLikedSongs = currentPlaylistId === 'pl-liked';
  const [likedFlags, setLikedFlags] = useState<boolean[]>(() =>
    activeTracks.map((item) => Boolean(item.isLiked || isCurrentLikedSongs))
  );
  const setTracksLiked = useLibraryStore((s) => s.setTracksLiked);

  // Position clamping to prevent overflowing outside the screen (pre-calculated synchronously)
  const [coords, setCoords] = useState(() => getInitialCoords(x, y, 256, 360));

  useEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const menuWidth = 240;
    const menuHeight = rect.height || 280;
    const dockHeight = 84 + 16; // player bar + margins

    let left = x;
    let top = y;

    if (left + menuWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuWidth - 12);
    }
    if (left < 12) {
      left = 12;
    }
    if (top + menuHeight > window.innerHeight - dockHeight) {
      top = Math.max(12, y - menuHeight);
    }
    if (top < 12) {
      top = 12;
    }

    setCoords({ top, left });
  }, [x, y]);

  // Load playlists containing the track(s) and verify canonical Liked Songs membership across ANY playlist
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const resolvedLikedFlags = await repo.getLikedTrackMatches(activeTracks);
        if (isMounted) {
          setLikedFlags(
            resolvedLikedFlags.map((flag, idx) =>
              Boolean(flag || isCurrentLikedSongs || activeTracks[idx]?.isLiked)
            )
          );
        }

        const allLiked = resolvedLikedFlags.length > 0 && resolvedLikedFlags.every(Boolean);

        if (!isMulti) {
          const ids = await repo.getPlaylistIdsForTrack(track.id);
          const set = new Set(ids);
          if (allLiked || track.isLiked || isCurrentLikedSongs) {
            set.add('pl-liked');
          } else {
            set.delete('pl-liked');
          }
          if (isMounted) {
            setContainingPlaylistIds(set);
          }
        } else {
          // For multi-selection, query IDs for each track and keep ones that contain all
          const trackIds = activeTracks.map((t) => t.id);
          const allPlaylistIdsSets = await Promise.all(
            trackIds.map(async (id) => new Set(await repo.getPlaylistIdsForTrack(id)))
          );
          const common = new Set<string>();
          playlists.forEach((pl) => {
            const allContain = allPlaylistIdsSets.every((s) => s.has(pl.id));
            if (allContain) common.add(pl.id);
          });
          if (allLiked || isCurrentLikedSongs) {
            common.add('pl-liked');
          } else {
            common.delete('pl-liked');
          }
          if (isMounted) {
            setContainingPlaylistIds(common);
          }
        }
      } catch (err) {
        console.error('Failed to query containing playlists:', err);
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [activeTracksKey, track.id, track.isLiked, isMulti, isCurrentLikedSongs, playlists]);

  // Click outside, escape, and scroll listener to close
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest?.('#lyrics-panel') ||
          target.closest?.('.lyrics-scroll-container') ||
          menuRef.current?.contains(target))
      ) {
        return;
      }
      onClose();
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [onClose]);

  const dlStatus = useDownloadStore((s) => s.downloads[track.id] || IDLE_DOWNLOAD);
  const startDownload = useDownloadStore((s) => s.startDownload);
  const openDownloadedFile = useDownloadStore((s) => s.openDownloadedFile);

  const likedPlaylist = playlists.find((p) => p.id === 'pl-liked');
  const userPlaylists = playlists.filter((p) => p.id !== 'pl-liked');

  const likedTracksInSelection = activeTracks.filter((_, idx) => Boolean(likedFlags[idx]));
  const unlikedTracksInSelection = activeTracks.filter((_, idx) => !likedFlags[idx]);

  const isWave = currentPlaylistId === 'view-my-wave';
  const canRemoveFromCurrent =
    currentPlaylistId &&
    currentPlaylistId !== 'pl-liked' &&
    currentPlaylistId !== 'home' &&
    !currentPlaylistId.startsWith('artist-') &&
    !currentPlaylistId.startsWith('album-') &&
    !currentPlaylistId.startsWith('mix-');

  const handlePlaylistToggle = (playlistId: string) => {
    const pl = playlists.find((p) => p.id === playlistId);
    const plTitle = pl ? pl.title : 'Playlist';
    const isPresent = containingPlaylistIds.has(playlistId);

    if (playlistId === 'pl-liked') {
      const nextLiked = !isPresent;
      void setTracksLiked(activeTracks, nextLiked).then(() => {
        setLikedFlags(activeTracks.map(() => nextLiked));
      });
      setContainingPlaylistIds((prev) => {
        const next = new Set(prev);
        if (nextLiked) next.add('pl-liked');
        else next.delete('pl-liked');
        return next;
      });
      useToastStore
        .getState()
        .info(
          'Liked Songs',
          nextLiked
            ? isMulti
              ? `Saved ${activeTracks.length} tracks to Liked Songs.`
              : `Saved "${track.title}" to Liked Songs.`
            : isMulti
            ? `Removed ${activeTracks.length} tracks from Liked Songs.`
            : `Removed "${track.title}" from Liked Songs.`
        );
      return;
    }

    if (isMulti) {
      if (isPresent) {
        if (onRemoveFromPlaylist) {
          activeTracks.forEach((t) => onRemoveFromPlaylist(playlistId, t.id));
        }
        setContainingPlaylistIds((prev) => {
          const next = new Set(prev);
          next.delete(playlistId);
          return next;
        });
        useToastStore
          .getState()
          .info('Removed from playlist', `Removed ${activeTracks.length} tracks from "${plTitle}".`);
      } else {
        (async () => {
          let addedCount = 0;
          let skippedCount = 0;
          for (const t of activeTracks) {
            const res = await onAddToPlaylist(playlistId, t);
            if (res !== false) {
              addedCount++;
            } else {
              skippedCount++;
            }
          }
          if (addedCount > 0) {
            setContainingPlaylistIds((prev) => {
              const next = new Set(prev);
              next.add(playlistId);
              return next;
            });
            const skippedMsg = skippedCount > 0 ? ` (${skippedCount} duplicates skipped)` : '';
            useToastStore
              .getState()
              .success('Added to playlist', `Added ${addedCount} tracks to "${plTitle}"${skippedMsg}.`);
          } else if (skippedCount > 0) {
            useToastStore
              .getState()
              .info('Already in playlist', `Selected tracks are already in "${plTitle}".`);
          }
        })();
      }
    } else {
      if (isPresent) {
        if (playlistId === 'pl-liked') {
          onToggleLike(track.id, track);
        } else if (onRemoveFromPlaylist) {
          onRemoveFromPlaylist(playlistId, track.id);
        }
        setContainingPlaylistIds((prev) => {
          const next = new Set(prev);
          next.delete(playlistId);
          return next;
        });
        useToastStore
          .getState()
          .info('Removed from playlist', `Removed "${track.title}" from "${plTitle}".`);
      } else {
        if (playlistId === 'pl-liked') {
          onToggleLike(track.id, track);
          setContainingPlaylistIds((prev) => {
            const next = new Set(prev);
            next.add(playlistId);
            return next;
          });
        } else {
          (async () => {
            const res = await onAddToPlaylist(playlistId, track);
            if (res !== false) {
              setContainingPlaylistIds((prev) => {
                const next = new Set(prev);
                next.add(playlistId);
                return next;
              });
              useToastStore
                .getState()
                .success('Added to playlist', `Added "${track.title}" to "${plTitle}".`);
            }
          })();
        }
      }
    }
  };

  const handleCopyShare = () => {
    const shareUrl = generateTrackShareLink(track);
    navigator.clipboard.writeText(shareUrl).catch(() => {});
    setCopied(true);
    useToastStore.getState().success(
      language === 'ru' ? 'Ссылка на трек скопирована' : 'Track share link copied',
      shareUrl,
      2600
    );
    setTimeout(() => {
      onClose();
    }, 550);
  };

  const handleCopyLink = async () => {
    const url = await resolveTrackCanonicalUrl(track);
    if (url) {
      navigator.clipboard.writeText(url).catch(() => {});
      setCopiedLink(true);
      useToastStore.getState().success(
        language === 'ru' ? 'Ссылка скопирована' : 'Link copied',
        url,
        2500
      );
      setTimeout(() => {
        onClose();
      }, 450);
    } else {
      onClose();
    }
  };

  return (
    <div
      ref={menuRef}
      id="track-context-menu"
      style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
      className="fixed z-[9999] w-64 py-1.5 rounded-2xl bg-white/92 dark:bg-black backdrop-blur-3xl border border-white/95 dark:border-white/10 shadow-[0_15px_40px_rgba(0,0,0,0.18)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.9)] text-[#142347] dark:text-white text-xs font-medium select-none native-context-menu"
    >
      {/* Track / Selection Header preview in menu */}
      <div className="px-3 py-2 border-b border-black/[0.06] dark:border-white/10 mb-1">
        <p className="font-bold text-[13px] truncate text-[#142347] dark:text-white">
          {isMulti ? `${activeTracks.length} tracks selected` : track.title}
        </p>
        <p className="text-[11px] text-[#64748B] dark:text-white/60 truncate">
          {isMulti ? 'Multiple selection' : track.artist}
        </p>
      </div>

      {/* Play Now / Play Selection */}
      <button
        onClick={() => {
          onPlay(track);
          onClose();
        }}
        className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
      >
        <Play size={15} className="text-[#142347] dark:text-white fill-[#142347] dark:fill-white" />
        <span>{isMulti ? `${t.menu.playSelection} (${activeTracks.length})` : t.menu.playNow}</span>
      </button>

      {/* Add to Queue */}
      <button
        onClick={() => {
          usePlayerStore.getState().addToQueue(activeTracks);
          useToastStore.getState().success(
            t.menu.addedToQueue || 'Added to queue',
            isMulti ? `${activeTracks.length} tracks` : `${track.title} — ${track.artist}`,
            2200
          );
          onClose();
        }}
        className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
      >
        <ListPlus size={15} className="text-[#142347] dark:text-white" />
        <span>{isMulti ? `${t.menu.addToQueue} (${activeTracks.length})` : t.menu.addToQueue}</span>
      </button>

      {/* Start Radio (Single track only) */}
      {!isMulti && (
        <button
          onClick={() => {
            usePlayerStore.getState().startTrackRadio(track);
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          <Radio size={15} className="text-[#142347] dark:text-white" />
          <span>{t.menu.startRadio}</span>
        </button>
      )}

      {/* Like / Unlike (works accurately for single, multi, and mixed selections across ANY playlist) */}
      {!isMulti ? (
        <button
          onClick={() => {
            const isLikedNow = likedTracksInSelection.length > 0;
            void setTracksLiked([track], !isLikedNow);
            onClose();
          }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 transition-colors text-left cursor-pointer ${
            likedTracksInSelection.length > 0
              ? 'hover:bg-rose-500/10 text-rose-500'
              : 'hover:bg-black/[0.05] dark:hover:bg-white/10'
          }`}
        >
          <Heart
            size={15}
            className={
              likedTracksInSelection.length > 0
                ? 'text-rose-500 fill-rose-500'
                : 'text-[#64748B] dark:text-white/70'
            }
          />
          <span>
            {likedTracksInSelection.length > 0 ? t.menu.removeFromLiked : t.menu.saveToLiked}
          </span>
        </button>
      ) : (
        <>
          {unlikedTracksInSelection.length > 0 && (
            <button
              onClick={() => {
                const count = unlikedTracksInSelection.length;
                void setTracksLiked(unlikedTracksInSelection, true);
                useToastStore
                  .getState()
                  .success('Liked Songs', `Saved ${count} tracks to Liked Songs.`);
                onClose();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
            >
              <Heart size={15} className="text-[#64748B] dark:text-white/70" />
              <span>{`${t.menu.saveToLiked} (${unlikedTracksInSelection.length})`}</span>
            </button>
          )}
          {likedTracksInSelection.length > 0 && (
            <button
              onClick={() => {
                const count = likedTracksInSelection.length;
                void setTracksLiked(likedTracksInSelection, false);
                useToastStore
                  .getState()
                  .info('Liked Songs', `Removed ${count} tracks from Liked Songs.`);
                onClose();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500 transition-colors text-left cursor-pointer"
            >
              <Heart size={15} className="text-rose-500 fill-rose-500" />
              <span>{`${t.menu.removeFromLiked} (${likedTracksInSelection.length})`}</span>
            </button>
          )}
        </>
      )}

      {/* Remove from custom playlist if inside one */}
      {canRemoveFromCurrent && onRemoveFromPlaylist && (
        <button
          onClick={() => {
            if (isWave) {
              if (isMulti) {
                activeTracks.forEach((t) => onRemoveFromPlaylist(currentPlaylistId!, t.id));
                useToastStore
                  .getState()
                  .info(t.wave?.title || 'Моя волна', `Удалено ${activeTracks.length} треков`);
              } else {
                onRemoveFromPlaylist(currentPlaylistId!, track.id);
                useToastStore
                  .getState()
                  .info(t.wave?.title || 'Моя волна', t.wave?.removeFromWave || 'Трек удален из Моей волны');
              }
            } else {
              if (isMulti) {
                activeTracks.forEach((t) => onRemoveFromPlaylist(currentPlaylistId!, t.id));
                useToastStore
                  .getState()
                  .info('Removed', `Removed ${activeTracks.length} tracks from this playlist.`);
              } else {
                onRemoveFromPlaylist(currentPlaylistId!, track.id);
              }
            }
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500 transition-colors text-left cursor-pointer"
        >
          <Trash2 size={15} />
          <span>
            {isWave
              ? isMulti
                ? `${t.wave?.removeFromWave || 'Удалить из Моей волны'} (${activeTracks.length})`
                : t.wave?.removeFromWave || 'Удалить из Моей волны'
              : isMulti
              ? `${t.menu.removeFromPlaylist} (${activeTracks.length})`
              : t.menu.removeFromPlaylist}
          </span>
        </button>
      )}

      <div className="h-px bg-black/[0.06] dark:bg-white/10 my-1" />

      {/* Add to Playlist (with submenu and toggle checkmarks) */}
      <div
        className="relative"
        onMouseEnter={() => setShowPlaylistsSubmenu(true)}
        onMouseLeave={() => setShowPlaylistsSubmenu(false)}
      >
        <button
          onClick={() => setShowPlaylistsSubmenu((prev) => !prev)}
          className="w-full flex items-center justify-between px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <Plus size={15} className="text-[#64748B] dark:text-white/70" />
            <span>{isMulti ? `${t.menu.addToPlaylist} (${activeTracks.length})` : t.menu.addToPlaylist}</span>
          </div>
          <ChevronRight size={14} className="text-[#94A3B8] dark:text-white/40" />
        </button>

        {/* Submenu of playlists with toggle checkmarks */}
        {showPlaylistsSubmenu && (
          <div
            className={`absolute top-0 ${
              coords.left + 256 + 220 > window.innerWidth - 10 ? 'right-full -mr-1' : 'left-full -ml-1'
            } w-52 py-1.5 rounded-2xl bg-white/95 dark:bg-black backdrop-blur-3xl border border-white/95 dark:border-white/10 shadow-[0_15px_40px_rgba(0,0,0,0.18)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.9)] max-h-56 overflow-y-auto z-50`}
          >
            <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] dark:text-white/50">
              {t.menu.playlistsHeader}
            </div>
            {likedPlaylist && (
              <button
                onClick={() => handlePlaylistToggle('pl-liked')}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer text-rose-500 font-medium"
              >
                <div className="flex items-center gap-2 truncate pr-2">
                  <Heart size={13} fill="currentColor" />
                  <span className="truncate">Liked Songs</span>
                </div>
                {containingPlaylistIds.has('pl-liked') && (
                  <Check size={14} className="text-[#142347] dark:text-white shrink-0" />
                )}
              </button>
            )}
            {userPlaylists.length === 0 && !likedPlaylist ? (
              <div className="px-3 py-2 text-[11px] text-[#94A3B8] dark:text-white/50 italic">
                {t.menu.noPlaylistsYet}
              </div>
            ) : (
              userPlaylists.map((pl) => {
                const isTrackInPl = containingPlaylistIds.has(pl.id);
                return (
                  <button
                    key={pl.id}
                    onClick={() => handlePlaylistToggle(pl.id)}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer text-[#142347] dark:text-white"
                  >
                    <span className="truncate pr-2">{pl.title}</span>
                    {isTrackInPl && (
                      <Check size={14} className="text-[#142347] dark:text-white shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Create Playlist with this track / selection */}
      <button
        onClick={() => {
          onCreatePlaylistWithTrack(track);
          onClose();
        }}
        className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left text-[#142347] dark:text-white font-semibold cursor-pointer"
      >
        <FolderPlus size={15} className="text-[#142347] dark:text-white" />
        <span>{isMulti ? `${t.menu.createPlaylistWithSelection} (${activeTracks.length})` : t.menu.createPlaylistWithTrack}</span>
      </button>

      <div className="h-px bg-black/[0.06] dark:bg-white/10 my-1" />

      {/* Download Options */}
      {isMulti ? (
        <button
          onClick={() => {
            activeTracks.forEach((t) => startDownload(t, 'mp3'));
            useToastStore
              .getState()
              .info('Batch Download', `Queued ${activeTracks.length} tracks for download.`);
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          <Download size={15} className="text-[#64748B] dark:text-white/70" />
          <span>{t.menu.downloadSelection} ({activeTracks.length})</span>
        </button>
      ) : dlStatus.status === 'completed' ? (
        <>
          <button
            onClick={() => {
              openDownloadedFile(track);
              onClose();
            }}
            className="w-full flex items-center justify-between px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left text-[#142347] dark:text-white font-medium cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Check size={15} />
              <span>{t.menu.showDownloadedFile}</span>
            </div>
          </button>
          <button
            onClick={() => {
              useDownloadStore.getState().removeDownload(track);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500 transition-colors text-left cursor-pointer"
          >
            <Trash2 size={15} />
            <span>{t.menu.removeFromDownloads}</span>
          </button>
        </>
      ) : dlStatus.status === 'downloading' ? (
        <>
          <div className="w-full flex items-center justify-between px-3 py-2 text-[#142347] dark:text-white font-semibold text-[11px]">
            <div className="flex items-center gap-2">
              <Loader2 size={14} className="animate-spin shrink-0" />
              <span>Downloading ({Math.round(dlStatus.progress)}%)</span>
            </div>
          </div>
          <button
            onClick={() => {
              useDownloadStore.getState().pauseTrack(track.id);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 text-amber-500 transition-colors text-left cursor-pointer"
          >
            <Pause size={14} />
            <span>{t.menu.pauseDownload}</span>
          </button>
          <button
            onClick={() => {
              useDownloadStore.getState().cancelTrack(track.id);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500 transition-colors text-left cursor-pointer"
          >
            <X size={14} />
            <span>{t.menu.cancelDownload}</span>
          </button>
        </>
      ) : dlStatus.status === 'queued' ? (
        <>
          <div className="w-full flex items-center justify-between px-3 py-2 text-[#64748B] dark:text-white/70 font-semibold text-[11px]">
            <div className="flex items-center gap-2">
              <Clock size={14} className="animate-pulse shrink-0" />
              <span>{t.menu.downloadQueue}</span>
            </div>
          </div>
          <button
            onClick={() => {
              useDownloadStore.getState().pauseTrack(track.id);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 text-amber-500 transition-colors text-left cursor-pointer"
          >
            <Pause size={14} />
            <span>{t.menu.pauseDownload}</span>
          </button>
          <button
            onClick={() => {
              useDownloadStore.getState().cancelTrack(track.id);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500 transition-colors text-left cursor-pointer"
          >
            <X size={14} />
            <span>{t.menu.cancelDownload}</span>
          </button>
        </>
      ) : dlStatus.status === 'paused' ? (
        <>
          <div className="w-full flex items-center justify-between px-3 py-2 text-amber-500 font-semibold text-[11px]">
            <div className="flex items-center gap-2">
              <Pause size={14} className="shrink-0" />
              <span>Download paused</span>
            </div>
          </div>
          <button
            onClick={() => {
              useDownloadStore.getState().resumeTrack(track.id);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 text-[#142347] dark:text-white font-medium transition-colors text-left cursor-pointer"
          >
            <Play size={14} fill="currentColor" />
            <span>{t.menu.resumeDownload}</span>
          </button>
          <button
            onClick={() => {
              useDownloadStore.getState().cancelTrack(track.id);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500 transition-colors text-left cursor-pointer"
          >
            <X size={14} />
            <span>{t.menu.cancelDownload}</span>
          </button>
        </>
      ) : (
        <button
          onClick={() => {
            startDownload(track, 'mp3');
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          <Download size={15} className="text-[#64748B] dark:text-white/70" />
          <span>{t.menu.downloadMp3}</span>
        </button>
      )}

      <div className="h-px bg-black/[0.06] dark:bg-white/10 my-1" />

      {/* Go to Artist (Single track only) */}
      {!isMulti &&
        onSelectArtist &&
        track.artist &&
        !['song', 'video', 'ep', 'single', 'unknown', 'various artists'].includes(
          track.artist.toLowerCase().trim()
        ) && (
          <button
            onClick={() => {
              onSelectArtist(track.artist, track.source === 'SC' ? 'SC' : 'YT', track.artistBrowseId);
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
          >
            <User size={15} className="text-[#64748B] dark:text-white/70" />
            <span>{t.menu.viewArtist} ({track.artist})</span>
          </button>
        )}

      {/* Re-resolve track (Single track only) */}
      {!isMulti && typeof window !== 'undefined' && Boolean(window.electronAPI?.reResolveTrack) && (
        <button
          onClick={() => {
            const targetTrack = track;
            const prevSourceId = cleanTrackId(targetTrack.sourceId || targetTrack.id);
            const isRu = language === 'ru';
            useToastStore
              .getState()
              .info(
                isRu ? 'Перепоиск трека' : 'Re-resolving track',
                `${targetTrack.artist} — ${targetTrack.title}`
              );
            onClose();

            void (async () => {
              try {
                const res = await window.electronAPI!.reResolveTrack!({
                  title: targetTrack.title,
                  artist: targetTrack.artist,
                  artists: targetTrack.artists,
                  durationSec: targetTrack.durationSec || 0,
                  excludeSourceIds: prevSourceId ? [prevSourceId] : [],
                });

                if (!res?.matched || !res.track?.sourceId) {
                  useToastStore
                    .getState()
                    .warning(
                      isRu ? 'Другой источник не найден' : 'No alternative found',
                      isRu
                        ? 'Подходящий вариант не найден на YouTube и SoundCloud'
                        : 'No matching version found on YouTube or SoundCloud'
                    );
                  return;
                }

                const matched = res.track;
                const patch: Partial<Track> = {
                  sourceId: matched.sourceId,
                  source: matched.source,
                  sourceLabel: matched.sourceLabel,
                  externalUrl: matched.externalUrl || targetTrack.externalUrl,
                  durationSec: matched.durationSec || targetTrack.durationSec,
                  duration: matched.duration || targetTrack.duration,
                };

                // Persist to IndexedDB
                try {
                  await db.tracks.update(targetTrack.id, patch);
                  const updatedRow = await db.tracks.get(targetTrack.id);
                  if (updatedRow) {
                    const canonical = toCanonicalCloudTrack(updatedRow as any);
                    if (canonical) {
                      const pts = await db.playlistTracks.where('trackId').equals(targetTrack.id).toArray();
                      for (const pt of pts) {
                        await enqueueSyncOp({
                          type: 'add_track',
                          playlistClientId: pt.playlistId,
                          track: canonical,
                          position: pt.position,
                          addedAt: pt.addedAt,
                        });
                      }
                    }
                  }
                } catch {}

                const updatedTrack: Track = { ...targetTrack, ...patch };

                // Refresh in-memory playlist tracks view
                useLibraryStore.setState((state) => ({
                  currentPlaylistTracks: state.currentPlaylistTracks.map((tItem) =>
                    tItem.id === targetTrack.id ? { ...tItem, ...patch } : tItem
                  ),
                }));

                // Refresh player queue & reload stream if this track is currently active
                const player = usePlayerStore.getState();
                const updatedQueue = player.queue.map((qItem) =>
                  qItem.id === targetTrack.id ? { ...qItem, ...patch } : qItem
                );
                const isActive = player.activeTrack?.id === targetTrack.id;
                usePlayerStore.setState({
                  queue: updatedQueue,
                  ...(isActive ? { activeTrack: updatedTrack } : {}),
                });

                if (isActive) {
                  void usePlayerStore.getState().playTrack(updatedTrack, updatedQueue);
                }

                useToastStore
                  .getState()
                  .success(
                    isRu ? 'Трек перенайден' : 'Track re-resolved',
                    `${matched.matchedTitle || targetTrack.title} (${matched.source})`
                  );
              } catch (err) {
                console.warn('[TrackContextMenu] Re-resolve failed:', err);
                useToastStore
                  .getState()
                  .error(
                    isRu ? 'Ошибка перепоиска' : 'Re-resolve failed',
                    isRu ? 'Не удалось найти замену для трека' : 'Could not re-resolve this track'
                  );
              }
            })();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          <RefreshCw size={15} className="text-[#64748B] dark:text-white/70" />
          <span>{language === 'ru' ? 'Перенайти трек' : 'Re-resolve track'}</span>
        </button>
      )}

      {/* Open Link in Browser (Single track only) */}
      {!isMulti && (
        <button
          onClick={async () => {
            const url = await resolveTrackCanonicalUrl(track);
            if (url) {
              if (window.electronAPI?.openExternal) {
                window.electronAPI.openExternal(url);
              } else {
                window.open(url, '_blank', 'noopener,noreferrer');
              }
            }
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          <ExternalLink size={15} className="text-[#64748B] dark:text-white/70" />
          <span>{t.menu.openInBrowser}</span>
        </button>
      )}

      {/* Copy Link (Single track only) */}
      {!isMulti && (
        <button
          onClick={handleCopyLink}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          {copiedLink ? (
            <>
              <Check size={15} className="text-[#142347] dark:text-white" />
              <span className="text-[#142347] dark:text-white font-bold">{t.menu.copied}</span>
            </>
          ) : (
            <>
              <Link2 size={15} className="text-[#64748B] dark:text-white/70" />
              <span>{language === 'ru' ? 'Скопировать ссылку' : 'Copy Link'}</span>
            </>
          )}
        </button>
      )}

      {/* Share Otofy Link (Single track only) */}
      {!isMulti && (
        <button
          onClick={handleCopyShare}
          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
        >
          {copied ? (
            <>
              <Check size={15} className="text-[#142347] dark:text-white" />
              <span className="text-[#142347] dark:text-white font-bold">{t.menu.copied}</span>
            </>
          ) : (
            <>
              <Share2 size={15} className="text-[#64748B] dark:text-white/70" />
              <span>{language === 'ru' ? 'Поделиться ссылкой (Otofy)' : 'Share link (Otofy)'}</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};
