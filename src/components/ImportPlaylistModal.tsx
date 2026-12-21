import React, { useState, useEffect, useRef } from 'react';
import { CoverImage } from './CoverImage';
import {
  Download,
  X,
  Minus,
  AlertCircle,
  CheckCircle2,
  Check,
  Music,
  Share2,
  Loader2,
  Sparkles,
  ExternalLink,
  FolderArchive,
  ArrowUpRight,
} from 'lucide-react';
import { SpotifyLogo, YouTubeMusicLogo, SoundCloudLogo } from './PlatformLogos';
import { parseOtofyBackupFile } from '../services/backupService';
import { useLibraryStore } from '../store/libraryStore';
import { useImportStore, type ImportSourceTab } from '../store/importStore';
import { useTranslation } from '../i18n';

interface ImportPlaylistModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ImportPlaylistModal: React.FC<ImportPlaylistModalProps> = ({ isOpen, onClose }) => {
  const { t, language } = useTranslation();
  const isRu = language === 'ru';
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const initialTab = useLibraryStore((state) => state.importModalInitialTab);

  const {
    activeTab,
    inputValue,
    isInspecting,
    isImporting,
    isMatching,
    spotifyStage,
    createdPlaylistId,
    error,
    closeWarning,
    success,
    successMessage,
    otofyData,
    remoteData,
    spotifyData,
    otoData,
    otoFileName,
    matchProgress,
    directImportProgress,
    otoProgress,
    setActiveTab,
    syncInitialTab,
    setInputValue,
    setError,
    setCloseWarning,
    setOtoFile,
    clearOtoFile,
    inspectSource,
    startSpotifyMatchAndImport,
    startDirectImport,
    startOtoImport,
    minimizeToBackground,
    cancelOrDismissImport,
    openCreatedPlaylist,
  } = useImportStore();

  const isActiveImport = isMatching || isImporting || isInspecting;

  useEffect(() => {
    if (isOpen && initialTab) {
      syncInitialTab(initialTab);
    }
  }, [isOpen, initialTab, syncInitialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isActiveImport) {
          minimizeToBackground();
        } else {
          cancelOrDismissImport();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isActiveImport, minimizeToBackground, cancelOrDismissImport, onClose]);

  const handleTabChange = (tab: ImportSourceTab) => {
    setIsDragOver(false);
    setActiveTab(tab);
  };

  const forceClose = () => {
    setIsDragOver(false);
    cancelOrDismissImport();
    onClose();
  };

  const handleClose = () => {
    if (spotifyStage === 'saving' || isImporting) {
      minimizeToBackground();
      return;
    }
    if (isMatching && spotifyStage === 'matching') {
      if (!closeWarning) {
        setCloseWarning('Matching is in progress. Click Close again to cancel import, or Minimize to run in background.');
        return;
      }
    }
    forceClose();
  };

