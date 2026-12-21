import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import audioEngine from '../audio/AudioEngine';
import { setPauseAnimationsOnBlurState } from '../utils/windowVisibility';

export type StreamingQuality = 'low' | 'normal' | 'high';
export type AutoLaunchMode = 'no' | 'yes' | 'minimized';
export type SupportedLanguage = 'en' | 'ru' | 'es' | 'zh' | 'fr' | 'ja' | 'de' | 'pt';

function getInitialLanguage(): SupportedLanguage {
  if (typeof navigator !== 'undefined' && navigator.language) {
    const code = navigator.language.toLowerCase().slice(0, 2);
    if (['ru', 'es', 'zh', 'fr', 'ja', 'de', 'pt'].includes(code)) {
      return code as SupportedLanguage;
    }
  }
  return 'en';
}

export interface SettingsState {
  // 1. Autoplay
  autoplay: boolean;

  // 2. Audio Quality
  streamingQuality: StreamingQuality;
  autoAdjustQuality: boolean;

  // 3. Playback
  crossfadeEnabled: boolean;
  crossfadeDuration: number; // in seconds (1 - 12)
  normalizeVolume: boolean;
  monoAudio: boolean;
  audioOutputDeviceId: string;

  // 4. Startup and Window Behaviour
  autoLaunch: AutoLaunchMode;
  closeToTray: boolean;

  // 5. Storage & Downloads
  downloadsPath: string;

  // 6. System / Performance
  hardwareAcceleration: boolean;
  pauseAnimationsOnBlur: boolean;
  discordPresenceMode: 'listening' | 'playing';
  listenTogetherViaDiscord: boolean;
  obsOverlayEnabled: boolean;
  sidebarWidth: number;

  // 7. Localization
  language: SupportedLanguage;

  // 8. Onboarding and My Wave
  onboardingCompleted: boolean;
  favoriteArtists: string[];
  favoriteArtistAvatars: Record<string, string>;
  favoriteGenres: string[];
  isOnboardingModalOpen: boolean;
  isGenrePickerModalOpen: boolean;
  isWaveGeneratingModalOpen: boolean;

  // Actions
  setAutoplay: (autoplay: boolean) => void;
  setStreamingQuality: (streamingQuality: StreamingQuality) => void;
  setAutoAdjustQuality: (autoAdjustQuality: boolean) => void;
  setCrossfadeEnabled: (crossfadeEnabled: boolean) => void;
  setCrossfadeDuration: (crossfadeDuration: number) => void;
  setNormalizeVolume: (normalizeVolume: boolean) => void;
  setMonoAudio: (monoAudio: boolean) => void;
  setAudioOutputDeviceId: (deviceId: string) => Promise<void>;
  setAutoLaunch: (autoLaunch: AutoLaunchMode) => Promise<void>;
  setCloseToTray: (closeToTray: boolean) => Promise<void>;
  setDownloadsPath: (downloadsPath: string) => void;
  setHardwareAcceleration: (hardwareAcceleration: boolean) => Promise<void>;
  setPauseAnimationsOnBlur: (enabled: boolean) => void;
  setDiscordPresenceMode: (discordPresenceMode: 'listening' | 'playing') => void;
  setListenTogetherViaDiscord: (enabled: boolean) => void;
  setObsOverlayEnabled: (enabled: boolean) => Promise<void>;
  setSidebarWidth: (width: number) => void;
  setLanguage: (language: SupportedLanguage) => void;
  setOnboardingCompleted: (completed: boolean) => void;
  setFavoriteArtists: (artists: string[], avatars?: Record<string, string>) => void;
  setFavoriteArtistAvatar: (artist: string, avatarUrl: string) => void;
  setFavoriteGenres: (genres: string[]) => void;
  setIsOnboardingModalOpen: (open: boolean) => void;
  setIsGenrePickerModalOpen: (open: boolean) => void;
  setIsWaveGeneratingModalOpen: (open: boolean) => void;
  resetOnboarding: () => void;
  initFromSystem: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      autoplay: false,
      streamingQuality: 'high',
      autoAdjustQuality: true,
      crossfadeEnabled: false,
      crossfadeDuration: 3,
      normalizeVolume: false,
      monoAudio: false,
      audioOutputDeviceId: 'default',
      autoLaunch: 'yes',
      closeToTray: true,
      downloadsPath: '',
      hardwareAcceleration: true,
      pauseAnimationsOnBlur: false,
      discordPresenceMode: 'listening',
      listenTogetherViaDiscord: true,
      obsOverlayEnabled: true,
      sidebarWidth: 288,
      language: getInitialLanguage(),
      onboardingCompleted: false,
      favoriteArtists: [],
      favoriteArtistAvatars: {},
      favoriteGenres: [],
      isOnboardingModalOpen: false,
      isGenrePickerModalOpen: false,
      isWaveGeneratingModalOpen: false,

      setOnboardingCompleted: (onboardingCompleted) => set({ onboardingCompleted }),
      setFavoriteArtists: (favoriteArtists, avatars) =>
        set((state) => ({
          favoriteArtists,
          favoriteArtistAvatars: avatars
            ? { ...state.favoriteArtistAvatars, ...avatars }
            : state.favoriteArtistAvatars,
        })),
      setFavoriteArtistAvatar: (artist, avatarUrl) =>
        set((state) => ({
          favoriteArtistAvatars: {
            ...state.favoriteArtistAvatars,
            [artist]: avatarUrl,
          },
        })),
      setFavoriteGenres: (favoriteGenres) => set({ favoriteGenres }),
      setIsOnboardingModalOpen: (isOnboardingModalOpen) => set({ isOnboardingModalOpen }),
      setIsGenrePickerModalOpen: (isGenrePickerModalOpen) => set({ isGenrePickerModalOpen }),
      setIsWaveGeneratingModalOpen: (isWaveGeneratingModalOpen) => set({ isWaveGeneratingModalOpen }),
      resetOnboarding: () =>
        set({
          onboardingCompleted: false,
          favoriteArtists: [],
          favoriteArtistAvatars: {},
          isOnboardingModalOpen: true,
          isWaveGeneratingModalOpen: false,
        }),

