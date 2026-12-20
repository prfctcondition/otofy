import React, { useEffect, useState } from 'react';
import { CoverImage } from './CoverImage';
import {
  ArrowLeft,
  Radio,
  Sliders,
  Sparkles,
  Volume2,
  Monitor,
  FolderDown,
  Cpu,
  Trash2,
  FolderOpen,
  FolderSync,
  Check,
  AlertTriangle,
  RotateCcw,
  DownloadCloud,
  ExternalLink,
  CheckCircle2,
  RefreshCw,
  Cloud,
  User,
  Globe,
  Sun,
  Moon,
  Upload,
  Download,
  Copy,
  Eye,
  EyeOff,
  Terminal,
  Code,
  ChevronDown,
  FileText,
  Smartphone,
  Tv,
  Activity,
} from 'lucide-react';
import { useSettingsStore, AutoLaunchMode } from '../store/settingsStore';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useThemeStore } from '../store/themeStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import useToastStore from '../store/toastStore';
import { useTranslation } from '../i18n';
import { invalidateWaveCache } from '../services/waveService';
import { exportOtofyBackup, downloadOtofyBackup } from '../services/backupService';
import { buildStreamerbotSongRequestScript, buildStreamerbotRefundScript } from '../utils/streamerbotScript';
import { CloudSyncSettingsCard } from './CloudSyncSettingsCard';
import { LanConnectSettingsCard } from './LanConnectSettingsCard';
import type { ObsOverlayTheme, SongRequestConfig, UpdateCheckResult } from '../types';

interface AudioDeviceOption {
  deviceId: string;
  label: string;
}

interface CollapsibleSectionProps {
  id?: string;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  onToggle?: (open: boolean) => void;
  children: React.ReactNode;
}

