import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  X,
  Youtube,
  Radio,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  LogOut,
  ExternalLink,
  Camera,
  Loader2,
  Trash2,
  Pencil,
  Check,
} from 'lucide-react';
import { SpotifyLogo, YouTubeMusicLogo, SoundCloudLogo } from './PlatformLogos';
import { startSpotifyBackgroundMatching } from '../services/spotifyBackgroundMatcher';
import { useTranslation } from '../i18n';
import { useLibraryStore } from '../store/libraryStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { CloudAuthForm } from './CloudAuthForm';
import { AvatarCropModal } from './AvatarCropModal';
import type { AvatarCropRect } from '../utils/avatarCompression';
import repo from '../db/repository';

interface AccountSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AccountSyncModal: React.FC<AccountSyncModalProps> = ({ isOpen, onClose }) => {
  const { language } = useTranslation();
  const isRu = language === 'ru';
  const [activeTab, setActiveTab] = useState<'otofy' | 'external'>('otofy');

  // Otofy Cloud Auth state
  const {
    user: cloudUser,
    isSyncing: isCloudSyncing,
    isUploadingAvatar,
    isUpdatingUsername,
    lastSyncedAt,
    syncError: cloudSyncError,
    logout: cloudLogout,
    syncNow,
    uploadAvatar,
    removeAvatar,
    updateUsername,
  } = useCloudAccountStore();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [pendingCropFile, setPendingCropFile] = useState<File | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  // External services (Spotify / YouTube Music / SoundCloud) state
  const [spConnected, setSpConnected] = useState(false);
  const [spUser, setSpUser] = useState<string | null>(null);
  const [ytConnected, setYtConnected] = useState(false);
  const [ytUser, setYtUser] = useState<string | null>(null);
  const [scConnected, setScConnected] = useState(false);
  const [scUser, setScUser] = useState<string | null>(null);