  const handleBackdropMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (isActiveImport) {
      minimizeToBackground();
    } else {
      forceClose();
    }
  };

  const handleOpenCreatedPlaylist = async () => {
    await openCreatedPlaylist();
  };

  const processOtoContent = (text: string, filename: string) => {
    try {
      const parsed = parseOtofyBackupFile(text);
      setOtoFile(parsed, filename);
    } catch (err: any) {
      clearOtoFile();
      setError(err.message || 'Invalid .oto export file.');
    }
  };

  const handleSelectOtoFile = async () => {
    setError('');
    if (window.electronAPI?.openBackupFile) {
      try {
        const res = await window.electronAPI.openBackupFile();
        if (res && res.content) {
          processOtoContent(res.content, res.filename);
        }
      } catch (err: any) {
        setError(err.message || 'Failed to open .oto file.');
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      processOtoContent(text, file.name);
    };
    reader.onerror = () => {
      setError('Failed to read file from disk.');
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleDropOtoFile = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      processOtoContent(text, file.name);
    };
    reader.onerror = () => {
      setError('Failed to read dropped file.');
    };
    reader.readAsText(file, 'utf-8');
  };

  if (!isOpen) return null;

  // Scale matching strictly 0% -> 95% so it never reaches 100% before library save completes
  const progressPercent =
    spotifyStage === 'done'
      ? 100
      : spotifyStage === 'saving'
      ? 98
      : matchProgress.total > 0
      ? Math.min(95, Math.round((matchProgress.current / matchProgress.total) * 95))
      : 0;

  return (
    <div
      onMouseDown={handleBackdropMouseDown}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div className="bg-white/95 dark:bg-[#0C0C10] backdrop-blur-3xl border border-white/80 dark:border-white/10 rounded-3xl w-full max-w-2xl flex flex-col p-6 m-4 relative shadow-[0_25px_60px_rgba(0,0,0,0.35)]">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-[#142347] dark:bg-white text-white dark:text-black rounded-2xl shadow-md">
              <Download size={22} />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-[#142347] dark:text-white leading-tight">Otofy Import</h2>
              <p className="text-xs text-[#64748B] dark:text-white/60">
                Import playlists from Spotify, YouTube Music, SoundCloud, .oto exports & share codes
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {isActiveImport && (
              <button
                type="button"
                onClick={minimizeToBackground}
                title={t.importWidget?.minimize || 'Minimize'}
                aria-label={t.importWidget?.minimize || 'Minimize'}
                className="p-2 text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 rounded-full transition-colors cursor-pointer"
              >
                <Minus size={18} />
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              title={t.nav.close || 'Close'}
              className="p-2 text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 rounded-full transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-1.5 p-1 bg-slate-100/90 dark:bg-white/[0.06] rounded-2xl mb-5 border border-slate-200/80 dark:border-white/10">
          <button
            onClick={() => handleTabChange('spotify')}
            disabled={isMatching || isImporting || isInspecting}
            className={`flex items-center justify-center py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
              activeTab === 'spotify'
                ? 'bg-white dark:bg-white/20 text-[#142347] dark:text-white shadow-xs'
                : 'text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <span>Spotify</span>
          </button>

          <button
            onClick={() => handleTabChange('yt')}
            disabled={isMatching || isImporting || isInspecting}
            className={`flex items-center justify-center py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
              activeTab === 'yt'
                ? 'bg-white dark:bg-white/20 text-[#142347] dark:text-white shadow-xs'
                : 'text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <span>YT Music</span>
          </button>

          <button
            onClick={() => handleTabChange('sc')}
            disabled={isMatching || isImporting || isInspecting}
            className={`flex items-center justify-center py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
              activeTab === 'sc'
                ? 'bg-white dark:bg-white/20 text-[#142347] dark:text-white shadow-xs'
                : 'text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <span>SoundCloud</span>
          </button>

          <button
            onClick={() => handleTabChange('oto')}
            disabled={isMatching || isImporting || isInspecting}
            className={`flex items-center justify-center py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
              activeTab === 'oto'
                ? 'bg-white dark:bg-white/20 text-[#142347] dark:text-white shadow-xs'
                : 'text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <span>.oto Export</span>
          </button>

          <button
            onClick={() => handleTabChange('otofy')}
            disabled={isMatching || isImporting || isInspecting}
            className={`flex items-center justify-center py-2.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
              activeTab === 'otofy'
                ? 'bg-white dark:bg-white/20 text-[#142347] dark:text-white shadow-xs'
                : 'text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <span>Share Code</span>
          </button>
        </div>

        <div className="space-y-4">
          {activeTab === 'oto' ? (
            <div className="space-y-4">
              <input
                type="file"
                ref={fileInputRef}
                accept=".oto,.json"
                className="hidden"
                onChange={handleFileInputChange}
              />

              {!otoData ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleDropOtoFile}
                  onClick={handleSelectOtoFile}
                  className={`p-8 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center text-center cursor-pointer ${
                    isDragOver
                      ? 'border-[#142347] dark:border-white bg-[#142347]/5 dark:bg-white/10 scale-[1.01]'
                      : 'border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:border-[#142347]/40 dark:hover:border-white/30 hover:bg-slate-100/70 dark:hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="w-14 h-14 rounded-2xl bg-[#142347]/10 dark:bg-white/10 text-[#142347] dark:text-white flex items-center justify-center mb-3">
                    <FolderArchive size={28} />
                  </div>
                  <h3 className="text-sm font-bold text-[#142347] dark:text-white mb-1">
                    Choose or Drop .oto File
                  </h3>
                  <p className="text-xs text-[#64748B] dark:text-white/60 max-w-sm mb-4 leading-relaxed">
                    Select your exported Otofy file (.oto) to import all playlists and liked tracks in one click.
                  </p>
                  <button
                    type="button"
                    className="px-4 py-2 bg-[#142347] dark:bg-white dark:text-black hover:bg-[#101b38] dark:hover:bg-white/90 text-white rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                  >
                    Browse .oto File
                  </button>
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 space-y-3 shadow-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="p-2 rounded-xl bg-[#142347] dark:bg-white text-white dark:text-black shrink-0">
                        <FolderArchive size={20} />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-bold text-[#142347] dark:text-white truncate">
                          {otoFileName || 'Otofy-Export.oto'}
                        </h4>
                        <p className="text-[11px] text-[#64748B] dark:text-white/60">
                          Exported: {new Date(otoData.exportedAt).toLocaleDateString()} • v{otoData.appVersion}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => clearOtoFile()}
                      disabled={isImporting}
                      className="text-xs text-[#64748B] dark:text-white/60 hover:text-rose-500 transition-colors cursor-pointer"
                    >
                      Change file
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="p-2.5 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 text-center">
                      <span className="block text-base font-black text-[#142347] dark:text-white">
                        {otoData.stats.playlistsCount}
                      </span>
                      <span className="text-[10px] text-[#64748B] dark:text-white/60 uppercase tracking-wider font-semibold">
                        Playlists
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 text-center">
                      <span className="block text-base font-black text-[#142347] dark:text-white">
                        {otoData.stats.likedTracksCount}
                      </span>
                      <span className="text-[10px] text-[#64748B] dark:text-white/60 uppercase tracking-wider font-semibold">
                        Liked Tracks
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/10 text-center">
                      <span className="block text-base font-black text-[#142347] dark:text-white">
                        {otoData.stats.totalTracksCount}
                      </span>
                      <span className="text-[10px] text-[#64748B] dark:text-white/60 uppercase tracking-wider font-semibold">
                        Total Tracks
                      </span>
                    </div>
                  </div>

                  {otoData.playlists.length > 0 && (
                    <div className="pt-1">
                      <p className="text-[11px] font-semibold text-[#64748B] dark:text-white/60 uppercase tracking-wider mb-1 px-1">
                        Playlists included:
                      </p>
                      <div className="max-h-24 overflow-y-auto space-y-1 pr-1">
                        {otoData.playlists.map((pl, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-white/60 dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/5"
                          >
                            <span className="font-semibold text-[#142347] dark:text-white truncate max-w-[280px]">
                              {pl.title}
                            </span>
                            <span className="text-[10px] text-[#64748B] dark:text-white/60 shrink-0 font-mono">
                              {pl.tracks.length} tracks
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {isImporting && (
                    <div className="space-y-1.5 pt-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#142347] dark:text-white">
                        <span className="truncate">{otoProgress.message || 'Restoring library...'}</span>
                        <span className="font-mono text-xs">{otoProgress.percent}%</span>
                      </div>
                      <div className="w-full h-2 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#142347] dark:bg-white rounded-full transition-all duration-150"
                          style={{ width: `${otoProgress.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {!isImporting && (
                    <button
                      type="button"
                      onClick={startOtoImport}
                      className="w-full py-3 bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 text-white rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer flex items-center justify-center gap-2 mt-2"
                    >
                      <CheckCircle2 size={16} />
                      <span>Restore Library (1-Click)</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-[#64748B] dark:text-white/60 uppercase tracking-wider mb-1.5 ml-1">
                {activeTab === 'spotify'
                  ? 'Spotify Playlist Link'
                  : activeTab === 'yt'
                  ? 'YouTube / YouTube Music Link'
                  : activeTab === 'sc'
                  ? 'SoundCloud Playlist / Set Link'
                  : 'Otofy Share Code'}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && inspectSource()}
                  disabled={isMatching || isImporting}
                  placeholder={
                    activeTab === 'spotify'
                      ? 'https://open.spotify.com/playlist/...'
                      : activeTab === 'yt'
                      ? 'https://music.youtube.com/playlist?list=...'
                      : activeTab === 'sc'
                      ? 'https://soundcloud.com/.../sets/...'
                      : 'OTO-xxxx-xxxx'
                  }
                  className="flex-1 px-4 py-3 bg-slate-50 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 focus:bg-white dark:focus:bg-white/[0.1] focus:border-slate-400 dark:focus:border-white/30 rounded-xl focus:outline-none text-xs font-sans text-[#142347] dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/40 shadow-xs transition-all disabled:opacity-50"
                  autoFocus
                />
                <button
                  onClick={inspectSource}
                  disabled={isInspecting || isMatching || isImporting || !inputValue.trim()}
                  className="px-5 py-3 bg-[#142347] dark:bg-white dark:text-black hover:bg-[#101b38] dark:hover:bg-white/90 text-white rounded-xl text-xs font-semibold transition-all shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                >
                  {isInspecting ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Loading...</span>
                    </>
                  ) : (
                    <span>Inspect</span>
                  )}
                </button>
              </div>

              {/* Editorial Platform Guide Panel (Borderless, Theme-Adaptive Accent) */}
              {!spotifyData && !remoteData && !otofyData && !isImporting && !isMatching && !success && (
                <div className="mt-4 space-y-3">
                  <div className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#142347]/[0.07] dark:bg-white/[0.08] text-[#142347] dark:text-white flex items-center justify-center shrink-0">
                      {activeTab === 'spotify' ? (
                        <SpotifyLogo size={26} />
                      ) : activeTab === 'yt' ? (
                        <YouTubeMusicLogo size={27} />
                      ) : activeTab === 'sc' ? (
                        <SoundCloudLogo size={28} />
                      ) : (
                        <Share2 size={22} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      {activeTab === 'spotify' && (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-[13px] font-bold text-[#142347] dark:text-white">
                              {isRu ? 'Публичный плейлист Spotify' : 'Public Spotify Playlist'}
                            </h4>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                if (!useLibraryStore.getState().isSyncModalOpen) {
                                  useLibraryStore.getState().toggleSyncModal();
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                            >
                              <span>{isRu ? 'Войти в Spotify' : 'Sign in'}</span>
                              <ArrowUpRight size={12} />
                            </button>
                          </div>
                          <p className="text-[11.5px] text-[#475569] dark:text-white/65 leading-relaxed">
                            {isRu
                              ? 'Сделайте плейлист публичным, скопируйте ссылку через «Поделиться» и вставьте выше.'
                              : 'Set the playlist to Public, copy its link via Share, and paste it above.'}
                          </p>
                          <p className="text-[11px] text-[#64748B] dark:text-white/50 leading-relaxed pt-1">
                            <span className="font-semibold text-[#142347] dark:text-white/80">
                              {isRu ? 'Любимые треки: ' : 'Liked Songs: '}
                            </span>
                            {isRu ? (
                              <>
                                откройте раздел →{' '}
                                <kbd className="px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/[0.1] text-[#142347] dark:text-white font-mono text-[10px] font-semibold">
                                  Ctrl+A
                                </kbd>{' '}
                                → ПКМ → «Добавить в новый плейлист» → вставьте ссылку сюда.
                              </>
                            ) : (
                              <>
                                open Liked Songs →{' '}
                                <kbd className="px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/[0.1] text-[#142347] dark:text-white font-mono text-[10px] font-semibold">
                                  Ctrl+A
                                </kbd>{' '}
                                → Right-click → Add to new playlist → paste link here.
                              </>
                            )}
                          </p>
                        </>
                      )}

                      {activeTab === 'yt' && (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-[13px] font-bold text-[#142347] dark:text-white">
                              {isRu ? 'Плейлист YouTube / YT Music' : 'YouTube / YT Music Playlist'}
                            </h4>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                if (!useLibraryStore.getState().isSyncModalOpen) {
                                  useLibraryStore.getState().toggleSyncModal();
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                            >
                              <span>{isRu ? 'Войти в YouTube' : 'Sign in'}</span>
                              <ArrowUpRight size={12} />
                            </button>
                          </div>
                          <p className="text-[11.5px] text-[#475569] dark:text-white/65 leading-relaxed">
                            {isRu
                              ? 'Плейлист должен быть Публичным или Доступным по ссылке (Unlisted). Скопируйте URL и вставьте выше.'
                              : 'Make sure the playlist is Public or Unlisted, then copy its URL and paste it above.'}
                          </p>
                        </>
                      )}

                      {activeTab === 'sc' && (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-[13px] font-bold text-[#142347] dark:text-white">
                              {isRu ? 'Публичный сет SoundCloud' : 'Public SoundCloud Set'}
                            </h4>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                if (!useLibraryStore.getState().isSyncModalOpen) {
                                  useLibraryStore.getState().toggleSyncModal();
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                            >
                              <span>{isRu ? 'Войти в SoundCloud' : 'Sign in'}</span>
                              <ArrowUpRight size={12} />
                            </button>
                          </div>
                          <p className="text-[11.5px] text-[#475569] dark:text-white/65 leading-relaxed">
                            {isRu
                              ? 'Сет должен быть Публичным — поддерживаются обычные и короткие ссылки on.soundcloud.com.'
                              : 'Set must be Public — both standard and short on.soundcloud.com links are supported.'}
                          </p>
                        </>
                      )}

                      {activeTab === 'otofy' && (
                        <>
                          <h4 className="text-[13px] font-bold text-[#142347] dark:text-white">
                            {isRu ? 'Код плейлиста Otofy' : 'Otofy Share Code'}
                          </h4>
                          <p className="text-[11.5px] text-[#475569] dark:text-white/65 leading-relaxed">
                            {isRu
                              ? 'Вставьте код формата OTO-..., которым поделился друг, чтобы мгновенно перенести плейлист.'
                              : 'Paste an OTO-... share code from a friend to copy their playlist instantly.'}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {(activeTab === 'spotify' || activeTab === 'yt' || activeTab === 'sc') && (
                    <p className="text-[10.5px] text-[#64748B]/80 dark:text-white/40 leading-relaxed px-1">
                      {isRu
                        ? 'Вход в аккаунты открывается во внутреннем окне: крупные сервисы ограничивают OAuth или требуют платных корпоративных квот, а Otofy — бесплатный open-source. Сессия хранится строго локально.'
                        : 'Account sign-in uses an in-app window: major platforms restrict OAuth or require paid enterprise quotas, while Otofy is free and open-source. Sessions stay strictly local.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 p-3 rounded-xl text-xs font-medium">
              <AlertCircle size={16} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {closeWarning && (
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-3 rounded-xl text-xs font-medium">
              <AlertCircle size={16} className="shrink-0" />
              <span>{closeWarning}</span>
            </div>
          )}

          {/* Direct Import Progress Box (YouTube / SoundCloud / Otofy) */}
          {isImporting && activeTab !== 'oto' && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-3 shadow-xs animate-in fade-in duration-150">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <Loader2 size={16} className="text-[#142347] dark:text-white animate-spin" />
                  <span className="font-bold text-[#142347] dark:text-white">
                    Saving {directImportProgress.total} tracks to library...
                  </span>
                </div>
                <span className="font-mono font-bold text-xs text-[#64748B] dark:text-white/70">
                  {directImportProgress.current > 0 && directImportProgress.total > 0 ? '100%' : 'Saving...'}
                </span>
              </div>

              <div className="w-full h-2.5 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden relative">
                <div
                  className="h-full bg-[#142347] dark:bg-white rounded-full transition-all duration-200"
                  style={{
                    width: `${
                      directImportProgress.current > 0 && directImportProgress.total > 0 ? 100 : 85
                    }%`,
                  }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1">
                <span className="text-[#64748B] dark:text-white/60 truncate max-w-[340px]">
                  {directImportProgress.currentTrackTitle || 'Saving to library...'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-white/15 text-[#142347] dark:text-white border border-slate-300 dark:border-white/20">
                  Batch save ({directImportProgress.total} tracks)
                </span>
              </div>
            </div>
          )}

          {/* Stage 1: Scanning Spotify playlist */}
          {isInspecting && activeTab === 'spotify' && spotifyStage === 'scanning' && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-3 shadow-xs animate-in fade-in duration-150">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <Loader2 size={16} className="text-[#142347] dark:text-white animate-spin" />
                  <span className="font-bold text-[#142347] dark:text-white">
                    Scanning Spotify playlist...
                  </span>
                </div>
                <span className="font-mono font-bold text-xs text-[#64748B] dark:text-white/70">
                  Fetching tracks
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
                <div className="h-full w-1/3 bg-[#142347] dark:bg-white rounded-full animate-pulse" />
              </div>
            </div>
          )}

          {/* Stage 2 & 3: Spotify Matching & Saving Progress Box */}
          {isMatching && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-3 shadow-xs animate-in fade-in duration-150">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  {spotifyStage === 'saving' ? (
                    <Loader2 size={16} className="text-[#142347] dark:text-white animate-spin" />
                  ) : (
                    <Sparkles size={16} className="text-[#142347] dark:text-white animate-pulse" />
                  )}
                  <span className="font-bold text-[#142347] dark:text-white">
                    {spotifyStage === 'saving'
                      ? 'Saving to library...'
                      : spotifyStage === 'scanning'
                      ? 'Scanning Spotify playlist...'
                      : `Matching tracks (${matchProgress.current} / ${matchProgress.total})...`}
                  </span>
                </div>
                <span className="font-mono font-bold text-xs text-[#64748B] dark:text-white/70">
                  {progressPercent}%
                </span>
              </div>

              {/* Progress Bar Track */}
              <div className="w-full h-2.5 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden relative">
                <div
                  className="h-full bg-[#142347] dark:bg-white rounded-full transition-all duration-150"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1">
                <span className="text-[#64748B] dark:text-white/60 truncate max-w-[280px]">
                  {spotifyStage === 'saving'
                    ? `Committing ${matchProgress.total} tracks in a single batch...`
                    : `Searching: ${matchProgress.currentTrackTitle || 'Connecting...'}`}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-white/15 text-[#142347] dark:text-white border border-slate-300 dark:border-white/20">
                    <Check size={11} className="shrink-0 stroke-[2.5]" />
                    <span>{matchProgress.matched} matched</span>
                  </span>
                  {matchProgress.skipped > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-white/10 text-[#64748B] dark:text-white/70 border border-slate-200 dark:border-white/15">
                      <AlertCircle size={11} className="shrink-0" />
                      <span>{matchProgress.skipped} not found</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Spotify Preview Card */}
          {spotifyData && !isMatching && !success && (
            <div className="p-3.5 rounded-2xl bg-white dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 shadow-xs space-y-3">
              <div className="flex items-center gap-3">
                {spotifyData.artworkUrl ? (
                  <CoverImage
                    src={spotifyData.artworkUrl}
                    alt={spotifyData.title}
                    tier="thumb"
                    className="w-14 h-14 rounded-xl object-cover bg-slate-100 dark:bg-white/10 shadow-xs shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-slate-100 dark:bg-white/10 text-[#142347] dark:text-white flex items-center justify-center font-bold shrink-0">
                    <Music size={22} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h4 className="font-bold text-[#142347] dark:text-white text-sm truncate">
                    {spotifyData.title}
                  </h4>
                  <p className="text-xs text-[#64748B] dark:text-white/60 truncate">
                    by {spotifyData.creator} • {spotifyData.trackCount} tracks
                  </p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-white/15 text-[#142347] dark:text-white border border-slate-300 dark:border-white/20">
                      Ready to auto-match
                    </span>
                    <span className="text-[10px] text-[#64748B] dark:text-white/50">
                      Concurrency: 6 parallel workers
                    </span>
                  </div>
                </div>
              </div>

              {/* Sample tracks preview */}
              <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.06] text-xs pr-1">
                {spotifyData.tracks.slice(0, 5).map((t, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between text-[#334155] dark:text-white/80 py-1"
                  >
                    <span className="truncate max-w-[320px]">
                      <span className="text-[#94A3B8] dark:text-white/50 font-mono mr-1.5">
                        {idx + 1}.
                      </span>
                      {t.title} – <span className="text-[#64748B] dark:text-white/60">{t.artist}</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 font-mono font-bold text-[#64748B] dark:text-white/80">
                      {`${Math.floor(t.durationSec / 60)}:${(t.durationSec % 60).toString().padStart(2, '0')}`}
                    </span>
                  </div>
                ))}
                {spotifyData.tracks.length > 5 && (
                  <div className="text-[11px] text-[#94A3B8] dark:text-white/50 italic pt-1">
                    ...and {spotifyData.tracks.length - 5} more tracks
                  </div>
                )}
              </div>

              <button
                onClick={startSpotifyMatchAndImport}
                disabled={isMatching}
                className="w-full py-3.5 bg-[#142347] hover:bg-[#101b38] active:bg-[#0c142b] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black rounded-xl text-sm font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                <Sparkles size={16} />
                <span>Start Import & Match Engine ({spotifyData.tracks.length} tracks)</span>
              </button>
            </div>
          )}

          {/* YouTube / SoundCloud Preview Card */}
          {remoteData && !isImporting && !success && (
            <div className="p-3.5 rounded-2xl bg-white dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 shadow-xs space-y-3">
              <div className="flex items-center gap-3">
                {remoteData.artworkUrl ? (
                  <CoverImage
                    src={remoteData.artworkUrl}
                    alt={remoteData.title}
                    tier="thumb"
                    className="w-14 h-14 rounded-xl object-cover bg-slate-100 dark:bg-white/10 shadow-xs shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-slate-100 dark:bg-white/10 flex items-center justify-center font-bold shrink-0">
                    <Music size={22} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h4 className="font-bold text-[#142347] dark:text-white text-sm truncate">
                    {remoteData.title}
                  </h4>
                  <p className="text-xs text-[#64748B] dark:text-white/60 truncate">
                    by {remoteData.author} • {remoteData.tracks.length} tracks
                  </p>
                  <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-white/15 text-[#142347] dark:text-white border border-slate-300 dark:border-white/20">
                    Ready to import
                  </span>
                </div>
              </div>

              <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.06] text-xs pr-1">
                {remoteData.tracks.slice(0, 5).map((t, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between text-[#334155] dark:text-white/80 py-1"
                  >
                    <span className="truncate max-w-[320px]">
                      <span className="text-[#94A3B8] dark:text-white/50 font-mono mr-1.5">
                        {idx + 1}.
                      </span>
                      {t.title} – <span className="text-[#64748B] dark:text-white/60">{t.artist}</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 font-mono font-bold text-[#64748B] dark:text-white/80">
                      {t.duration}
                    </span>
                  </div>
                ))}
                {remoteData.tracks.length > 5 && (
                  <div className="text-[11px] text-[#94A3B8] dark:text-white/50 italic pt-1">
                    ...and {remoteData.tracks.length - 5} more tracks
                  </div>
                )}
              </div>

              <button
                onClick={startDirectImport}
                disabled={isImporting}
                className="w-full py-3.5 bg-[#142347] dark:bg-white text-white dark:text-black hover:bg-[#101b38] dark:hover:bg-white/90 rounded-xl text-sm font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                {isImporting ? (
                  <span>Importing playlist...</span>
                ) : (
                  <span>Import Playlist ({remoteData.tracks.length} tracks)</span>
                )}
              </button>
            </div>
          )}

          {/* Otofy Share Code Preview Card */}
          {otofyData && !isImporting && !success && (
            <div className="p-3.5 rounded-2xl bg-white dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-[#142347] dark:text-white text-sm">{otofyData.title}</h4>
                  <p className="text-xs text-[#64748B] dark:text-white/60">
                    by {otofyData.creator} • {otofyData.tracks.length} tracks
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-white/15 text-[#142347] dark:text-white border border-slate-300 dark:border-white/20">
                  Ready to import
                </span>
              </div>

              <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.06] text-xs pr-1">
                {otofyData.tracks.slice(0, 5).map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between text-[#334155] dark:text-white/80 py-1"
                  >
                    <span className="truncate max-w-[320px]">
                      <span className="text-[#94A3B8] dark:text-white/50 font-mono mr-1.5">
                        {idx + 1}.
                      </span>
                      {item.title} – <span className="text-[#64748B] dark:text-white/60">{item.artist}</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 font-mono font-bold text-[#64748B] dark:text-white/80">
                      {`${Math.floor((item.durationSec || 0) / 60)}:${Math.floor((item.durationSec || 0) % 60).toString().padStart(2, '0')}`}
                    </span>
                  </div>
                ))}
                {otofyData.tracks.length > 5 && (
                  <div className="text-[11px] text-[#94A3B8] dark:text-white/50 italic pt-1">
                    ...and {otofyData.tracks.length - 5} more tracks
                  </div>
                )}
              </div>

              <button
                onClick={startDirectImport}
                disabled={isImporting}
                className="w-full py-3.5 bg-[#142347] dark:bg-white text-white dark:text-black hover:bg-[#101b38] dark:hover:bg-white/90 rounded-xl text-sm font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                {isImporting ? (
                  <span>Importing playlist...</span>
                ) : (
                  <span>Import Playlist ({otofyData.tracks.length} tracks)</span>
                )}
              </button>
            </div>
          )}

          {/* Stage 4: Success Banner */}
          {success && (
            <div className="flex items-center justify-between gap-3 text-[#142347] dark:text-white bg-slate-100 dark:bg-white/10 border border-slate-200 dark:border-white/15 p-3.5 rounded-xl text-xs font-semibold animate-in fade-in">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">{successMessage || 'Playlist imported successfully!'}</span>
              </div>
              {createdPlaylistId && (
                <button
                  type="button"
                  onClick={handleOpenCreatedPlaylist}
                  className="px-3 py-1.5 bg-[#142347] dark:bg-white text-white dark:text-black hover:bg-[#101b38] dark:hover:bg-white/90 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5"
                >
                  <span>Open Playlist</span>
                  <ExternalLink size={12} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