const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  id,
  icon,
  title,
  subtitle,
  badge,
  defaultOpen = false,
  onToggle,
  children,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  const handleToggle = () => {
    const next = !isOpen;
    setIsOpen(next);
    onToggle?.(next);
  };

  return (
    <section
      id={id}
      className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl shadow-sm overflow-hidden transition-colors"
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={isOpen}
        className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="shrink-0 text-[#142347] dark:text-white">{icon}</div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold leading-snug">{title}</h2>
              {badge}
            </div>
            <p className="text-xs text-[#64748B] dark:text-white/55 truncate mt-0.5">{subtitle}</p>
          </div>
        </div>
        <ChevronDown
          size={18}
          className={`shrink-0 text-[#64748B] dark:text-white/55 transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-6 pb-6 pt-2 border-t border-black/5 dark:border-white/10">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
};

export const SettingsScreen: React.FC = () => {
  const { t, language, setLanguage, supportedLanguages } = useTranslation();
  const settings = useSettingsStore();
  const { theme, setTheme } = useThemeStore();
  const cloudUser = useCloudAccountStore((s) => s.user);
  const navigateBack = useLibraryStore((s) => s.navigateBack);

  const [cacheSize, setCacheSize] = useState<string>('Calculating...');
  const [isClearingCache, setIsClearingCache] = useState<boolean>(false);
  const [coverCacheStats, setCoverCacheStats] = useState<{ diskBytes: number; diskFiles: number } | null>(null);
  const [isClearingCoverCache, setIsClearingCoverCache] = useState<boolean>(false);
  const [audioDevices, setAudioDevices] = useState<AudioDeviceOption[]>([]);
  const [showRestartModal, setShowRestartModal] = useState<boolean>(false);

  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [isDownloadingUpdate, setIsDownloadingUpdate] = useState<boolean>(false);
  const [updateProgress, setUpdateProgress] = useState<{ percent: number; transferred: number; total: number } | null>(null);
  const [appVersion, setAppVersion] = useState<string>(
    typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.2.9'
  );
  const [isExportingBackup, setIsExportingBackup] = useState<boolean>(false);
  const [copiedObsUrl, setCopiedObsUrl] = useState<boolean>(false);

  const [srConfig, setSrConfig] = useState<SongRequestConfig | null>(null);
  const [showSrToken, setShowSrToken] = useState<boolean>(false);
  const [copiedSrToken, setCopiedSrToken] = useState<boolean>(false);
  const [copiedSrEndpoint, setCopiedSrEndpoint] = useState<boolean>(false);
  const [copiedSrScript, setCopiedSrScript] = useState<boolean>(false);
  const [copiedObsDockUrl, setCopiedObsDockUrl] = useState<boolean>(false);
  const [copiedRefundScript, setCopiedRefundScript] = useState<boolean>(false);
  const [isRegeneratingToken, setIsRegeneratingToken] = useState<boolean>(false);
  const [blacklistInput, setBlacklistInput] = useState<string>('');

  // Resolver & Playback Diagnostics Logs state
  const [resolverLogs, setResolverLogs] = useState<
    Array<{
      id: number;
      ts: number;
      timeStr: string;
      level: 'INFO' | 'OK' | 'WARN' | 'ERROR';
      category: 'YT' | 'SC' | 'NET' | 'CACHE' | 'AUDIO';
      reqId?: number;
      track?: string;
      stage: string;
      detail: string;
    }>
  >([]);
  const [resolverLogStats, setResolverLogStats] = useState<{
    total: number;
    okCount: number;
    errorCount: number;
    warnCount: number;
    gv403Count: number;
    lastErrorAt: number | null;
  }>({ total: 0, okCount: 0, errorCount: 0, warnCount: 0, gv403Count: 0, lastErrorAt: null });
  const [isExportingLogs, setIsExportingLogs] = useState<boolean>(false);
  const [isRefreshingLogs, setIsRefreshingLogs] = useState<boolean>(false);

  const refreshResolverLogs = async () => {
    if (!window.electronAPI?.getResolverLogs) return;
    setIsRefreshingLogs(true);
    try {
      const res = await window.electronAPI.getResolverLogs(120);
      if (res) {
        setResolverLogs(res.entries || []);
        if (res.stats) setResolverLogStats(res.stats);
      }
    } catch {}
    finally {
      setIsRefreshingLogs(false);
    }
  };

  const handleExportResolverLogs = async () => {
    if (!window.electronAPI?.exportResolverLogs || isExportingLogs) return;
    setIsExportingLogs(true);
    try {
      const res = await window.electronAPI.exportResolverLogs();
      if (res?.saved) {
        useToastStore.getState().success(
          language === 'ru' ? 'Логи экспортированы' : 'Diagnostic Logs Exported',
          res.filePath || ''
        );
      } else if (res?.error) {
        useToastStore.getState().error('Export Failed', res.error);
      }
    } catch (err: any) {
      useToastStore.getState().error('Export Failed', err?.message || 'Could not export diagnostic logs.');
    } finally {
      setIsExportingLogs(false);
    }
  };

  const handleClearResolverLogs = async () => {
    if (!window.electronAPI?.clearResolverLogs) return;
    await window.electronAPI.clearResolverLogs();
    setResolverLogs([]);
    setResolverLogStats({ total: 0, okCount: 0, errorCount: 0, warnCount: 0, gv403Count: 0, lastErrorAt: null });
    useToastStore.getState().info(
      language === 'ru' ? 'Логи очищены' : 'Logs Cleared',
      language === 'ru' ? 'Буфер диагностики очищен.' : 'Diagnostic log buffer cleared.'
    );
  };

  const handleCopyObsUrl = () => {
    navigator.clipboard.writeText('http://127.0.0.1:19847');
    setCopiedObsUrl(true);
    setTimeout(() => setCopiedObsUrl(false), 2000);
  };

  const updateSrConfig = async (partial: Partial<SongRequestConfig>) => {
    setSrConfig((prev) => (prev ? { ...prev, ...partial } : prev));
    if (window.electronAPI?.updateSongRequestConfig) {
      try {
        const updated = await window.electronAPI.updateSongRequestConfig(partial);
        if (updated) {
          setSrConfig(updated);
        }
      } catch (err) {
        console.warn('Failed to update song request config:', err);
      }
    }
  };

  const handleRegenerateSrToken = async () => {
    if (!window.electronAPI?.regenerateSongRequestToken || isRegeneratingToken) return;
    setIsRegeneratingToken(true);
    try {
      const nextToken = await window.electronAPI.regenerateSongRequestToken();
      if (nextToken) {
        setSrConfig((prev) => (prev ? { ...prev, apiToken: nextToken } : prev));
        useToastStore.getState().success(
          'API Token Regenerated',
          'Update your Streamer.bot C# action with the new token or copy the script again.'
        );
      }
    } catch (err: any) {
      useToastStore.getState().error('Error', err?.message || 'Failed to regenerate API token.');
    } finally {
      setIsRegeneratingToken(false);
    }
  };

  const handleCopySrEndpoint = () => {
    navigator.clipboard.writeText('http://127.0.0.1:19847/api/sr/request');
    setCopiedSrEndpoint(true);
    setTimeout(() => setCopiedSrEndpoint(false), 2000);
  };

  const handleCopySrToken = () => {
    if (!srConfig?.apiToken) return;
    navigator.clipboard.writeText(srConfig.apiToken);
    setCopiedSrToken(true);
    setTimeout(() => setCopiedSrToken(false), 2000);
  };

  const handleCopyStreamerbotScript = () => {
    const script = buildStreamerbotSongRequestScript(
      srConfig?.apiToken || '',
      language === 'ru' ? 'ru' : 'en'
    );
    navigator.clipboard.writeText(script);
    setCopiedSrScript(true);
    useToastStore.getState().success(
      'Streamer.bot C# Script Copied',
      'Paste it into Core -> C# -> Execute C# Code in Streamer.bot (your API token is pre-filled).'
    );
    setTimeout(() => setCopiedSrScript(false), 2500);
  };

  const handleCopyObsDockUrl = () => {
    const tokenPart = srConfig?.apiToken ? `?token=${encodeURIComponent(srConfig.apiToken)}` : '';
    const dockUrl = `http://127.0.0.1:19847/dashboard${tokenPart}`;
    navigator.clipboard.writeText(dockUrl);
    setCopiedObsDockUrl(true);
    useToastStore.getState().success(
      language === 'ru' ? 'Ссылка OBS Dock скопирована' : 'OBS Queue Dock URL Copied',
      language === 'ru'
        ? 'Вставьте её в OBS -> Docks -> Custom Browser Docks.'
        : 'Paste it into OBS -> Docks -> Custom Browser Docks.'
    );
    setTimeout(() => setCopiedObsDockUrl(false), 2500);
  };

  const handleCopyRefundScript = () => {
    const script = buildStreamerbotRefundScript(language === 'ru' ? 'ru' : 'en');
    navigator.clipboard.writeText(script);
    setCopiedRefundScript(true);
    useToastStore.getState().success(
      language === 'ru' ? 'C# скрипт возврата скопирован' : 'Refund Action C# Script Copied',
      language === 'ru'
        ? 'Создайте в Streamer.bot Action "Otofy Refund" и вставьте этот код.'
        : 'Create an Action named "Otofy Refund" in Streamer.bot and paste this code.'
    );
    setTimeout(() => setCopiedRefundScript(false), 2500);
  };

  const handleToggleAllowedSource = (source: 'YT' | 'SC') => {
    if (!srConfig) return;
    const current = srConfig.allowedSources || ['YT', 'SC'];
    const exists = current.includes(source);
    if (exists && current.length <= 1) return;
    const next = exists ? current.filter((s) => s !== source) : [...current, source];
    void updateSrConfig({ allowedSources: next });
  };

  const commitBlacklistKeywords = () => {
    const parsed = blacklistInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    void updateSrConfig({ blacklistedKeywords: parsed });
  };

  // Fetch cache size and audio output devices
  useEffect(() => {
    // 1. Audio devices
    const updateDevices = async () => {
      try {
        if (navigator.mediaDevices?.enumerateDevices) {
          const devs = await navigator.mediaDevices.enumerateDevices();
          const outputs = devs
            .filter((d) => d.kind === 'audiooutput')
            .map((d, index) => ({
              deviceId: d.deviceId,
              label: d.label || `Speaker / Headphone ${index + 1}`,
            }));
          setAudioDevices(outputs.length > 0 ? outputs : [{ deviceId: 'default', label: t.settings?.playback?.defaultDevice || 'Default System Output' }]);
        }
      } catch (err) {
        console.warn('Failed to enumerate audio devices:', err);
      }
    };
    updateDevices();

    // 2. Cache size via Electron IPC
    if (window.electronAPI?.getCacheSize) {
      window.electronAPI.getCacheSize().then((res) => {
        setCacheSize(res.formatted);
      }).catch(() => setCacheSize('0 MB'));
    } else {
      setCacheSize('0 MB (Browser)');
    }

    if (window.electronAPI?.getCoverCacheStats) {
      window.electronAPI.getCoverCacheStats().then((stats) => {
        setCoverCacheStats({ diskBytes: stats.diskBytes, diskFiles: stats.diskFiles });
      }).catch(() => setCoverCacheStats({ diskBytes: 0, diskFiles: 0 }));
    }

    // 3. App version via Electron IPC
    if (window.electronAPI?.getAppVersion) {
      window.electronAPI.getAppVersion().then((ver) => {
        if (ver) setAppVersion(ver);
      }).catch(() => {});
    }

    // 4. Song Request & OBS Overlay config via Electron IPC
    if (window.electronAPI?.getSongRequestConfig) {
      window.electronAPI.getSongRequestConfig().then((cfg) => {
        if (cfg) {
          setSrConfig(cfg);
          setBlacklistInput((cfg.blacklistedKeywords || []).join(', '));
        }
      }).catch(() => {});
    }

    // 5. Initial resolver & playback log stats
    void refreshResolverLogs();
  }, [t.settings?.playback?.defaultDevice]);

  const handleClearCache = async () => {
    setIsClearingCache(true);
    try {
      if (window.electronAPI?.clearCache) {
        await window.electronAPI.clearCache();
      }
      if (window.electronAPI?.getCacheSize) {
        const res = await window.electronAPI.getCacheSize().catch(() => null);
        setCacheSize(res?.formatted || '0 MB');
      } else {
        setCacheSize('0 MB');
      }
      useToastStore.getState().success(
        t.settings?.storage?.cacheClearedToast || 'Cache Cleared',
        t.settings?.storage?.cacheClearedToastDesc || 'Temporary files and network cache have been removed.'
      );
    } catch (err: any) {
      useToastStore.getState().error('Error', err?.message || 'Failed to clear cache.');
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleClearCoverCache = async () => {
    if (isClearingCoverCache) return;
    setIsClearingCoverCache(true);
    try {
      if (window.electronAPI?.clearCoverCache) {
        await window.electronAPI.clearCoverCache();
      }
      setCoverCacheStats({ diskBytes: 0, diskFiles: 0 });
      useToastStore.getState().success(
        t.settings?.storage?.coversClearedToast || 'Artwork Cache Cleared',
        t.settings?.storage?.coversClearedToastDesc || 'Local cover art thumbnails and full artwork cache have been cleared.'
      );
    } catch (err: any) {
      useToastStore.getState().error(
        t.moods?.errorTitle || 'Error',
        err?.message || t.settings?.storage?.coversClearError || 'Failed to clear artwork cache.'
      );
    } finally {
      setIsClearingCoverCache(false);
    }
  };

  const handleChangeDownloadsFolder = async () => {
    if (window.electronAPI?.selectDownloadsFolder) {
      const selected = await window.electronAPI.selectDownloadsFolder();
      if (selected) {
        settings.setDownloadsPath(selected);
        useToastStore.getState().success(
          t.settings?.storage?.folderUpdatedToast || 'Downloads Folder Updated',
          selected
        );
      }
    }
  };

  const handleOpenDownloadsFolder = () => {
    if (window.electronAPI?.openFolder) {
      window.electronAPI.openFolder(settings.downloadsPath);
    }
  };

  const handleExportBackup = async () => {
    if (isExportingBackup) return;
    setIsExportingBackup(true);
    try {
      const backupData = await exportOtofyBackup();
      const success = await downloadOtofyBackup(backupData);
      if (success) {
        useToastStore.getState().success(
          'Otofy Export Complete',
          `Exported ${backupData.stats.playlistsCount} playlists and ${backupData.stats.likedTracksCount} liked tracks (.oto)`
        );
      }
    } catch (err: any) {
      console.error('Failed to export library:', err);
      useToastStore.getState().error('Otofy Export Failed', err?.message || 'Could not export library.');
    } finally {
      setIsExportingBackup(false);
    }
  };

  const handleOpenImportBackup = () => {
    useLibraryStore.getState().openImportModal('oto');
  };

  const handleToggleHwAccel = async () => {
    const nextVal = !settings.hardwareAcceleration;
    await settings.setHardwareAcceleration(nextVal);
    setShowRestartModal(true);
  };

  const handleRelaunch = () => {
    if (window.electronAPI?.relaunchApp) {
      window.electronAPI.relaunchApp();
    } else {
      window.location.reload();
    }
  };

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    try {
      if (window.electronAPI?.checkForUpdates) {
        const res = await window.electronAPI.checkForUpdates();
        setUpdateInfo(res);
        if (res.hasUpdate) {
          useLibraryStore.getState().openUpdateModal(res);
        } else {
          useToastStore.getState().success(
            t.settings?.updates?.upToDateToast || 'Up to Date',
            (t.settings?.updates?.upToDateToastDesc || 'You are running the latest version of Otofy ({version}).').replace('{version}', res.currentVersion)
          );
        }
      } else {
        setUpdateInfo({
          hasUpdate: false,
          canAutoInstall: false,
          currentVersion: `${appVersion} (Web)`,
          latestVersion: appVersion,
          releaseNotes: t.settings?.updates?.browserPreviewNotes || 'Running in browser preview mode.',
        });
      }
    } catch (err: any) {
      useToastStore.getState().error('Update Check Failed', err?.message || 'Failed to query GitHub releases.');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleDownloadAndInstallUpdate = async () => {
    setIsDownloadingUpdate(true);
    setUpdateProgress({ percent: 0, transferred: 0, total: 0 });
    let unsubProgress: (() => void) | undefined;
    try {
      if (window.electronAPI?.onUpdateDownloadProgress) {
        unsubProgress = window.electronAPI.onUpdateDownloadProgress((prog) => {
          setUpdateProgress(prog);
        });
      }
      if (window.electronAPI?.downloadAndInstallUpdate) {
        const res = await window.electronAPI.downloadAndInstallUpdate();
        if (!res.success) {
          useToastStore.getState().error('Update Failed', res.error || 'Failed to download installer.');
          setIsDownloadingUpdate(false);
          setUpdateProgress(null);
        }
      }
    } catch (err: any) {
      useToastStore.getState().error('Update Error', err?.message || 'Error occurred during update download.');
      setIsDownloadingUpdate(false);
      setUpdateProgress(null);
    } finally {
      if (unsubProgress) unsubProgress();
    }
  };

  return (
    <div
      id="settings-screen"
      className="flex-1 overflow-y-auto px-6 lg:px-12 py-8 select-none text-[#142347] dark:text-white"
    >
      <div className="flex items-center gap-4 mb-8">
        <button
          id="settings-back-btn"
          onClick={navigateBack}
          className="p-2.5 rounded-full text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          title={t.settings?.backBtnTitle || 'Go back'}
        >
          <ArrowLeft size={20} />
        </button>
        <div>
          <h1 className="text-3xl lg:text-4xl font-black tracking-tight drop-shadow-xs">
            {t.settings?.headerTitle || 'Settings'}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-white/60 font-medium mt-1">
            {t.settings?.headerSubtitle || 'Configure playback, audio engine, startup behavior, and local storage.'}
          </p>
        </div>
      </div>

      <div className="max-w-4xl space-y-8 pb-16">
        <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2.5 mb-4">
            <div className="flex items-center gap-2.5">
              <Cloud size={18} className="text-[#142347] dark:text-white" />
              <h2 className="text-base font-bold">
                {t.settings?.cloud?.sectionTitle || 'Account & Cloud Sync'}
              </h2>
            </div>
            {cloudUser && (
              <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-[#142347]/[0.07] dark:bg-white/12 text-[#142347] dark:text-white">
                {cloudUser.username} · Synced
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-4 py-2">
            <div className="flex items-center gap-3 max-w-xl min-w-0">
              {cloudUser && (
                <div className="w-10 h-10 rounded-xl bg-[#142347] dark:bg-white text-white dark:text-black font-extrabold text-sm flex items-center justify-center uppercase shrink-0 overflow-hidden border border-black/10 dark:border-white/15">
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
                </div>
              )}
              <div className="min-w-0">
                <span className="text-sm font-semibold block truncate">
                  {cloudUser
                    ? `Signed in as ${cloudUser.username} (${cloudUser.email || 'Otofy Cloud'})`
                    : t.settings?.cloud?.rowTitle || 'Otofy Cloud, YouTube Music & SoundCloud'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.cloud?.rowDesc || 'Sign in to Otofy Cloud to sync liked songs & playlists across Desktop and Mobile, or connect YouTube Music and SoundCloud.'}
                </p>
              </div>
            </div>
            <button
              onClick={() => useLibraryStore.getState().toggleSyncModal()}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] text-white dark:bg-white dark:text-black hover:opacity-90 transition-opacity flex items-center gap-2 cursor-pointer shadow-xs shrink-0"
            >
              <Cloud size={14} />
              <span>{t.settings?.cloud?.manageBtn || 'Manage Accounts'}</span>
            </button>
          </div>
        </section>

        <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center gap-2.5 mb-4">
            <Globe size={18} className="text-[#142347] dark:text-white" />
            <h2 className="text-base font-bold">
              {t.settings?.appearance?.sectionTitle || 'Appearance & Language'}
            </h2>
          </div>

          <div className="space-y-4 divide-y divide-black/5 dark:divide-white/10">
            <div className="flex items-center justify-between gap-4 pt-1">
              <div>
                <span className="text-sm font-semibold block">
                  {t.settings?.appearance?.languageTitle || 'Interface Language'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.appearance?.languageDesc || 'Choose your preferred language for all interface elements and tooltips.'}
                </p>
              </div>
              <select
                id="select-interface-language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as any)}
                className="bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-black/30 dark:focus:border-white/40 cursor-pointer shadow-xs"
              >
                {supportedLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.nativeName} ({lang.name})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.appearance?.themeTitle || 'Visual Theme'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.appearance?.themeDesc || 'Crystal liquid glass light theme or deep obsidian OLED dark theme.'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/10 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    theme === 'light'
                      ? 'bg-white text-[#142347] shadow-xs'
                      : 'text-slate-600 dark:text-white/60 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <Sun size={13} className="shrink-0" />
                  <span>{t.settings?.appearance?.themeLight || 'Light Theme'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-[#181820] text-white shadow-xs'
                      : 'text-slate-600 dark:text-white/60 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <Moon size={13} className="shrink-0" />
                  <span>{t.settings?.appearance?.themeDark || 'Dark Theme'}</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <CollapsibleSection
          id="settings-listen-together-section"
          icon={<Radio size={18} />}
          title={language === 'ru' ? 'Listen Together и облако' : 'Listen Together & Cloud Controls'}
          subtitle={
            language === 'ru'
              ? 'Настройки совместного прослушивания, приглашений и доступа гостей'
              : 'Configure shared listening rooms, invite links, and guest controls'
          }
        >
          <div className="pt-2">
            <CloudSyncSettingsCard />
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          id="settings-lan-connect-section"
          icon={<Smartphone size={18} />}
          title={language === 'ru' ? 'Управление с телефона (Wi-Fi / LAN)' : 'Phone Remote & LAN Connect'}
          subtitle={
            language === 'ru'
              ? 'Локальный сервер для управления Otofy с телефона в одной сети Wi-Fi'
              : 'Local Wi-Fi control server to switch tracks and transfer playback with mobile'
          }
        >
          <div className="pt-2">
            <LanConnectSettingsCard />
          </div>
        </CollapsibleSection>

        <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center gap-2.5 mb-4">
            <Sparkles size={18} className="text-[#142347] dark:text-white" />
            <h2 className="text-base font-bold">
              {t.settingsPersonalization?.sectionTitle || 'Personalization & My Wave'}
            </h2>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3">
            <div className="max-w-xl">
              <span className="text-sm font-semibold block">
                {t.settingsPersonalization?.rowTitle || 'Favorite Artists & Recommendation Calibration'}
              </span>
              <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                {settings.favoriteArtists && settings.favoriteArtists.length > 0
                  ? (t.settingsPersonalization?.rowSubtitleConfigured || 'Selected artists ({count}): {artists}')
                      .replace('{count}', String(settings.favoriteArtists.length))
                      .replace('{artists}', settings.favoriteArtists.join(', '))
                  : (t.settingsPersonalization?.rowSubtitleEmpty ||
                      'No favorite artists selected yet. Calibrate to power your personal "My Wave" endless station.')}
              </p>

              {settings.favoriteArtists && settings.favoriteArtists.length > 0 && (
                <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                  {settings.favoriteArtists.map((artistName) => {
                    const avatar = settings.favoriteArtistAvatars?.[artistName];
                    return (
                      <div
                        key={artistName}
                        className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/10 border border-black/5 dark:border-white/10 text-xs font-medium text-slate-800 dark:text-white/90"
                      >
                        <div className="w-5 h-5 rounded-full overflow-hidden bg-black/10 dark:bg-white/10 shrink-0 flex items-center justify-center">
                          {avatar ? (
                            <CoverImage
                              src={avatar}
                              alt={artistName}
                              tier="thumb"
                              className="w-full h-full object-cover"
                              fallback={<User size={11} className="text-slate-600 dark:text-white/60" />}
                            />
                          ) : (
                            <User size={11} className="text-slate-600 dark:text-white/60" />
                          )}
                        </div>
                        <span className="truncate max-w-[120px]">{artistName}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => settings.setIsOnboardingModalOpen(true)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] text-white dark:bg-white dark:text-black hover:opacity-90 transition-opacity flex items-center gap-2 cursor-pointer shadow-xs"
              >
                <Sparkles size={14} />
                <span>{t.settingsPersonalization?.configureBtn || 'Configure Artists'}</span>
              </button>
              {settings.favoriteArtists && settings.favoriteArtists.length > 0 && (
                <button
                  onClick={() => {
                    invalidateWaveCache();
                    settings.resetOnboarding();
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-medium border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  title={t.settingsPersonalization?.resetBtn || 'Reset'}
                >
                  {t.settingsPersonalization?.resetBtn || 'Reset'}
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center gap-2.5 mb-4">
            <Volume2 size={18} className="text-[#142347] dark:text-white" />
            <h2 className="text-base font-bold">
              {t.settings?.playback?.sectionTitle || 'Playback'}
            </h2>
          </div>

          <div className="space-y-4 divide-y divide-black/5 dark:divide-white/10">
            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.autoplay?.rowTitle || 'Autoplay similar tracks'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.autoplay?.rowDesc || 'Enjoy non-stop listening. When your queue reaches the end, Otofy will automatically load and continue playing similar music.'}
                </p>
              </div>
              <button
                id="toggle-autoplay-btn"
                onClick={() => settings.setAutoplay(!settings.autoplay)}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  settings.autoplay ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    settings.autoplay ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="pt-4">
              <div className="flex items-center justify-between gap-4">
                <div className="max-w-xl">
                  <span className="text-sm font-semibold block">
                    {t.settings?.playback?.crossfade || 'Crossfade songs'}
                  </span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                    {t.settings?.playback?.crossfadeDesc || 'Seamlessly transition between songs using the Dual Deck (A/B) Web Audio engine.'}
                  </p>
                </div>
                <button
                  id="toggle-crossfade-btn"
                  onClick={() => settings.setCrossfadeEnabled(!settings.crossfadeEnabled)}
                  className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                    settings.crossfadeEnabled ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                      settings.crossfadeEnabled ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                    }`}
                  />
                </button>
              </div>

              {settings.crossfadeEnabled && (
                <div className="mt-4 pl-4 border-l-2 border-black/20 dark:border-white/30 space-y-2 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-[#64748B] dark:text-white/70">
                      {t.settings?.playback?.crossfadeDuration || 'Crossfade transition duration:'}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/10 text-[#142347] dark:text-white">
                      {settings.crossfadeDuration}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min="1"
                    max="12"
                    step="1"
                    value={settings.crossfadeDuration}
                    onChange={(e) => settings.setCrossfadeDuration(Number(e.target.value))}
                    className="w-full accent-[#142347] dark:accent-white cursor-pointer h-1.5 bg-slate-200 dark:bg-white/20 rounded-lg appearance-none"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.playback?.normalizeVolume || 'Normalize volume'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.playback?.normalizeVolumeDesc || 'Set the same loudness level for all tracks using the studio-grade dynamic compressor.'}
                </p>
              </div>
              <button
                id="toggle-normalize-volume-btn"
                onClick={() => settings.setNormalizeVolume(!settings.normalizeVolume)}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  settings.normalizeVolume ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    settings.normalizeVolume ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.playback?.monoAudio || 'Mono audio'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.playback?.monoAudioDesc || 'Combine stereo left and right channels into a single mono output for single-speaker listening.'}
                </p>
              </div>
              <button
                id="toggle-mono-audio-btn"
                onClick={() => settings.setMonoAudio(!settings.monoAudio)}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  settings.monoAudio ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    settings.monoAudio ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.playback?.outputDevice || 'Audio output device'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.playback?.outputDeviceDesc || 'Select specific speakers, headphones, or external audio interfaces.'}
                </p>
              </div>
              <select
                id="select-audio-output-device"
                value={settings.audioOutputDeviceId}
                onChange={(e) => settings.setAudioOutputDeviceId(e.target.value)}
                className="max-w-xs bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-black/30 dark:focus:border-white/40 cursor-pointer shadow-xs truncate"
              >
                {audioDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-black/5 dark:border-white/5">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.playback?.discordRpc || 'Discord Rich Presence'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.playback?.discordRpcDesc || 'Choose how your playback activity is displayed in Discord.'}
                </p>
              </div>
              <select
                id="select-discord-presence-mode"
                value={settings.discordPresenceMode || 'listening'}
                onChange={(e) => {
                  const mode = e.target.value as 'playing' | 'listening';
                  settings.setDiscordPresenceMode(mode);
                  const playerState = usePlayerStore.getState();
                  if (playerState.activeTrack) {
                    playerState.seek(playerState.currentTime);
                  }
                }}
                className="bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-black/30 dark:focus:border-white/40 cursor-pointer shadow-xs"
              >
                <option value="listening">
                  {t.settings?.playback?.discordModeListening || 'Music Mode (Listening status with progress bar)'}
                </option>
                <option value="playing">
                  {t.settings?.playback?.discordModePlaying || 'Game Mode (App icon in voice channels)'}
                </option>
              </select>
            </div>
          </div>
        </section>

        <CollapsibleSection
          id="settings-obs-streaming-section"
          icon={<Tv size={18} />}
          title={language === 'ru' ? 'OBS Studio и Streamer.bot (Стриминг)' : 'OBS Studio & Streamer.bot'}
          subtitle={
            language === 'ru'
              ? 'Оверлей текущего трека для OBS и заказы треков зрителями Twitch'
              : 'Now Playing browser overlay for OBS and Twitch Channel Points / !sr bot'
          }
          badge={
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                settings.obsOverlayEnabled !== false || srConfig?.enabled
                  ? 'bg-[#142347] text-white border-[#142347] dark:bg-white dark:text-black dark:border-white'
                  : 'bg-black/5 text-[#64748B] border-black/10 dark:bg-white/10 dark:text-white/60 dark:border-white/10'
              }`}
            >
              {settings.obsOverlayEnabled !== false || srConfig?.enabled ? 'Active' : 'Off'}
            </span>
          }
        >
          <div className="space-y-5 divide-y divide-black/5 dark:divide-white/10 pt-2">
            {/* OBS Overlay block (moved out of Playback) */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="max-w-xl">
                  <span className="text-sm font-semibold block">
                    {t.settings?.playback?.obsOverlay || 'OBS Studio Overlay (Now Playing)'}
                  </span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                    {t.settings?.playback?.obsOverlayDesc || 'Local microserver to display the currently playing track in your stream on port 19847.'}
                  </p>
                </div>
                <button
                  type="button"
                  id="toggle-obs-overlay-btn"
                  onClick={() => settings.setObsOverlayEnabled(settings.obsOverlayEnabled === false)}
                  className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                    settings.obsOverlayEnabled !== false ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                      settings.obsOverlayEnabled !== false ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                    }`}
                  />
                </button>
              </div>

              {settings.obsOverlayEnabled !== false && (
                <div className="space-y-3">
                  <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/10 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />
                      <code className="text-xs font-mono bg-black/5 dark:bg-white/10 px-2 py-1 rounded text-neutral-800 dark:text-neutral-200 select-all">
                        http://127.0.0.1:19847
                      </code>
                      <span className="text-[11px] text-[#64748B] dark:text-white/50 hidden md:inline truncate">
                        In OBS, add a &quot;Browser&quot; source (480 × 150).
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={handleCopyObsUrl}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-white/10 hover:bg-black/5 dark:hover:bg-white/15 border border-black/10 dark:border-white/15 rounded-lg text-xs font-medium transition-colors shadow-xs cursor-pointer"
                      >
                        {copiedObsUrl ? (
                          <>
                            <Check size={14} className="text-emerald-500" />
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              {t.settings?.playback?.obsOverlayCopied || 'Copied!'}
                            </span>
                          </>
                        ) : (
                          <>
                            <Copy size={14} />
                            <span>{t.settings?.playback?.obsOverlayCopyUrl || 'Copy URL'}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (window.electronAPI?.openExternal) {
                            window.electronAPI.openExternal('http://127.0.0.1:19847');
                          } else {
                            window.open('http://127.0.0.1:19847', '_blank');
                          }
                        }}
                        className="p-1.5 text-[#64748B] dark:text-white/60 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                        title="Open in browser"
                      >
                        <ExternalLink size={15} />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-1">
                    <div>
                      <span className="text-xs font-semibold block">Overlay Theme</span>
                      <p className="text-[11px] text-[#64748B] dark:text-white/60 mt-0.5">
                        Switch live between OBS overlay player styles. Recommended OBS Browser Source dimensions are shown in parentheses.
                      </p>
                    </div>
                    <select
                      id="select-obs-overlay-theme"
                      value={srConfig?.obsTheme || '1bit'}
                      onChange={(e) => void updateSrConfig({ obsTheme: e.target.value as ObsOverlayTheme })}
                      className="bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-black/30 dark:focus:border-white/40 cursor-pointer shadow-xs shrink-0"
                    >
                      <option value="1bit">1-Bit Pixel (464 × 140)</option>
                      <option value="adaptive">Minimal Adaptive (480 × 150)</option>
                      <option value="chrome">Liquid Chrome (600 × 210)</option>
                      <option value="editorial">Glass Editorial (380 × 320)</option>
                      <option value="vinyl">Vinyl Spin (490 × 155)</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Streamer.bot Song Requests block */}
            <div className="pt-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Terminal size={16} className="text-[#142347] dark:text-white" />
                  <h3 className="text-sm font-bold">Streamer.bot Song Requests</h3>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    srConfig?.enabled
                      ? 'bg-[#142347] text-white border-[#142347] dark:bg-white dark:text-black dark:border-white'
                      : 'bg-black/5 text-[#64748B] border-black/10 dark:bg-white/10 dark:text-white/60 dark:border-white/10'
                  }`}
                >
                  {srConfig?.enabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>

              <div className="space-y-4 divide-y divide-black/5 dark:divide-white/10">
            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">Enable Song Requests API</span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  Accept Twitch Channel Point redemptions and !sr chat requests from Streamer.bot on localhost.
                </p>
              </div>
              <button
                type="button"
                id="toggle-sr-enabled-btn"
                onClick={() => void updateSrConfig({ enabled: !srConfig?.enabled })}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  srConfig?.enabled ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    srConfig?.enabled ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="pt-4 space-y-3">
              <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/10 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-white/50 shrink-0">
                    Endpoint
                  </span>
                  <code className="text-xs font-mono bg-black/5 dark:bg-white/10 px-2 py-1 rounded text-[#142347] dark:text-white truncate select-all">
                    http://127.0.0.1:19847/api/sr/request
                  </code>
                </div>
                <button
                  type="button"
                  onClick={handleCopySrEndpoint}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-white/10 hover:bg-black/5 dark:hover:bg-white/15 border border-black/10 dark:border-white/15 rounded-lg text-xs font-medium transition-colors shadow-xs shrink-0 cursor-pointer"
                >
                  {copiedSrEndpoint ? (
                    <>
                      <Check size={14} className="text-emerald-500" />
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} />
                      <span>Copy Endpoint</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-sm font-semibold block">Local API Token (X-Otofy-Token)</span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                    Required header for Streamer.bot requests so other local tools cannot queue tracks unauthenticated.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type={showSrToken ? 'text' : 'password'}
                    readOnly
                    value={srConfig?.apiToken || ''}
                    className="w-44 bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs font-mono focus:outline-none select-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSrToken((prev) => !prev)}
                    className="p-2 rounded-xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 transition-colors cursor-pointer"
                    title={showSrToken ? 'Hide token' : 'Show token'}
                  >
                    {showSrToken ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopySrToken}
                    className="px-2.5 py-1.5 rounded-xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    {copiedSrToken ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                    <span>{copiedSrToken ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRegenerateSrToken}
                    disabled={isRegeneratingToken}
                    className="px-2.5 py-1.5 rounded-xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                    title="Generate new token"
                  >
                    <RefreshCw size={13} className={isRegeneratingToken ? 'animate-spin' : ''} />
                    <span>Regenerate</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block bg-black/[0.02] dark:bg-white/[0.03] border border-black/5 dark:border-white/10 rounded-xl p-3">
                <span className="text-xs font-semibold block">Max Duration (min)</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={Math.max(1, Math.round((srConfig?.maxDurationSec ?? 420) / 60))}
                  onChange={(e) => {
                    const mins = Math.max(1, Math.min(60, Number(e.target.value) || 7));
                    void updateSrConfig({ maxDurationSec: mins * 60 });
                  }}
                  className="mt-1.5 w-full bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:outline-none"
                />
              </label>

              <label className="block bg-black/[0.02] dark:bg-white/[0.03] border border-black/5 dark:border-white/10 rounded-xl p-3">
                <span className="text-xs font-semibold block">Max Queue Size</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={srConfig?.maxQueueSize ?? 20}
                  onChange={(e) => {
                    const size = Math.max(1, Math.min(100, Number(e.target.value) || 20));
                    void updateSrConfig({ maxQueueSize: size });
                  }}
                  className="mt-1.5 w-full bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:outline-none"
                />
              </label>

              <label className="block bg-black/[0.02] dark:bg-white/[0.03] border border-black/5 dark:border-white/10 rounded-xl p-3">
                <span className="text-xs font-semibold block">Max per Viewer</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={srConfig?.maxPerUser ?? 2}
                  onChange={(e) => {
                    const count = Math.max(1, Math.min(20, Number(e.target.value) || 2));
                    void updateSrConfig({ maxPerUser: count });
                  }}
                  className="mt-1.5 w-full bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:outline-none"
                />
              </label>
            </div>

            <div className="pt-4 flex items-center justify-between gap-4">
              <div>
                <span className="text-sm font-semibold block">Allowed Sources</span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  Choose which platforms viewers can request tracks from.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(['YT', 'SC'] as const).map((src) => {
                  const active = (srConfig?.allowedSources || ['YT', 'SC']).includes(src);
                  return (
                    <button
                      key={src}
                      type="button"
                      onClick={() => handleToggleAllowedSource(src)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#142347] text-white border-[#142347] dark:bg-white dark:text-black dark:border-white'
                          : 'bg-black/5 text-[#64748B] border-black/10 dark:bg-white/5 dark:text-white/50 dark:border-white/10'
                      }`}
                    >
                      {src === 'YT' ? 'YouTube' : 'SoundCloud'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between gap-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">Block Duplicate Tracks</span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  Reject requests that match the currently playing song or an already pending request.
                </p>
              </div>
              <button
                type="button"
                id="toggle-sr-dedupe-btn"
                onClick={() => void updateSrConfig({ allowDuplicates: !srConfig?.allowDuplicates })}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  !srConfig?.allowDuplicates ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    !srConfig?.allowDuplicates
                      ? 'translate-x-6 bg-white dark:bg-black'
                      : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="pt-4 flex items-center justify-between gap-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">Immediate 3s Crossfade Interrupt</span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  Smoothly crossfade (3s) over background music on new requests, while queuing FIFO behind active viewer requests.
                </p>
              </div>
              <button
                type="button"
                id="toggle-sr-crossfade-btn"
                onClick={() =>
                  void updateSrConfig({ interruptWithCrossfade: srConfig?.interruptWithCrossfade === false })
                }
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  srConfig?.interruptWithCrossfade !== false
                    ? 'bg-[#142347] dark:bg-white'
                    : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    srConfig?.interruptWithCrossfade !== false
                      ? 'translate-x-6 bg-white dark:bg-black'
                      : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="pt-4 space-y-1.5">
              <span className="text-sm font-semibold block">Blacklisted Keywords</span>
              <p className="text-xs text-[#64748B] dark:text-white/60">
                Comma-separated words or phrases to block automatically (checked against query, title, and artist).
              </p>
              <input
                type="text"
                value={blacklistInput}
                onChange={(e) => setBlacklistInput(e.target.value)}
                onBlur={commitBlacklistKeywords}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitBlacklistKeywords();
                }}
                placeholder="e.g. 10 hours, earrape, bass boosted"
                className="w-full bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-black/30 dark:focus:border-white/40"
              />
            </div>

            <div className="pt-4 space-y-4 min-w-0">
              <div className="flex flex-col gap-3 min-w-0">
                <div className="min-w-0">
                  <span className="text-sm font-semibold block">Streamer.bot C# Action Script &amp; OBS Dock</span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5 break-words">
                    Handles Twitch Channel Point Redemptions (keeps redemptions refundable for OBS Dock &amp; auto-refunds on reject/offline) and !sr chat commands with your token pre-filled.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <button
                    type="button"
                    id="copy-streamerbot-cs-btn"
                    onClick={handleCopyStreamerbotScript}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] text-white dark:bg-white dark:text-black hover:opacity-90 transition-opacity flex items-center gap-2 cursor-pointer shadow-xs shrink-0"
                  >
                    {copiedSrScript ? <Check size={14} /> : <Code size={14} />}
                    <span>{copiedSrScript ? 'Copied C# Script!' : 'Copy Streamer.bot C# Script'}</span>
                  </button>

                  <button
                    type="button"
                    id="copy-obs-dock-url-btn"
                    onClick={handleCopyObsDockUrl}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 border border-black/10 dark:border-white/15 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
                  >
                    {copiedObsDockUrl ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                    <span>
                      {copiedObsDockUrl
                        ? (language === 'ru' ? 'Скопировано!' : 'Copied Dock URL!')
                        : 'Copy OBS Queue Dock URL'}
                    </span>
                  </button>

                  <button
                    type="button"
                    id="copy-streamerbot-refund-cs-btn"
                    onClick={handleCopyRefundScript}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 border border-black/10 dark:border-white/15 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
                  >
                    {copiedRefundScript ? <Check size={14} className="text-emerald-500" /> : <RotateCcw size={14} />}
                    <span>
                      {copiedRefundScript
                        ? (language === 'ru' ? 'Скрипт возврата скопирован!' : 'Copied Refund C#!')
                        : 'Copy Refund Action C#'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Native 4-step setup guide (RU / EN) */}
              <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/10 rounded-xl p-4 space-y-2.5 min-w-0 overflow-hidden break-words">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#142347] dark:text-white">
                    {language === 'ru'
                      ? 'Пошаговая настройка (4 простых шага)'
                      : 'Quick Setup Guide (4 Simple Steps)'}
                  </span>
                </div>

                {language === 'ru' ? (
                  <ol className="space-y-2 text-xs text-[#475569] dark:text-white/75 leading-relaxed">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        1
                      </span>
                      <span>
                        Включи API выше и нажми <strong className="text-[#142347] dark:text-white">Copy Streamer.bot C# Script</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        2
                      </span>
                      <span>
                        <strong className="text-[#142347] dark:text-white">Streamer.bot → Actions</strong>: ПКМ →{' '}
                        <strong className="text-[#142347] dark:text-white">Add</strong> (<code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Otofy Song Request</code>) →{' '}
                        <strong className="text-[#142347] dark:text-white">Sub-Actions → Add → Core → C# → Execute C# Code</strong> →{' '}
                        <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Ctrl+A</code>,{' '}
                        <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Delete</code>,{' '}
                        <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Ctrl+V</code> → вкладка{' '}
                        <strong className="text-[#142347] dark:text-white">References → Find Refs</strong> →{' '}
                        <strong className="text-[#142347] dark:text-white">Save and Compile</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        3
                      </span>
                      <span>
                        <strong className="text-[#142347] dark:text-white">Triggers → Add → Twitch → Channel Reward → Reward Redemption</strong> → выбери награду (включи{' '}
                        <em>«Требовать ввести текст»</em>).{' '}
                        <em className="text-[#64748B] dark:text-white/60">
                          Важно: чтобы работал автоматический и ручной возврат баллов, награда должна быть создана внутри{' '}
                          <strong className="text-[#142347] dark:text-white">Streamer.bot</strong> (
                          <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">
                            Platforms → Twitch → Channel Point Rewards → Add
                          </code>
                          ), так как Twitch API запрещает ботам отменять награды, созданные на сайте Twitch.
                        </em>
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        4
                      </span>
                      <span>
                        <strong className="text-[#142347] dark:text-white">OBS Dock (очередь и скип):</strong> нажми{' '}
                        <strong className="text-[#142347] dark:text-white">Copy OBS Queue Dock URL</strong> → в OBS открой{' '}
                        <strong className="text-[#142347] dark:text-white">Docks → Custom Browser Docks</strong>, вставь ссылку.{' '}
                        <em className="text-[#64748B] dark:text-white/60">
                          (Для кнопки «Вернуть баллы»: включи в Streamer.bot{' '}
                          <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Servers/Clients → HTTP Server</code>{' '}
                          на порту <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">7474</code> и добавь Action{' '}
                          <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Otofy Refund</code> через кнопку{' '}
                          <strong className="text-[#142347] dark:text-white">Copy Refund Action C#</strong> выше.)
                        </em>
                      </span>
                    </li>
                  </ol>
                ) : (
                  <ol className="space-y-2 text-xs text-[#475569] dark:text-white/75 leading-relaxed">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        1
                      </span>
                      <span>
                        Turn ON the API toggle above and click <strong className="text-[#142347] dark:text-white">Copy Streamer.bot C# Script</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        2
                      </span>
                      <span>
                        <strong className="text-[#142347] dark:text-white">Streamer.bot → Actions</strong>: Right-click →{' '}
                        <strong className="text-[#142347] dark:text-white">Add</strong> (<code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Otofy Song Request</code>) →{' '}
                        <strong className="text-[#142347] dark:text-white">Sub-Actions → Add → Core → C# → Execute C# Code</strong> →{' '}
                        <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Ctrl+A</code>,{' '}
                        <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Delete</code>,{' '}
                        <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Ctrl+V</code> →{' '}
                        <strong className="text-[#142347] dark:text-white">References → Find Refs</strong> →{' '}
                        <strong className="text-[#142347] dark:text-white">Save and Compile</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        3
                      </span>
                      <span>
                        <strong className="text-[#142347] dark:text-white">Triggers → Add → Twitch → Channel Reward → Reward Redemption</strong> → pick your reward (enable{' '}
                        <em>&ldquo;Require Viewer to Enter Text&rdquo;</em>).{' '}
                        <em className="text-[#64748B] dark:text-white/60">
                          Important: for automatic and manual point refunds to work on Twitch, the Channel Point reward must be created inside{' '}
                          <strong className="text-[#142347] dark:text-white">Streamer.bot</strong> (
                          <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">
                            Platforms → Twitch → Channel Point Rewards → Add
                          </code>
                          ), because Twitch&apos;s API blocks bots from cancelling rewards created on the Twitch website.
                        </em>
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        4
                      </span>
                      <span>
                        <strong className="text-[#142347] dark:text-white">OBS Dock (queue &amp; skip):</strong> click{' '}
                        <strong className="text-[#142347] dark:text-white">Copy OBS Queue Dock URL</strong> → in OBS open{' '}
                        <strong className="text-[#142347] dark:text-white">Docks → Custom Browser Docks</strong> and paste the URL.{' '}
                        <em className="text-[#64748B] dark:text-white/60">
                          (For the Refund button: enable{' '}
                          <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Servers/Clients → HTTP Server</code>{' '}
                          on port <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">7474</code> in Streamer.bot and add an{' '}
                          <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">Otofy Refund</code> action using{' '}
                          <strong className="text-[#142347] dark:text-white">Copy Refund Action C#</strong> above.)
                        </em>
                      </span>
                    </li>
                  </ol>
                )}
              </div>
            </div>
          </div>
          </div>
          </div>
        </CollapsibleSection>

        <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center gap-2.5 mb-4">
            <Monitor size={18} className="text-[#142347] dark:text-white" />
            <h2 className="text-base font-bold">
              {t.settings?.startup?.sectionTitle || 'Startup and Window Behaviour'}
            </h2>
          </div>

          <div className="space-y-4 divide-y divide-black/5 dark:divide-white/10">
            <div className="flex items-center justify-between gap-4 pt-1">
              <div>
                <span className="text-sm font-semibold block">
                  {t.settings?.startup?.autoLaunch || 'Open Otofy automatically at computer login'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.startup?.autoLaunchDesc || 'Launch the application automatically when Windows starts.'}
                </p>
              </div>
              <select
                id="select-auto-launch"
                value={settings.autoLaunch}
                onChange={(e) => settings.setAutoLaunch(e.target.value as AutoLaunchMode)}
                className="bg-white/80 dark:bg-[#181820] border border-black/10 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:border-black/30 dark:focus:border-white/40 cursor-pointer shadow-xs"
              >
                <option value="no">{t.settings?.startup?.autoLaunchNo || 'No (disabled)'}</option>
                <option value="yes">{t.settings?.startup?.autoLaunchYes || 'Yes (open window)'}</option>
                <option value="minimized">{t.settings?.startup?.autoLaunchMinimized || 'Minimized (start in tray)'}</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.startup?.closeToTray || 'Close button minimizes to tray'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.startup?.closeToTrayDesc || "Clicking the close button ('X') hides the window to the system tray. The minimize button ('-') continues to minimize to the taskbar."}
                </p>
              </div>
              <button
                id="toggle-close-to-tray-btn"
                onClick={() => settings.setCloseToTray(!settings.closeToTray)}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  settings.closeToTray ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    settings.closeToTray ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        <CollapsibleSection
          id="settings-storage-section"
          icon={<FolderDown size={18} />}
          title={t.settings?.storage?.sectionTitle || 'Storage, Downloads & Backup'}
          subtitle={
            language === 'ru'
              ? `Кэш (${cacheSize}), папка загрузок и экспорт/импорт библиотеки (.oto)`
              : `Cache (${cacheSize}), offline downloads folder, and .oto library backup`
          }
        >
          <div className="space-y-4 divide-y divide-black/5 dark:divide-white/10 pt-2">
            <div className="flex items-center justify-between gap-4 pt-1">
              <div>
                <span className="text-sm font-semibold block">
                  {t.settings?.storage?.localCache || 'App & engine cache'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.storage?.localCacheDesc || 'Chromium HTTP, GPU & script cache and temporary stream buffers.'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold text-[#64748B] dark:text-white/70">{cacheSize}</span>
                <button
                  id="clear-cache-btn"
                  onClick={handleClearCache}
                  disabled={isClearingCache}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-50 dark:bg-rose-500/10 text-red-600 dark:text-rose-400 hover:bg-red-100 dark:hover:bg-rose-500/20 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  <Trash2 size={13} />
                  <span>
                    {isClearingCache
                      ? (t.settings?.storage?.clearing || 'Clearing...')
                      : (t.settings?.storage?.clearCache || 'Clear cache')}
                  </span>
                </button>
              </div>
            </div>

            {window.electronAPI?.getCoverCacheStats && (
              <div className="flex items-center justify-between gap-4 pt-4">
                <div>
                  <span className="text-sm font-semibold block">
                    {t.settings?.storage?.artworkCacheTitle || 'Artwork cache'}
                  </span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                    {(
                      t.settings?.storage?.artworkCacheDesc ||
                      'Locally cached album, artist, and playlist covers for instant offline loading ({count} cached files).'
                    ).replace('{count}', String(coverCacheStats?.diskFiles ?? 0))}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold text-[#64748B] dark:text-white/70">
                    {coverCacheStats ? `${(coverCacheStats.diskBytes / (1024 * 1024)).toFixed(1)} MB` : '...'}
                  </span>
                  <button
                    id="clear-cover-cache-btn"
                    onClick={handleClearCoverCache}
                    disabled={isClearingCoverCache}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-50 dark:bg-rose-500/10 text-red-600 dark:text-rose-400 hover:bg-red-100 dark:hover:bg-rose-500/20 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    <Trash2 size={13} />
                    <span>
                      {isClearingCoverCache
                        ? (t.settings?.storage?.clearing || 'Clearing...')
                        : (t.settings?.storage?.clearCovers || 'Clear covers')}
                    </span>
                  </button>
                </div>
              </div>
            )}

            <div className="pt-4 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-semibold block">
                    {t.settings?.storage?.downloadsLocation || 'Downloads location'}
                  </span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                    {t.settings?.storage?.downloadsLocationDesc || 'Default folder for future offline downloads.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    id="open-downloads-folder-btn"
                    onClick={handleOpenDownloadsFolder}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title={t.settings?.storage?.openInExplorer || 'Open in Explorer'}
                  >
                    <FolderOpen size={13} />
                    <span>{t.settings?.storage?.openInExplorer || 'Open in Explorer'}</span>
                  </button>
                  <button
                    id="change-downloads-folder-btn"
                    onClick={handleChangeDownloadsFolder}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-black/5 dark:bg-white/10 text-[#142347] dark:text-white hover:bg-black/10 dark:hover:bg-white/15 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <FolderSync size={13} />
                    <span>{t.settings?.storage?.changeFolder || 'Change'}</span>
                  </button>
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-100/70 dark:bg-black/40 border border-black/5 dark:border-white/10 font-mono text-[11px] text-[#475569] dark:text-white/60 break-all select-text">
                {settings.downloadsPath || 'C:\\Users\\...\\AppData\\Roaming\\Otofy\\Downloads'}
              </div>
            </div>

            <div className="pt-4 space-y-2">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <span className="text-sm font-semibold block">
                    Library Export / Import (.oto)
                  </span>
                  <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                    Export all playlists and liked tracks to a portable .oto file, or import your library in one click.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    id="settings-export-oto-btn"
                    onClick={handleExportBackup}
                    disabled={isExportingBackup}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {isExportingBackup ? (
                      <RefreshCw size={13} className="animate-spin" />
                    ) : (
                      <Upload size={13} />
                    )}
                    <span>Otofy Export (.oto)</span>
                  </button>
                  <button
                    id="settings-import-oto-btn"
                    onClick={handleOpenImportBackup}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[#142347] dark:text-white transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs border border-black/5 dark:border-white/10"
                  >
                    <Download size={13} />
                    <span>Otofy Import (.oto)</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          id="settings-performance-section"
          icon={<Cpu size={18} />}
          title={t.settings?.performance?.sectionTitle || 'System & Performance'}
          subtitle={
            language === 'ru'
              ? 'Аппаратное ускорение GPU и пауза анимаций в фоне'
              : 'GPU hardware acceleration and background animation throttling'
          }
        >
          <div className="space-y-4 divide-y divide-black/5 dark:divide-white/10 pt-2">
            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.performance?.hardwareAcceleration || 'Hardware acceleration'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.performance?.hardwareAccelerationDesc || 'Utilize GPU rendering for buttery smooth animations and liquid glass UI effects. Requires restarting the app to apply.'}
                </p>
              </div>
              <button
                id="toggle-hardware-acceleration-btn"
                onClick={handleToggleHwAccel}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  settings.hardwareAcceleration ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    settings.hardwareAcceleration ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.performance?.pauseAnimationsOnBlur || 'Pause animations when unfocused'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.performance?.pauseAnimationsOnBlurDesc || 'Automatically pause 60 FPS animations and visual effects when Otofy loses window focus (Alt+Tab) to save CPU and GPU. Turn this off to keep animations running on a second monitor.'}
                </p>
              </div>
              <button
                id="toggle-pause-animations-on-blur-btn"
                onClick={() => settings.setPauseAnimationsOnBlur(!settings.pauseAnimationsOnBlur)}
                className={`w-12 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                  settings.pauseAnimationsOnBlur ? 'bg-[#142347] dark:bg-white' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full transition-transform transform shadow-sm ${
                    settings.pauseAnimationsOnBlur ? 'translate-x-6 bg-white dark:bg-black' : 'translate-x-0.5 bg-white dark:bg-zinc-300'
                  }`}
                />
              </button>
            </div>
          </div>
        </CollapsibleSection>

        <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <DownloadCloud size={18} className="text-[#142347] dark:text-white" />
              <h2 className="text-base font-bold">
                {t.settings?.updates?.sectionTitle || 'App Updates'}
              </h2>
            </div>
            <span className="px-2.5 py-1 text-xs font-mono font-bold bg-slate-100 dark:bg-white/10 rounded-xl text-[#142347] dark:text-white border border-black/5 dark:border-white/10">
              v{appVersion}
            </span>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 py-1">
              <div className="max-w-xl">
                <span className="text-sm font-semibold block">
                  {t.settings?.updates?.checkForUpdates || 'Check for updates'}
                </span>
                <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                  {t.settings?.updates?.checkForUpdatesDesc || 'Check GitHub releases for new features, audio improvements, and official installer upgrades.'}
                </p>
              </div>
              <button
                id="check-updates-btn"
                onClick={handleCheckUpdate}
                disabled={isCheckingUpdate || isDownloadingUpdate}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                <RefreshCw size={13} className={isCheckingUpdate ? 'animate-spin' : ''} />
                <span>
                  {isCheckingUpdate
                    ? (t.settings?.updates?.checking || 'Checking...')
                    : (t.settings?.updates?.checkNow || 'Check now')}
                </span>
              </button>
            </div>

            {updateInfo && updateInfo.hasUpdate && (
              <div className="p-4 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 space-y-3 animate-in fade-in">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse" />
                    <span className="text-xs font-bold text-sky-950 dark:text-sky-200">
                      {(t.settings?.updates?.updateAvailable || 'Update {version} available').replace('{version}', updateInfo.latestVersion)}
                    </span>
                  </div>
                  {updateInfo.fileSize && (
                    <span className="text-[11px] font-mono text-sky-700 dark:text-sky-300">
                      {(updateInfo.fileSize / 1048576).toFixed(1)} MB
                    </span>
                  )}
                </div>

                {updateInfo.releaseNotes && (
                  <div className="p-3 bg-white/70 dark:bg-black/40 rounded-lg text-xs font-mono text-slate-700 dark:text-slate-300 max-h-32 overflow-y-auto whitespace-pre-wrap select-text border border-sky-100 dark:border-sky-900/40">
                    {updateInfo.releaseNotes}
                  </div>
                )}

                {isDownloadingUpdate && updateProgress && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex justify-between text-[11px] font-bold text-sky-900 dark:text-sky-200">
                      <span>{t.settings?.updates?.downloadingInstaller || 'Downloading official installer...'}</span>
                      <span>{updateProgress.percent}%</span>
                    </div>
                    <div className="w-full bg-sky-200 dark:bg-sky-900 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-sky-600 dark:bg-sky-400 h-full transition-all duration-200 rounded-full"
                        style={{ width: `${Math.max(updateProgress.percent, 3)}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {updateInfo.canAutoInstall ? (
                    <button
                      onClick={handleDownloadAndInstallUpdate}
                      disabled={isDownloadingUpdate}
                      className="px-4 py-2 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <DownloadCloud size={14} />
                      <span>
                        {isDownloadingUpdate
                          ? (t.settings?.updates?.downloading || 'Downloading installer...')
                          : (t.settings?.updates?.installAndRestart || 'Install & Restart')}
                      </span>
                    </button>
                  ) : null}

                  {updateInfo.releaseUrl && (
                    <a
                      href={updateInfo.releaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 bg-white dark:bg-white/10 hover:bg-slate-100 dark:hover:bg-white/15 text-slate-800 dark:text-white rounded-xl text-xs font-semibold transition-all border border-slate-200 dark:border-white/15 flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{t.settings?.updates?.viewOnGithub || 'View on GitHub'}</span>
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            )}

            {updateInfo && !updateInfo.hasUpdate && !updateInfo.error && (
              <div className="p-3 rounded-xl bg-slate-100 dark:bg-white/10 border border-slate-200 dark:border-white/15 flex items-center gap-2.5 text-[#142347] dark:text-white text-xs font-medium animate-in fade-in">
                <CheckCircle2 size={16} className="shrink-0 text-[#142347] dark:text-white" />
                <span>
                  {(t.settings?.updates?.upToDateBanner || 'Otofy is up to date ({version}).').replace('{version}', updateInfo.currentVersion)}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Diagnostics & Resolver/Playback Logs (very bottom of Settings) */}
        <CollapsibleSection
          id="settings-resolver-logs-section"
          icon={<Activity size={18} />}
          title={language === 'ru' ? 'Диагностика и логи воспроизведения' : 'Diagnostics & Resolver Logs'}
          subtitle={
            language === 'ru'
              ? 'Подробные логи YouTube, SoundCloud, аудио-движка, сети и VPN для отладки'
              : 'Detailed YouTube, SoundCloud, audio engine, network & VPN diagnostics'
          }
          onToggle={(open) => {
            if (open) void refreshResolverLogs();
          }}
          badge={
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                resolverLogStats.errorCount > 0
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/25'
                  : 'bg-black/5 text-[#64748B] border-black/10 dark:bg-white/10 dark:text-white/60 dark:border-white/10'
              }`}
            >
              {resolverLogStats.total} {language === 'ru' ? 'зап.' : 'entries'}
              {resolverLogStats.errorCount > 0 ? ` · ${resolverLogStats.errorCount} err` : ''}
            </span>
          }
        >
          <div className="space-y-3 pt-2">
            <p className="text-xs text-[#64748B] dark:text-white/60">
              {language === 'ru'
                ? 'При экспорте в файл автоматически добавляются данные о сетевых адаптерах (VPN/TUN), DNS, системном прокси, живые проверки доступности YouTube/SoundCloud, ошибки плеера и вся хронология резольвера (без личных токенов и кук).'
                : 'Exported reports include network/VPN adapters, DNS, Chromium proxy resolution, live YouTube/SoundCloud connectivity probes, audio engine errors, and full resolver timeline (no tokens or cookies).'}
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                  OK: {resolverLogStats.okCount}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400">
                  WARN: {resolverLogStats.warnCount}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-400">
                  ERR: {resolverLogStats.errorCount}
                </span>
                {resolverLogStats.gv403Count > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300">
                    403/410: {resolverLogStats.gv403Count}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshResolverLogs()}
                  disabled={isRefreshingLogs}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={13} className={isRefreshingLogs ? 'animate-spin' : ''} />
                  <span>{language === 'ru' ? 'Обновить' : 'Refresh'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearResolverLogs}
                  disabled={resolverLogStats.total === 0}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-black/5 dark:bg-white/10 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Trash2 size={13} />
                  <span>{language === 'ru' ? 'Очистить' : 'Clear'}</span>
                </button>
                <button
                  type="button"
                  id="export-resolver-logs-btn"
                  onClick={handleExportResolverLogs}
                  disabled={isExportingLogs}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  <FileText size={13} />
                  <span>
                    {isExportingLogs
                      ? (language === 'ru' ? 'Сбор и экспорт...' : 'Exporting...')
                      : (language === 'ru' ? 'Экспортировать логи (.log)' : 'Export Logs (.log)')}
                  </span>
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/[0.04] dark:bg-black/60 border border-black/[0.07] dark:border-white/10 p-3 max-h-60 overflow-y-auto font-mono text-[11px] leading-relaxed select-text space-y-1">
              {resolverLogs.length === 0 ? (
                <div className="text-[#64748B] dark:text-white/45 py-4 text-center">
                  {language === 'ru'
                    ? 'Логов пока нет — включите любой трек, и здесь появится подробная трассировка.'
                    : 'No logs yet — play any track to capture detailed stream & audio diagnostics.'}
                </div>
              ) : (
                [...resolverLogs].reverse().slice(0, 40).map((entry) => {
                  const levelColor =
                    entry.level === 'ERROR'
                      ? 'text-rose-600 dark:text-rose-400 font-bold'
                      : entry.level === 'WARN'
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : entry.level === 'OK'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-[#64748B] dark:text-white/50';
                  return (
                    <div key={entry.id} className="break-all">
                      <span className="text-[#64748B] dark:text-white/40">[{entry.timeStr}]</span>{' '}
                      <span className={levelColor}>[{entry.level}]</span>{' '}
                      <span className="text-[#142347] dark:text-sky-300 font-semibold">
                        [{entry.category}/{entry.stage}]
                      </span>
                      {entry.reqId !== undefined && (
                        <span className="text-[#64748B] dark:text-white/45"> #{entry.reqId}</span>
                      )}
                      {entry.track && (
                        <span className="text-[#334155] dark:text-white/80"> {entry.track}</span>
                      )}{' '}
                      <span className="text-[#475569] dark:text-white/65">{entry.detail}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </CollapsibleSection>
      </div>

      {showRestartModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="bg-white/95 dark:bg-[#111116] border border-white/80 dark:border-white/10 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-amber-500">
              <AlertTriangle size={24} />
              <h3 className="text-base font-bold text-[#142347] dark:text-white">
                {t.settings?.restartModal?.title || 'Restart Required'}
              </h3>
            </div>
            <p className="text-xs text-[#475569] dark:text-white/70 leading-relaxed">
              {t.settings?.restartModal?.message || 'Hardware acceleration settings will take effect after restarting Otofy. Would you like to restart now?'}
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                onClick={() => setShowRestartModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#64748B] dark:text-white/70 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                {t.settings?.restartModal?.later || 'Later'}
              </button>
              <button
                onClick={handleRelaunch}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw size={14} />
                <span>{t.settings?.restartModal?.restartNow || 'Restart Now'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
