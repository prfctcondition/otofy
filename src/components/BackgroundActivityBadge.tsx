import React, { useEffect, useState, useRef } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import {
  subscribeSpotifyMatcherProgress,
  type SpotifyMatcherProgress,
} from '../services/spotifyBackgroundMatcher';
import { useImportStore } from '../store/importStore';
import { SpotifyLogo, YouTubeMusicLogo, SoundCloudLogo } from './PlatformLogos';

interface SyncTaskState {
  active: boolean;
  platform: 'youtube' | 'soundcloud' | 'spotify';
  current: number;
  total: number;
  message: string;
  done?: boolean;
}

export const BackgroundActivityBadge: React.FC = () => {
  const [syncTask, setSyncTask] = useState<SyncTaskState | null>(null);
  const [matcher, setMatcher] = useState<SpotifyMatcherProgress>({
    active: false,
    matched: 0,
    total: 0,
  });
  const [isExpanded, setIsExpanded] = useState(false);
  const doneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isUrlImporting = useImportStore((s) => s.isImporting || s.isMatching);
  const urlImportTab = useImportStore((s) => s.activeTab);
  const urlMatchProgress = useImportStore((s) => s.matchProgress);
  const urlDirectProgress = useImportStore((s) => s.directImportProgress);
  const urlImportPlaylist = useImportStore((s) => s.playlistTitle);

  useEffect(() => {
    const unsubMatcher = subscribeSpotifyMatcherProgress((next) => {
      setMatcher(next);
    });

    let unsubSync: (() => void) | undefined;
    if (window.electronAPI?.onCloudSyncProgress) {
      unsubSync = window.electronAPI.onCloudSyncProgress((data) => {
        if (doneTimerRef.current) {
          clearTimeout(doneTimerRef.current);
          doneTimerRef.current = null;
        }
        const isDone = data.total > 0 && data.current >= data.total;
        setSyncTask({
          active: !isDone,
          done: isDone,
          platform: data.platform,
          current: data.current,
          total: data.total,
          message: data.message,
        });
        if (isDone) {
          doneTimerRef.current = setTimeout(() => {
            setSyncTask(null);
            setIsExpanded(false);
          }, 4500);
        }
      });
    }

    return () => {
      unsubMatcher();
      if (unsubSync) unsubSync();
      if (doneTimerRef.current) clearTimeout(doneTimerRef.current);
    };
  }, []);

  const isAnythingVisible = Boolean(syncTask || matcher.active || isUrlImporting);

  if (!isAnythingVisible) return null;

  // Priority: active account sync > active URL import > background Spotify matching > completed sync
  let title = '';
  let subtitle = '';
  let percent = 0;
  let counterText = '';
  let isDone = false;
  let platform: 'youtube' | 'soundcloud' | 'spotify' = 'spotify';

  if (syncTask?.active) {
    platform = syncTask.platform;
    title =
      platform === 'spotify'
        ? 'Spotify Import'
        : platform === 'youtube'
          ? 'YouTube Import'
          : 'SoundCloud Import';
    subtitle = syncTask.message || 'Importing library...';
    percent = syncTask.total > 0 ? Math.min(100, Math.round((syncTask.current / syncTask.total) * 100)) : 0;
    counterText = `${percent}%`;
  } else if (isUrlImporting) {
    platform = urlImportTab === 'yt' ? 'youtube' : urlImportTab === 'sc' ? 'soundcloud' : 'spotify';
    title = urlImportPlaylist ? `Importing "${urlImportPlaylist}"` : 'Importing Playlist';
    const cur = urlMatchProgress.total > 0 ? urlMatchProgress.current : urlDirectProgress.current;
    const tot = urlMatchProgress.total > 0 ? urlMatchProgress.total : urlDirectProgress.total;
    const trk = urlMatchProgress.currentTrackTitle || urlDirectProgress.currentTrackTitle;
    subtitle = trk ? `Matching: ${trk}` : 'Importing tracks...';
    percent = tot > 0 ? Math.min(100, Math.round((cur / tot) * 100)) : 12;
    counterText = tot > 0 ? `${cur}/${tot}` : `${percent}%`;
  } else if (matcher.active) {
    platform = 'spotify';
    title = 'Spotify Background Match';
    subtitle = matcher.currentTrack ? `Matching: ${matcher.currentTrack}` : 'Matching tracks in background...';
    percent = matcher.total > 0 ? Math.min(100, Math.round((matcher.matched / matcher.total) * 100)) : 0;
    counterText = `${matcher.matched}/${matcher.total}`;
  } else if (syncTask?.done) {
    platform = syncTask.platform;
    title =
      platform === 'spotify'
        ? 'Spotify Import Complete'
        : platform === 'youtube'
          ? 'YouTube Import Complete'
          : 'SoundCloud Import Complete';
    subtitle = syncTask.message || 'Done';
    percent = 100;
    counterText = '100%';
    isDone = true;
  }

  const renderPlatformIcon = () => {
    if (platform === 'youtube') return <YouTubeMusicLogo className="w-3.5 h-3.5" />;
    if (platform === 'soundcloud') return <SoundCloudLogo className="w-3.5 h-3.5" />;
    return <SpotifyLogo className="w-3.5 h-3.5" />;
  };

  return (
    <div className="relative flex items-center select-none" style={{ WebkitAppRegion: 'no-drag' as any }}>
      <button
        type="button"
        onClick={() => setIsExpanded((v) => !v)}
        title={`${title} — ${subtitle}`}
        className="group flex items-center gap-1.5 h-[28px] px-2.5 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 border border-black/10 dark:border-white/15 transition-all text-[#142347] dark:text-white cursor-pointer"
      >
        {isDone ? (
          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        ) : (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        )}
        <span className="text-[11px] font-semibold tabular-nums leading-none">{counterText}</span>
      </button>

      {isExpanded && (
        <div
          className="absolute top-full right-0 mt-2 z-[120] w-[290px] rounded-2xl p-3.5 shadow-[0_14px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.65)] bg-white/95 dark:bg-[#111318]/95 backdrop-blur-xl border border-[#142347]/10 dark:border-white/10 animate-in fade-in slide-in-from-top-2 duration-150"
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-xl bg-[#142347]/8 dark:bg-white/10 text-[#142347] dark:text-white flex items-center justify-center shrink-0">
                {isDone ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : renderPlatformIcon()}
              </div>
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-[#142347] dark:text-white truncate">
                  {title}
                </div>
                <div className="text-[11px] text-[#142347]/60 dark:text-white/55 truncate">
                  {subtitle}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              className="p-1 rounded-lg text-[#142347]/45 dark:text-white/45 hover:text-[#142347] dark:hover:text-white hover:bg-[#142347]/6 dark:hover:bg-white/8 transition-colors shrink-0 cursor-pointer"
              aria-label="Minimize"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex-1 h-1.5 rounded-full bg-[#142347]/10 dark:bg-white/10 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isDone ? 'bg-emerald-500' : 'bg-[#142347] dark:bg-white'
                }`}
                style={{ width: `${Math.max(4, percent)}%` }}
              />
            </div>
            <span className="text-[11px] font-semibold tabular-nums text-[#142347]/75 dark:text-white/75 shrink-0">
              {counterText}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