      setLanguage: (language) => set({ language }),

      setAutoplay: (autoplay) => set({ autoplay }),

      setStreamingQuality: (streamingQuality) => set({ streamingQuality }),

      setAutoAdjustQuality: (autoAdjustQuality) => set({ autoAdjustQuality }),

      setCrossfadeEnabled: (crossfadeEnabled) => set({ crossfadeEnabled }),

      setCrossfadeDuration: (crossfadeDuration) => {
        const clamped = Math.max(1, Math.min(12, Math.round(crossfadeDuration)));
        set({ crossfadeDuration: clamped });
      },

      setNormalizeVolume: (normalizeVolume) => {
        set({ normalizeVolume });
        audioEngine.setNormalizeVolume(normalizeVolume);
      },

      setMonoAudio: (monoAudio) => {
        set({ monoAudio });
        audioEngine.setMonoAudio(monoAudio);
      },

      setAudioOutputDeviceId: async (deviceId) => {
        set({ audioOutputDeviceId: deviceId });
        await audioEngine.setOutputDevice(deviceId);
      },

      setAutoLaunch: async (autoLaunch) => {
        set({ autoLaunch });
        if (window.electronAPI?.setAutoLaunch) {
          await window.electronAPI.setAutoLaunch(autoLaunch);
        }
      },

      setCloseToTray: async (closeToTray) => {
        set({ closeToTray });
        if (window.electronAPI?.setCloseToTray) {
          await window.electronAPI.setCloseToTray(closeToTray);
        }
      },

      setDownloadsPath: (downloadsPath) => set({ downloadsPath }),
      setDiscordPresenceMode: (discordPresenceMode) => set({ discordPresenceMode }),
      setListenTogetherViaDiscord: (listenTogetherViaDiscord) => set({ listenTogetherViaDiscord }),

      setObsOverlayEnabled: async (obsOverlayEnabled) => {
        set({ obsOverlayEnabled });
        if (typeof window !== 'undefined' && window.electronAPI?.setObsOverlayEnabled) {
          await window.electronAPI.setObsOverlayEnabled(obsOverlayEnabled).catch(() => {});
        }
      },

      setSidebarWidth: (width) => {
        const clamped = Math.max(220, Math.min(420, Math.round(width)));
        set({ sidebarWidth: clamped });
      },

      setHardwareAcceleration: async (hardwareAcceleration) => {
        set({ hardwareAcceleration });
        if (window.electronAPI?.setHardwareAcceleration) {
          await window.electronAPI.setHardwareAcceleration(hardwareAcceleration);
        }
      },

      setPauseAnimationsOnBlur: (pauseAnimationsOnBlur) => {
        set({ pauseAnimationsOnBlur });
        setPauseAnimationsOnBlurState(pauseAnimationsOnBlur);
      },

      initFromSystem: async () => {
        if (!window.electronAPI) return;

        // Apply audio settings to AudioEngine on launch
        const state = get();
        audioEngine.setNormalizeVolume(state.normalizeVolume);
        audioEngine.setMonoAudio(state.monoAudio);
        if (state.audioOutputDeviceId && state.audioOutputDeviceId !== 'default') {
          await audioEngine.setOutputDevice(state.audioOutputDeviceId);
        }

        try {
          if (window.electronAPI.getConfig) {
            const cfg = await window.electronAPI.getConfig();
            if (cfg) {
              set({
                hardwareAcceleration: cfg.hardwareAcceleration ?? state.hardwareAcceleration,
                closeToTray: cfg.closeToTray ?? state.closeToTray,
                autoLaunch: (cfg.autoLaunch as AutoLaunchMode) ?? state.autoLaunch,
              });
            }
          }

          if (window.electronAPI.getDownloadsPath) {
            const dlPath = await window.electronAPI.getDownloadsPath();
            if (dlPath) {
              set({ downloadsPath: dlPath });
            }
          }
        } catch (err) {
          console.warn('[SettingsStore] Failed to initialize from system:', err);
        }

        if (window.electronAPI?.setObsOverlayEnabled) {
          window.electronAPI.setObsOverlayEnabled(state.obsOverlayEnabled !== false).catch(() => {});
        }
        setPauseAnimationsOnBlurState(state.pauseAnimationsOnBlur === true);
      },
    }),
    {
      name: 'otofy-settings',
      version: 4,
      onRehydrateStorage: () => (state) => {
        if (state) {
          setPauseAnimationsOnBlurState(state.pauseAnimationsOnBlur === true);
        }
      },
      migrate: (persistedState: any, version: number) => {
        let nextState = { ...persistedState };
        if (version < 2) {
          nextState = {
            ...nextState,
            autoLaunch: nextState?.autoLaunch === 'no' || !nextState?.autoLaunch ? 'yes' : nextState.autoLaunch,
            closeToTray: nextState?.closeToTray === false || nextState?.closeToTray === undefined ? true : nextState.closeToTray,
          };
        }
        if (version < 3) {
          nextState = {
            ...nextState,
            autoplay: false,
          };
        }
        if (version < 4) {
          nextState = {
            ...nextState,
            pauseAnimationsOnBlur: false,
          };
        }
        return nextState;
      },
    }
  )
);
