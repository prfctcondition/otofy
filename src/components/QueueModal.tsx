import React, { useEffect, useState } from 'react';
import { CoverImage } from './CoverImage';
import { ListMusic, X, Play, Trash2, Music, Volume2, FolderPlus, Plus, GripVertical } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useContextMenuStore } from '../store/contextMenuStore';
import { useToastStore } from '../store/toastStore';
import { useTranslation } from '../i18n';
import type { Track } from '../types';
import { PlaceholderArtwork } from './PlaceholderArtwork';

interface QueueModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const QueueModal: React.FC<QueueModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation();
  const createPlaylistFromTracks = useLibraryStore((state) => state.createPlaylistFromTracks);
  const playlists = useLibraryStore((state) => state.playlists);
  const addTrackToPlaylist = useLibraryStore((state) => state.addTrackToPlaylist);
  const openCreatePlaylistModal = useLibraryStore((state) => state.openCreatePlaylistModal);
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [isAddQueueOpen, setIsAddQueueOpen] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{ index: number; position: 'above' | 'below' } | null>(null);
  const isLtGuest = useCloudAccountStore((s) => s.ltRole === 'guest');

  const userPlaylists = React.useMemo(() => {
    return playlists.filter((p) => p.type === 'Playlist' && p.creator !== 'System');
  }, [playlists]);

  const handleAddTrackToPlaylist = async (playlistId: string, track: Track) => {
    await addTrackToPlaylist(playlistId, track);
    setOpenDropdownId(null);
    const target = playlists.find((p) => p.id === playlistId);
    const toastTitle = t.queueModal?.trackAddedToast || 'Track added';
    const toastDesc = (t.queueModal?.trackAddedToastDesc || 'Added "{title}" to {playlist}')
      .replace('{title}', track.title)
      .replace('{playlist}', target?.title || 'playlist');
    useToastStore.getState().success(toastTitle, toastDesc);
  };

  const handleAddAllQueueToPlaylist = async (playlistId: string) => {
    if (queue.length === 0) return;
    const target = playlists.find((p) => p.id === playlistId);
    let addedCount = 0;
    for (const track of queue) {
      const added = await addTrackToPlaylist(playlistId, track);
      if (added !== false) {
        addedCount++;
      }
    }
    setIsAddQueueOpen(false);
    const toastTitle = t.queueModal?.queueAddedToast || 'Queue Added';
    const toastDesc = (t.queueModal?.queueAddedToastDesc || 'Added {count} tracks to "{playlist}"')
      .replace('{count}', String(addedCount))
      .replace('{playlist}', target?.title || 'playlist');
    useToastStore.getState().success(toastTitle, toastDesc);
  };

  const handleCreateNewPlaylistFromQueue = () => {
    setIsAddQueueOpen(false);
    onClose();
    openCreatePlaylistModal(queue);
  };
  const {
    queue,
    queueIndex,
    activeTrack,
    isPlaying,
    jumpToQueueIndex,
    removeFromQueue,
    reorderQueue,
    clearManualQueue,
    clearQueue,
  } = usePlayerStore(
    useShallow((s) => ({
      queue: s.queue,
      queueIndex: s.queueIndex,
      activeTrack: s.activeTrack,
      isPlaying: s.isPlaying,
      jumpToQueueIndex: s.jumpToQueueIndex,
      removeFromQueue: s.removeFromQueue,
      reorderQueue: s.reorderQueue,
      clearManualQueue: s.clearManualQueue,
      clearQueue: s.clearQueue,
    }))
  );
  const selectedPlaylistId = useLibraryStore((s) => s.selectedPlaylistId);
  const viewingPlaylist = useLibraryStore((s) => s.viewingPlaylist);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const currentPlaying = activeTrack || queue[queueIndex];
  const upcomingEntries = queue.slice(queueIndex + 1).map((track, idx) => ({
    track,
    actualIndex: queueIndex + 1 + idx,
  }));
  const manualEntries = upcomingEntries.filter(
    ({ track }) => Boolean(track.isManualQueue || track.isSongRequest)
  );
  const contextEntries = upcomingEntries.filter(
    ({ track }) => !track.isManualQueue && !track.isSongRequest
  );
  const activeContextName =
    viewingPlaylist?.title ||
    playlists.find((p) => p.id === selectedPlaylistId)?.title ||
    currentPlaying?.album ||
    'Playlist';

  const handleSaveAsPlaylist = async () => {
    if (queue.length === 0) return;
    const dateStr = new Date().toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
    const defaultTitle = `Queue Mix · ${dateStr}`;
    const newPl = await createPlaylistFromTracks(defaultTitle, queue);
    onClose();
    useContextMenuStore.getState().openEditPlaylist(newPl);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-black/85 backdrop-blur-md animate-in fade-in duration-150 p-4 select-none"
      onClick={() => {
        setOpenDropdownId(null);
        setIsAddQueueOpen(false);
        onClose();
      }}
    >
      <div
        className="bg-white/95 dark:bg-black backdrop-blur-3xl border border-white dark:border-white/10 rounded-3xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden relative shadow-[0_25px_60px_rgba(0,0,0,0.22),inset_0_1px_2px_#FFFFFF] dark:shadow-[0_25px_60px_rgba(0,0,0,0.9)]"
        onClick={(e) => {
          e.stopPropagation();
          setOpenDropdownId(null);
          setIsAddQueueOpen(false);
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#142347] dark:bg-white text-white dark:text-black flex items-center justify-center shadow-md">
              <ListMusic size={20} />
            </div>
            <div>
              <h2 className="text-xl font-bold text-[#142347] dark:text-white leading-tight">
                {t.queueModal?.title || 'Play Queue'}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-white/60">
                {(t.queueModal?.activeQueueCount || '{count} tracks in active queue').replace('{count}', String(queue.length))}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {queue.length > 0 && !isLtGuest && (
              <div className="relative">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenDropdownId(null);
                    setIsAddQueueOpen((prev) => !prev);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black shadow-xs hover:shadow transition-all cursor-pointer"
                  title={t.queueModal?.addToPlaylist || 'Add to playlist'}
                >
                  <FolderPlus size={14} />
                  <span>{t.queueModal?.addToPlaylist || 'Add to playlist'}</span>
                </button>

                {isAddQueueOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 top-full mt-2 w-64 max-h-72 overflow-y-auto py-2 rounded-2xl bg-white dark:bg-black border border-slate-200 dark:border-white/10 shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-100 custom-scrollbar"
                  >
                    <div className="px-3.5 pb-1.5 mb-1 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-white/50">
                        {(t.queueModal?.addQueueCount || 'Add Queue ({count})').replace('{count}', String(queue.length))}
                      </span>
                    </div>

                    <button
                      onClick={() => handleCreateNewPlaylistFromQueue()}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-xs font-bold text-[#142347] dark:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <div className="w-6 h-6 rounded-lg bg-[#142347]/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                        <Plus size={14} className="text-[#142347] dark:text-white" />
                      </div>
                      <span className="truncate">{t.queueModal?.createNewPlaylist || 'Create new playlist'}</span>
                    </button>

                    <div className="my-1.5 border-t border-slate-100 dark:border-white/10" />

                    <div className="px-3.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-white/40">
                      {t.queueModal?.existingPlaylists || 'Existing Playlists'}
                    </div>

                    {userPlaylists.length === 0 ? (
                      <div className="px-3.5 py-2 text-xs text-slate-400 dark:text-white/40 italic">
                        {t.queueModal?.noPlaylistsYet || 'No playlists created yet'}
                      </div>
                    ) : (
                      userPlaylists.map((pl) => (
                        <button
                          key={pl.id}
                          onClick={() => handleAddAllQueueToPlaylist(pl.id)}
                          className="w-full flex items-center justify-between px-3.5 py-2 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          <span className="truncate pr-2">{pl.title}</span>
                          <span className="text-[10px] text-slate-400 dark:text-white/40 shrink-0 font-normal">
                            {pl.songCount} {pl.songCount === 1 ? 'song' : 'songs'}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
            {queue.length > 1 && !isLtGuest && (
              <button
                onClick={clearQueue}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-slate-600 dark:text-white/70 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 border border-slate-200/80 dark:border-white/10 hover:border-red-200 dark:hover:border-red-900 transition-colors cursor-pointer"
                title={t.queueModal?.clearQueueTooltip || 'Clear upcoming tracks from queue'}
              >
                <Trash2 size={13} />
                <span>{t.queueModal?.clearQueue || 'Clear Queue'}</span>
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="w-9 h-9 rounded-full bg-slate-100/80 dark:bg-white/10 hover:bg-slate-200/80 dark:hover:bg-white/20 text-slate-600 dark:text-white/80 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              title={t.queueModal?.close || 'Close'}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6">
          {/* Currently Playing Track */}
          {currentPlaying && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-white/60">
                  {t.queueModal?.nowPlaying || 'Now Playing'}
                </span>
                {isPlaying && (
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[#142347] dark:text-white bg-slate-100 dark:bg-white/10 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-white/15">
                    <Volume2 size={13} className="animate-pulse" />
                    {t.queueModal?.playing || 'Playing'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 shadow-xs relative">
                <div className="relative w-12 h-12 rounded-xl overflow-hidden shadow-sm shrink-0 border border-white dark:border-white/10">
                  {currentPlaying.artworkUrl ? (
                    <CoverImage
                      src={currentPlaying.artworkUrl}
                      alt={currentPlaying.title}
                      tier="thumb"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <PlaceholderArtwork
                      icon={currentPlaying.iconName || 'music'}
                      gradientFrom={currentPlaying.gradientFrom || '#334155'}
                      gradientTo={currentPlaying.gradientTo || '#142347'}
                      size={48}
                      rounded="rounded-xl"
                    />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h4 className="text-sm font-bold text-[#142347] dark:text-white truncate">
                      {currentPlaying.title}
                    </h4>
                    {currentPlaying.isSongRequest && currentPlaying.requestedBy && (
                      <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase bg-[#142347] text-white dark:bg-white dark:text-black">
                        REQ · @{currentPlaying.requestedBy}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-white/70 truncate mt-0.5">
                    {currentPlaying.artist}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-semibold text-slate-500 dark:text-white/60 tabular-nums">
                    {currentPlaying.duration}
                  </span>
                  {!isLtGuest && (
                  <div className="relative">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenDropdownId(openDropdownId === 'now-playing' ? null : 'now-playing');
                      }}
                      className="p-1.5 rounded-lg text-slate-500 dark:text-white/60 hover:text-[#142347] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/15 transition-all cursor-pointer"
                      title={t.queueModal?.addToPlaylist || 'Add to playlist'}
                    >
                      <FolderPlus size={15} />
                    </button>
                    {openDropdownId === 'now-playing' && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-full mt-1.5 w-48 max-h-52 overflow-y-auto py-1.5 rounded-xl bg-white dark:bg-black border border-slate-200 dark:border-white/10 shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-100 custom-scrollbar"
                      >
                        <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-white/50 border-b border-slate-100 dark:border-white/10">
                          {t.queueModal?.addToPlaylist || 'Add to Playlist'}
                        </div>
                        {userPlaylists.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-slate-400 dark:text-white/40 italic">
                            {t.queueModal?.noPlaylistsYet || 'No playlists created yet'}
                          </div>
                        ) : (
                          userPlaylists.map((pl) => (
                            <button
                              key={pl.id}
                              onClick={() => handleAddTrackToPlaylist(pl.id, currentPlaying)}
                              className="w-full px-3 py-1.5 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100 dark:hover:bg-white/10 truncate transition-colors cursor-pointer"
                            >
                              {pl.title}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Upcoming Tracks in Queue — Spotify-style split: "Next in queue" + "Next from: ..." */}
          {upcomingEntries.length === 0 ? (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-white/60">
                  {(t.queueModal?.nextInQueue || 'Next in Queue ({count})').replace('{count}', '0')}
                </span>
              </div>
              <div className="py-8 text-center text-slate-500 dark:text-white/60 text-xs flex flex-col items-center justify-center gap-2 border border-dashed border-slate-200 dark:border-white/10 rounded-2xl bg-slate-50/50 dark:bg-white/[0.03]">
                <Music size={24} className="text-slate-400 dark:text-white/40 opacity-60" />
                <span>{t.queueModal?.queueEmpty || 'Queue is empty. Select any playlist or track to queue more songs.'}</span>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {(() => {
                const renderQueueRow = (track: Track, actualIndex: number, displayNum: number) => {
                  const isDraggingThis = draggedIndex === actualIndex;
                  const showLineAbove = dropTarget?.index === actualIndex && dropTarget.position === 'above';
                  const showLineBelow = dropTarget?.index === actualIndex && dropTarget.position === 'below';
                  return (
                    <div
                      key={`${track.id}-${actualIndex}`}
                      draggable={!isLtGuest}
                      onDragStart={(e) => {
                        if (isLtGuest) {
                          e.preventDefault();
                          return;
                        }
                        setDraggedIndex(actualIndex);
                        e.dataTransfer.effectAllowed = 'move';
                        try {
                          e.dataTransfer.setData('text/plain', String(actualIndex));
                        } catch {}
                      }}
                      onDragOver={(e) => {
                        if (isLtGuest || draggedIndex === null || draggedIndex === actualIndex) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
                        if (dropTarget?.index !== actualIndex || dropTarget.position !== position) {
                          setDropTarget({ index: actualIndex, position });
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          if (dropTarget?.index === actualIndex) {
                            setDropTarget(null);
                          }
                        }
                      }}
                      onDrop={(e) => {
                        if (isLtGuest || draggedIndex === null) return;
                        e.preventDefault();
                        const fromIdx = draggedIndex;
                        let targetIdx = actualIndex;
                        if (dropTarget?.position === 'below') {
                          targetIdx = fromIdx < actualIndex ? actualIndex : actualIndex + 1;
                        } else {
                          targetIdx = fromIdx < actualIndex ? actualIndex - 1 : actualIndex;
                        }
                        targetIdx = Math.max(queueIndex + 1, Math.min(queue.length - 1, targetIdx));
                        if (fromIdx !== targetIdx) {
                          reorderQueue(fromIdx, targetIdx);
                        }
                        setDraggedIndex(null);
                        setDropTarget(null);
                      }}
                      onDragEnd={() => {
                        setDraggedIndex(null);
                        setDropTarget(null);
                      }}
                      title={isLtGuest ? t.player.ltGuestLocked : undefined}
                      className={`relative group flex items-center justify-between gap-3 p-2 rounded-xl transition-all border border-transparent ${
                        isLtGuest
                          ? 'opacity-80 cursor-not-allowed'
                          : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.06] hover:border-slate-200/60 dark:hover:border-white/10'
                      } ${isDraggingThis ? 'opacity-40 scale-[0.99]' : ''} ${
                        showLineAbove
                          ? 'before:content-[""] before:absolute before:top-[-3px] before:left-2 before:right-2 before:h-[2.5px] before:bg-[#142347] dark:before:bg-white before:rounded-full before:z-20'
                          : ''
                      } ${
                        showLineBelow
                          ? 'after:content-[""] after:absolute after:bottom-[-3px] after:left-2 after:right-2 after:h-[2.5px] after:bg-[#142347] dark:after:bg-white after:rounded-full after:z-20'
                          : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {!isLtGuest && (
                          <span
                            className="text-slate-300 dark:text-white/25 group-hover:text-slate-500 dark:group-hover:text-white/60 cursor-grab active:cursor-grabbing shrink-0 transition-colors"
                            title="Drag to reorder"
                          >
                            <GripVertical size={14} />
                          </span>
                        )}
                        <span className={`w-5 text-center text-xs font-bold text-slate-400 dark:text-white/50 ${isLtGuest ? '' : 'group-hover:hidden'}`}>
                          {displayNum}
                        </span>
                        {!isLtGuest && (
                          <button
                            onClick={() => jumpToQueueIndex(actualIndex)}
                            className="w-5 hidden group-hover:flex items-center justify-center text-[#142347] dark:text-white hover:scale-110 transition-transform cursor-pointer"
                            title={t.queueModal?.playNow || 'Play now'}
                          >
                            <Play size={14} fill="currentColor" />
                          </button>
                        )}

                        <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 border border-slate-200 dark:border-white/10 shadow-2xs">
                          {track.artworkUrl ? (
                            <CoverImage
                              src={track.artworkUrl}
                              alt={track.title}
                              tier="thumb"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <PlaceholderArtwork
                              icon={track.iconName || 'music'}
                              gradientFrom={track.gradientFrom || '#334155'}
                              gradientTo={track.gradientTo || '#142347'}
                              size={40}
                              rounded="rounded-lg"
                            />
                          )}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="text-xs font-bold text-[#142347] dark:text-white truncate group-hover:text-black dark:group-hover:text-white transition-colors">
                              {track.title}
                            </p>
                            {track.isSongRequest && track.requestedBy && (
                              <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold tracking-wide uppercase bg-[#142347]/10 text-[#142347] dark:bg-white/15 dark:text-white border border-[#142347]/15 dark:border-white/20">
                                REQ · @{track.requestedBy}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-white/60 truncate mt-0.5">
                            {track.artist}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs text-slate-500 dark:text-white/60 tabular-nums">
                          {track.duration}
                        </span>

                        {!isLtGuest && (
                          <>
                            <div className="relative">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenDropdownId(openDropdownId === `queue-${actualIndex}` ? null : `queue-${actualIndex}`);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-slate-400 dark:text-white/50 hover:text-[#142347] dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/10 transition-all cursor-pointer"
                                title={t.queueModal?.addToPlaylist || 'Add to playlist'}
                              >
                                <FolderPlus size={14} />
                              </button>

                              {openDropdownId === `queue-${actualIndex}` && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="absolute right-0 top-full mt-1.5 w-48 max-h-52 overflow-y-auto py-1.5 rounded-xl bg-white dark:bg-black border border-slate-200 dark:border-white/10 shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-100 custom-scrollbar"
                                >
                                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-white/50 border-b border-slate-100 dark:border-white/10">
                                    {t.queueModal?.addToPlaylist || 'Add to Playlist'}
                                  </div>
                                  {userPlaylists.length === 0 ? (
                                    <div className="px-3 py-2 text-xs text-slate-400 dark:text-white/40 italic">
                                      {t.queueModal?.noPlaylistsYet || 'No playlists created yet'}
                                    </div>
                                  ) : (
                                    userPlaylists.map((pl) => (
                                      <button
                                        key={pl.id}
                                        onClick={() => handleAddTrackToPlaylist(pl.id, track)}
                                        className="w-full px-3 py-1.5 text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-slate-100 dark:hover:bg-white/10 truncate transition-colors cursor-pointer"
                                      >
                                        {pl.title}
                                      </button>
                                    ))
                                  )}
                                </div>
                              )}
                            </div>

                            <button
                              onClick={() => removeFromQueue(actualIndex)}
                              className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-slate-400 dark:text-white/50 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-all cursor-pointer"
                              title={t.queueModal?.removeFromQueue || 'Remove from queue'}
                            >
                              <X size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                };

                return (
                  <>
                    {manualEntries.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#142347] dark:text-white">
                            {(t.queueModal?.nextInQueue || 'Next in Queue ({count})').replace('{count}', String(manualEntries.length))}
                          </span>
                          {!isLtGuest && manualEntries.some((e) => e.track.isManualQueue) && (
                            <button
                              type="button"
                              onClick={clearManualQueue}
                              className="text-[11px] font-semibold text-slate-500 dark:text-white/60 hover:text-[#142347] dark:hover:text-white transition-colors cursor-pointer"
                            >
                              {t.queueModal?.clearQueue || 'Clear queue'}
                            </button>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          {manualEntries.map(({ track, actualIndex }, idx) =>
                            renderQueueRow(track, actualIndex, idx + 1)
                          )}
                        </div>
                      </div>
                    )}

                    {contextEntries.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-white/60 truncate">
                            {manualEntries.length > 0
                              ? `Next from: ${activeContextName}`
                              : (t.queueModal?.nextInQueue || 'Next in Queue ({count})').replace('{count}', String(contextEntries.length))}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {contextEntries.map(({ track, actualIndex }, idx) =>
                            renderQueueRow(track, actualIndex, idx + 1)
                          )}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