  const [isAuthorizing, setIsAuthorizing] = useState<'sp' | 'yt' | 'sc' | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncPercent, setSyncPercent] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const loadLibrary = useLibraryStore((state) => state.loadLibrary);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    if (window.electronAPI?.getAccountStatus) {
      window.electronAPI
        .getAccountStatus()
        .then((status) => {
          if (status.youtube.connected) {
            setYtConnected(true);
            setYtUser(status.youtube.username || 'Google Account');
          } else {
            setYtConnected(false);
            setYtUser(null);
          }

          if (status.soundcloud.connected) {
            setScConnected(true);
            setScUser(status.soundcloud.username || 'SoundCloud User');
          } else {
            setScConnected(false);
            setScUser(null);
          }

          if (status.spotify?.connected) {
            setSpConnected(true);
            setSpUser(status.spotify.username || 'Spotify User');
          } else {
            setSpConnected(false);
            setSpUser(null);
          }
        })
        .catch(() => {});
    }

    let cleanupProgress: (() => void) | undefined;
    if (window.electronAPI?.onCloudSyncProgress) {
      cleanupProgress = window.electronAPI.onCloudSyncProgress((progress) => {
        const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
        setSyncPercent(pct);
        setStatusMessage(progress.message);
      });
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      cleanupProgress?.();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleAuthorizeSpotify = async () => {
    setErrorMessage('');
    setStatusMessage('');
    setIsAuthorizing('sp');

    try {
      if (window.electronAPI?.loginAccount) {
        const res = await window.electronAPI.loginAccount('spotify');
        if (res.success) {
          setSpConnected(true);
          setSpUser(res.username || 'Spotify User');
          setStatusMessage(
            isRu
              ? 'Spotify подключён. Начинаем первичный импорт плейлистов...'
              : 'Spotify connected. Starting initial playlist import...'
          );
          await handleImportSpotify();
        } else {
          setErrorMessage(res.error || 'Spotify authorization canceled.');
        }
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to authorize Spotify account.');
    } finally {
      setIsAuthorizing(null);
    }
  };

  const handleImportSpotify = async () => {
    setIsSyncing(true);
    setErrorMessage('');
    setStatusMessage(isRu ? 'Импорт плейлистов и Любимых треков из Spotify...' : 'Importing Spotify playlists & Liked Songs...');
    setSyncPercent(5);

    try {
      if (window.electronAPI?.syncCloudLibrary) {
        const res = await window.electronAPI.syncCloudLibrary('spotify');
        if (res.success && res.playlists?.length > 0) {
          for (const pl of res.playlists) {
            if (pl.id === 'pl-sp-liked') {
              await repo.mergeTracksIntoLikedSongs(pl.tracks as any);
              continue;
            }
            await repo.createPlaylist({
              id: pl.id,
              title: pl.title,
              creator: pl.creator,
              artworkUrl: pl.artworkUrl,
              iconName: pl.iconName || 'music',
              gradientFrom: pl.gradientFrom || '#1DB954',
              gradientTo: pl.gradientTo || '#142347',
              isSynced: false,
            });
            await repo.reconcilePlaylistTracks(pl.id, pl.tracks as any);
          }
          await loadLibrary();
          startSpotifyBackgroundMatching();
          setStatusMessage(
            isRu
              ? `Импортировано плейлистов из Spotify: ${res.playlists.length}`
              : `Imported ${res.playlists.length} playlists from Spotify.`
          );
        } else if (res.error) {
          setErrorMessage(res.error);
        } else {
          setStatusMessage(
            isRu
              ? 'В аккаунте Spotify не найдено плейлистов для импорта.'
              : 'No Spotify playlists found to import.'
          );
        }
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to import Spotify library.');
    } finally {
      setIsSyncing(false);
      setSyncPercent(null);
    }
  };

  const handleAuthorizeYT = async () => {
    setErrorMessage('');
    setStatusMessage('');
    setIsAuthorizing('yt');

    try {
      if (window.electronAPI?.loginAccount) {
        const res = await window.electronAPI.loginAccount('youtube');
        if (res.success) {
          setYtConnected(true);
          setYtUser(res.username || 'Google Account');
          setStatusMessage('Google Account connected. Rate limits lifted.');
          await handleSyncYT();
        } else {
          setErrorMessage(res.error || 'YouTube Music authorization canceled.');
        }
      } else {
        window.open('https://accounts.google.com/ServiceLogin?service=youtube', '_blank');
        setYtConnected(true);
        setYtUser('Google User (Web Session)');
        setStatusMessage('Google authentication session active.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to authorize YouTube account.');
    } finally {
      setIsAuthorizing(null);
    }
  };

  const handleAuthorizeSC = async () => {
    setErrorMessage('');
    setStatusMessage('');
    setIsAuthorizing('sc');

    try {
      if (window.electronAPI?.loginAccount) {
        const res = await window.electronAPI.loginAccount('soundcloud');
        if (res.success) {
          setScConnected(true);
          setScUser(res.username || 'SoundCloud User');
          setStatusMessage('SoundCloud connected.');
          await handleSyncSC();
        } else {
          setErrorMessage(res.error || 'SoundCloud authorization canceled.');
        }
      } else {
        window.open('https://soundcloud.com/signin', '_blank');
        setScConnected(true);
        setScUser('SoundCloud User (Web)');
        setStatusMessage('SoundCloud session active.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to connect SoundCloud account.');
    } finally {
      setIsAuthorizing(null);
    }
  };

  const handleDisconnect = async (platform: 'youtube' | 'soundcloud' | 'spotify') => {
    setErrorMessage('');
    setStatusMessage('');
    try {
      if (window.electronAPI?.logoutAccount) {
        await window.electronAPI.logoutAccount(platform);
      }
      if (platform === 'youtube') {
        setYtConnected(false);
        setYtUser(null);
      } else if (platform === 'spotify') {
        setSpConnected(false);
        setSpUser(null);
      } else {
        setScConnected(false);
        setScUser(null);
      }
      const label =
        platform === 'youtube' ? 'YouTube Music' : platform === 'spotify' ? 'Spotify' : 'SoundCloud';
      setStatusMessage(`Disconnected from ${label}.`);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to disconnect account.');
    }
  };

  const handleSyncYT = async () => {
    setIsSyncing(true);
    setErrorMessage('');
    setStatusMessage('Syncing YouTube Music playlists...');
    setSyncPercent(0);

    try {
      if (window.electronAPI?.syncCloudLibrary) {
        const res = await window.electronAPI.syncCloudLibrary('youtube');
        if (res.success && res.playlists?.length > 0) {
          for (const pl of res.playlists) {
            if (pl.id === 'pl-yt-liked' || pl.id === 'pl-sc-likes') continue;
            await repo.createPlaylist({
              id: pl.id,
              title: pl.title,
              creator: pl.creator,
              artworkUrl: pl.artworkUrl,
              iconName: pl.iconName || 'music',
              gradientFrom: pl.gradientFrom || '#334155',
              gradientTo: pl.gradientTo || '#142347',
              isSynced: true,
              syncSource: 'youtube',
            });
            await repo.reconcilePlaylistTracks(pl.id, pl.tracks as any);
          }
          await loadLibrary();
          startSpotifyBackgroundMatching();
          setStatusMessage(`Synced ${res.playlists.length} playlists from YouTube Music.`);
        } else if (res.error) {
          setErrorMessage(res.error);
        } else {
          setStatusMessage('No playlists found to sync in this account.');
        }
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to sync YouTube library.');
    } finally {
      setIsSyncing(false);
      setSyncPercent(null);
    }
  };

  const handleSyncSC = async () => {
    setIsSyncing(true);
    setErrorMessage('');
    setStatusMessage('Syncing SoundCloud playlists...');
    setSyncPercent(0);

    try {
      if (window.electronAPI?.syncCloudLibrary) {
        const res = await window.electronAPI.syncCloudLibrary('soundcloud');
        if (res.success && res.playlists?.length > 0) {
          for (const pl of res.playlists) {
            if (pl.id === 'pl-yt-liked' || pl.id === 'pl-sc-likes') continue;
            await repo.createPlaylist({
              id: pl.id,
              title: pl.title,
              creator: pl.creator,
              artworkUrl: pl.artworkUrl,
              iconName: pl.iconName || 'radio',
              gradientFrom: pl.gradientFrom || '#334155',
              gradientTo: pl.gradientTo || '#142347',
              isSynced: true,
              syncSource: 'soundcloud',
            });
            await repo.reconcilePlaylistTracks(pl.id, pl.tracks as any);
          }
          await loadLibrary();
          startSpotifyBackgroundMatching();
          setStatusMessage(`Synced ${res.playlists.length} playlists from SoundCloud.`);
        } else if (res.error) {
          setErrorMessage(res.error);
        } else {
          setStatusMessage('No playlists found to sync in this account.');
        }
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to sync SoundCloud library.');
    } finally {
      setIsSyncing(false);
      setSyncPercent(null);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-black/75 backdrop-blur-md p-4"
    >
      <div className="bg-white dark:bg-[#0B0B0D] border border-slate-200/85 dark:border-white/12 shadow-[0_24px_60px_-12px_rgba(15,23,42,0.28)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9)] rounded-3xl w-full max-w-[460px] flex flex-col p-6 relative">
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#142347] dark:bg-white text-white dark:text-black flex items-center justify-center shadow-sm shrink-0">
              <Cloud size={20} />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[#142347] dark:text-white leading-tight tracking-tight">
                Account &amp; Cloud Sync
              </h2>
              <p className="text-xs text-[#64748B] dark:text-white/55">
                Sync across devices or connect streaming libraries
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 rounded-full transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Segmented Tab Switcher */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08] mb-5">
          <button
            type="button"
            onClick={() => setActiveTab('otofy')}
            className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'otofy'
                ? 'bg-[#142347] text-white dark:bg-white dark:text-black shadow-xs'
                : 'text-[#64748B] dark:text-white/65 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <Cloud size={13} />
            <span>Otofy Cloud</span>
            {cloudUser && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeTab === 'otofy' ? 'bg-emerald-400 dark:bg-emerald-600' : 'bg-emerald-500'
                }`}
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('external')}
            className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'external'
                ? 'bg-[#142347] text-white dark:bg-white dark:text-black shadow-xs'
                : 'text-[#64748B] dark:text-white/65 hover:text-[#142347] dark:hover:text-white'
            }`}
          >
            <Radio size={13} />
            <span>Spotify / YT / SC</span>
            {(spConnected || ytConnected || scConnected) && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeTab === 'external' ? 'bg-emerald-400 dark:bg-emerald-600' : 'bg-emerald-500'
                }`}
              />
            )}
          </button>
        </div>

        {/* TAB 1: OTOFY CLOUD AUTH & SYNC */}
        {activeTab === 'otofy' && (
          <div className="space-y-4">
            {cloudUser ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-white/80 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setAvatarError(null);
                        setPendingCropFile(file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={isUploadingAvatar}
                      onClick={() => avatarInputRef.current?.click()}
                      title="Change avatar (512×512 WebP)"
                      className="group relative w-12 h-12 rounded-2xl bg-[#142347] dark:bg-white text-white dark:text-black font-extrabold text-base flex items-center justify-center uppercase shrink-0 overflow-hidden cursor-pointer border border-black/10 dark:border-white/15 shadow-xs disabled:opacity-60"
                    >
                      {cloudUser.avatarUrl ? (
                        <img
                          src={cloudUser.avatarUrl}
                          alt={cloudUser.username}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span>{cloudUser.username.charAt(0)}</span>
                      )}
                      <div
                        className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity ${
                          isUploadingAvatar ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {isUploadingAvatar ? (
                          <Loader2 size={16} className="text-white animate-spin" />
                        ) : (
                          <Camera size={16} className="text-white" />
                        )}
                      </div>
                    </button>
                    <div className="min-w-0 flex-1">
                      {isEditingName ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            setNameError(null);
                            try {
                              await updateUsername(draftName);
                              setIsEditingName(false);
                            } catch (err: any) {
                              setNameError(err?.message || 'Failed to update display name');
                            }
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            maxLength={32}
                            value={draftName}
                            disabled={isUpdatingUsername}
                            onChange={(e) => setDraftName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.stopPropagation();
                                setIsEditingName(false);
                                setNameError(null);
                              }
                            }}
                            className="min-w-0 flex-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white dark:bg-white/[0.08] border border-slate-300 dark:border-white/20 text-[#142347] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#142347]/30 dark:focus:ring-white/30"
                            placeholder="Display name"
                          />
                          <button
                            type="submit"
                            disabled={isUpdatingUsername || draftName.trim().length < 2}
                            title="Save"
                            className="p-1.5 rounded-lg bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-40 transition-opacity shrink-0"
                          >
                            {isUpdatingUsername ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Check size={13} />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isUpdatingUsername}
                            onClick={() => {
                              setIsEditingName(false);
                              setNameError(null);
                            }}
                            title="Cancel"
                            className="p-1.5 rounded-lg text-[#64748B] dark:text-white/60 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors shrink-0"
                          >
                            <X size={13} />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-bold text-[#142347] dark:text-white truncate">
                            {cloudUser.username}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftName(cloudUser.username);
                              setNameError(null);
                              setIsEditingName(true);
                            }}
                            title="Edit display name"
                            className="p-1 rounded-lg text-[#64748B] dark:text-white/45 hover:text-[#142347] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer"
                          >
                            <Pencil size={12} />
                          </button>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#142347]/[0.07] dark:bg-white/12 text-[#142347] dark:text-white shrink-0">
                            Synced
                          </span>
                        </div>
                      )}
                      <p className="text-xs text-[#64748B] dark:text-white/55 truncate mt-0.5">
                        {cloudUser.email || cloudUser.id}
                      </p>
                    </div>
                  </div>

                  {cloudUser.avatarUrl && (
                    <button
                      type="button"
                      disabled={isUploadingAvatar}
                      onClick={async () => {
                        setAvatarError(null);
                        try {
                          await removeAvatar();
                        } catch (err: any) {
                          setAvatarError(err?.message || 'Failed to remove avatar');
                        }
                      }}
                      title="Remove avatar"
                      className="p-2 rounded-xl text-[#64748B] dark:text-white/50 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>

                {(avatarError || nameError) && (
                  <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 p-3 rounded-xl text-xs font-medium">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{avatarError || nameError}</span>
                  </div>
                )}

                <AvatarCropModal
                  file={pendingCropFile}
                  isSaving={isUploadingAvatar}
                  onCancel={() => setPendingCropFile(null)}
                  onConfirm={async (file: File, crop: AvatarCropRect) => {
                    setAvatarError(null);
                    try {
                      await uploadAvatar(file, crop);
                      setPendingCropFile(null);
                    } catch (err: any) {
                      setAvatarError(err?.message || 'Failed to upload avatar');
                      setPendingCropFile(null);
                    }
                  }}
                />

                <div className="p-3.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.08] flex items-center justify-between text-xs text-[#475569] dark:text-white/65">
                  <span>Real-time library sync</span>
                  <span className="font-semibold text-[#142347] dark:text-white">
                    {lastSyncedAt
                      ? `Updated ${new Date(lastSyncedAt).toLocaleTimeString()}`
                      : 'Active'}
                  </span>
                </div>

                {cloudSyncError && (
                  <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 p-3 rounded-xl text-xs font-medium">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{cloudSyncError}</span>
                  </div>
                )}

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void syncNow()}
                    disabled={isCloudSyncing}
                    className="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RefreshCw size={14} className={isCloudSyncing ? 'animate-spin' : ''} />
                    <span>{isCloudSyncing ? 'Syncing...' : 'Sync Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={cloudLogout}
                    className="py-2.5 px-4 rounded-xl text-xs font-bold bg-black/[0.05] dark:bg-white/[0.08] text-[#475569] dark:text-white/80 hover:bg-black/[0.09] dark:hover:bg-white/[0.14] transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogOut size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#142347] dark:text-white">
                    Otofy Cloud Account
                  </h3>
                  <p className="text-[11.5px] text-[#64748B] dark:text-white/55 mt-0.5">
                    Optional · Syncs liked songs &amp; playlists across Desktop and Mobile.
                  </p>
                </div>
                <CloudAuthForm defaultMode="login" />
              </div>
            )}
          </div>
        )}

        {/* TAB 2: EXTERNAL SERVICES (YOUTUBE MUSIC & SOUNDCLOUD) */}
        {activeTab === 'external' && (
          <div className="space-y-3.5">
            {isSyncing && syncPercent !== null && (
              <div>
                <div className="flex justify-between text-[11px] font-bold text-[#64748B] dark:text-white/70 mb-1.5">
                  <span>{statusMessage || 'Synchronizing...'}</span>
                  <span>{syncPercent}%</span>
                </div>
                <div className="w-full bg-black/10 dark:bg-white/10 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-[#142347] dark:bg-white h-full transition-all duration-300 rounded-full"
                    style={{ width: `${Math.max(syncPercent, 5)}%` }}
                  />
                </div>
              </div>
            )}

            {!isSyncing && statusMessage && (
              <div className="flex items-center gap-2 text-[#142347] dark:text-white bg-black/[0.04] dark:bg-white/[0.07] border border-black/[0.06] dark:border-white/10 p-3 rounded-xl text-xs font-medium">
                <CheckCircle2 size={15} className="shrink-0" />
                <span>{statusMessage}</span>
              </div>
            )}

            {errorMessage && (
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 p-3 rounded-xl text-xs font-medium">
                <AlertCircle size={15} className="shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Spotify Card (Borderless Tonal + Accent Logo) */}
            <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.045] dark:hover:bg-white/[0.06] transition-colors flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#142347]/[0.08] dark:bg-white/[0.09] text-[#142347] dark:text-white flex items-center justify-center shrink-0">
                    <SpotifyLogo size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#142347] dark:text-white">Spotify</h4>
                    <p className="text-xs text-[#64748B] dark:text-white/55 truncate">
                      {spConnected
                        ? spUser
                        : isRu
                          ? 'Мгновенный импорт плейлистов и Любимых треков'
                          : 'Instant import of playlists & Liked Songs'}
                    </p>
                  </div>
                </div>
                {spConnected && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#142347]/[0.08] dark:bg-white/12 text-[#142347] dark:text-white shrink-0">
                    {isRu ? 'Подключён' : 'Connected'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!spConnected ? (
                  <button
                    type="button"
                    onClick={handleAuthorizeSpotify}
                    disabled={isAuthorizing === 'sp' || isSyncing}
                    className="w-full py-2.5 px-4 bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-92 rounded-xl text-xs font-bold transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>
                      {isAuthorizing === 'sp'
                        ? isRu
                          ? 'Вход в Spotify...'
                          : 'Signing in to Spotify...'
                        : isRu
                          ? 'Войти в Spotify и импортировать'
                          : 'Connect Spotify & Import'}
                    </span>
                    {isAuthorizing !== 'sp' && <ExternalLink size={13} />}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleImportSpotify}
                      disabled={isSyncing}
                      className="flex-1 py-2 px-3 bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 rounded-xl text-xs font-bold transition-opacity flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
                      <span>{isRu ? 'Импортировать плейлисты' : 'Import Playlists'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDisconnect('spotify')}
                      disabled={isSyncing}
                      className="p-2 text-[#64748B] dark:text-white/60 hover:text-rose-500 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                      title="Disconnect"
                    >
                      <LogOut size={15} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* YouTube Music Card (Borderless Tonal + Accent Logo) */}
            <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.045] dark:hover:bg-white/[0.06] transition-colors flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#142347]/[0.08] dark:bg-white/[0.09] text-[#142347] dark:text-white flex items-center justify-center shrink-0">
                    <YouTubeMusicLogo size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#142347] dark:text-white">YouTube Music</h4>
                    <p className="text-xs text-[#64748B] dark:text-white/55 truncate">
                      {ytConnected ? ytUser : 'Sync playlists & lift YouTube rate limits'}
                    </p>
                  </div>
                </div>
                {ytConnected && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#142347]/[0.08] dark:bg-white/12 text-[#142347] dark:text-white shrink-0">
                    Connected
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!ytConnected ? (
                  <button
                    type="button"
                    onClick={handleAuthorizeYT}
                    disabled={isAuthorizing === 'yt' || isSyncing}
                    className="w-full py-2.5 px-4 bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-92 rounded-xl text-xs font-bold transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>{isAuthorizing === 'yt' ? 'Signing in via Google...' : 'Connect YouTube Music'}</span>
                    {isAuthorizing !== 'yt' && <ExternalLink size={13} />}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleSyncYT}
                      disabled={isSyncing}
                      className="flex-1 py-2 px-3 bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 rounded-xl text-xs font-bold transition-opacity flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
                      <span>Sync Playlists</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDisconnect('youtube')}
                      disabled={isSyncing}
                      className="p-2 text-[#64748B] dark:text-white/60 hover:text-rose-500 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                      title="Disconnect"
                    >
                      <LogOut size={15} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* SoundCloud Card (Borderless Tonal + Accent Logo) */}
            <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.045] dark:hover:bg-white/[0.06] transition-colors flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#142347]/[0.08] dark:bg-white/[0.09] text-[#142347] dark:text-white flex items-center justify-center shrink-0">
                    <SoundCloudLogo size={22} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#142347] dark:text-white">SoundCloud</h4>
                    <p className="text-xs text-[#64748B] dark:text-white/55 truncate">
                      {scConnected ? scUser : 'Sync SoundCloud playlists & likes'}
                    </p>
                  </div>
                </div>
                {scConnected && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#142347]/[0.08] dark:bg-white/12 text-[#142347] dark:text-white shrink-0">
                    Connected
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!scConnected ? (
                  <button
                    type="button"
                    onClick={handleAuthorizeSC}
                    disabled={isAuthorizing === 'sc' || isSyncing}
                    className="w-full py-2.5 px-4 bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-92 rounded-xl text-xs font-bold transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>{isAuthorizing === 'sc' ? 'Signing in to SoundCloud...' : 'Connect SoundCloud'}</span>
                    {isAuthorizing !== 'sc' && <ExternalLink size={13} />}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleSyncSC}
                      disabled={isSyncing}
                      className="flex-1 py-2 px-3 bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 rounded-xl text-xs font-bold transition-opacity flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
                      <span>Sync Playlists</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDisconnect('soundcloud')}
                      disabled={isSyncing}
                      className="p-2 text-[#64748B] dark:text-white/60 hover:text-rose-500 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                      title="Disconnect"
                    >
                      <LogOut size={15} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Subtle borderless open-source footer caption */}
            <p className="text-[10.5px] text-[#64748B]/80 dark:text-white/40 leading-relaxed px-1 pt-0.5">
              {isRu
                ? 'Вход открывается во внутреннем окне: крупные сервисы ограничивают OAuth или требуют платных корпоративных квот, а Otofy — бесплатный open-source. Сессия хранится строго локально на вашем ПК.'
                : 'Sign-in opens in an in-app window: major services restrict OAuth or require paid enterprise quotas, while Otofy is free and open-source. Sessions stay strictly local on your PC.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default AccountSyncModal;
