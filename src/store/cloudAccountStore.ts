import { create } from 'zustand';
import {
  cloudLogin,
  cloudRegister,
  cloudRefreshToken,
  cloudFetchMe,
  flushSyncOutbox,
  pullAndApplySyncDelta,
  pushInitialLibrarySnapshot,
  userSyncSocket,
  OTOFY_CLOUD_URL,
  type CloudUserProfile,
} from '../services/otofyCloudService';
import {
  listenTogetherService,
  type ListenTogetherMember,
} from '../services/listenTogetherService';
import { useToastStore } from './toastStore';

const AUTH_STORAGE_KEY = 'otofy_cloud_auth_v1';

interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  user: CloudUserProfile;
}

function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuth;
    if (parsed?.accessToken && parsed?.user?.id) return parsed;
    return null;
  } catch {
    return null;
  }
}

function saveStoredAuth(auth: StoredAuth | null): void {
  try {
    if (!auth) localStorage.removeItem(AUTH_STORAGE_KEY);
    else localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
  } catch {}
}

interface CloudAccountState {
  // Cloud Sync Auth
  user: CloudUserProfile | null;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAtMs: number;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;

  // Listen Together State (mirrored from listenTogetherService)
  sessionToken: string;
  ltRole: 'idle' | 'host' | 'guest';
  ltRoomToken: string | null;
  ltConnected: boolean;
  ltHostName: string;
  ltAllowGuestQueue: boolean;
  ltMembers: ListenTogetherMember[];

  // Actions
  initCloudSession: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, username?: string) => Promise<void>;
  completeOAuthDeepLink: (accessToken: string, refreshToken?: string) => Promise<void>;
  openDiscordOAuth: () => void;
  logout: () => void;
  syncNow: (options?: { uploadSnapshotIfFirst?: boolean }) => Promise<void>;

  // Listen Together Actions
  joinListenTogether: (token: string) => void;
  leaveListenTogether: () => void;
  copyListenTogetherLink: () => Promise<void>;
  setAllowGuestQueue: (allow: boolean) => void;
}

const initialAuth = loadStoredAuth();
const initialLt = listenTogetherService.getSnapshot();

let syncInFlight = false;

export const useCloudAccountStore = create<CloudAccountState>((set, get) => {
  // Subscribe to Listen Together service updates
  listenTogetherService.subscribe((snap) => {
    set({
      sessionToken: snap.sessionToken,
      ltRole: snap.role,
      ltRoomToken: snap.activeRoomToken,
      ltConnected: snap.connected,
      ltHostName: snap.hostName,
      ltAllowGuestQueue: snap.allowGuestQueue,
      ltMembers: snap.members,
    });
  });

  const ensureValidToken = async (): Promise<string | null> => {
    const { accessToken, refreshToken, expiresAtMs } = get();
    if (!accessToken) return null;
    if (Date.now() < expiresAtMs - 60_000) return accessToken;
    if (!refreshToken) return accessToken;

    try {
      const refreshed = await cloudRefreshToken(refreshToken);
      saveStoredAuth(refreshed);
      set({
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        expiresAtMs: refreshed.expiresAtMs,
        user: refreshed.user,
      });
      return refreshed.accessToken;
    } catch {
      return accessToken;
    }
  };

  const connectSyncWs = (token: string) => {
    userSyncSocket.connect(token, () => {
      void get().syncNow();
    });
  };

  return {
    user: initialAuth?.user || null,
    accessToken: initialAuth?.accessToken || null,
    refreshToken: initialAuth?.refreshToken || null,
    expiresAtMs: initialAuth?.expiresAtMs || 0,
    isSyncing: false,
    lastSyncedAt: null,
    syncError: null,

    sessionToken: initialLt.sessionToken,
    ltRole: initialLt.role,
    ltRoomToken: initialLt.activeRoomToken,
    ltConnected: initialLt.connected,
    ltHostName: initialLt.hostName,
    ltAllowGuestQueue: initialLt.allowGuestQueue,
    ltMembers: initialLt.members,

    initCloudSession: async () => {
      const token = await ensureValidToken();
      if (!token) return;
      connectSyncWs(token);
      void get().syncNow();
    },

    loginWithEmail: async (email, password) => {
      set({ isSyncing: true, syncError: null });
      try {
        const session = await cloudLogin(email, password);
        saveStoredAuth(session);
        set({
          user: session.user,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          expiresAtMs: session.expiresAtMs,
        });
        connectSyncWs(session.accessToken);
        await get().syncNow({ uploadSnapshotIfFirst: true });
        useToastStore.getState().success('Otofy Cloud', `Signed in as ${session.user.username}`);
      } catch (err: any) {
        set({ syncError: err?.message || 'Login failed', isSyncing: false });
        throw err;
      }
    },

    registerWithEmail: async (email, password, username) => {
      set({ isSyncing: true, syncError: null });
      try {
        const session = await cloudRegister(email, password, username);
        saveStoredAuth(session);
        set({
          user: session.user,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          expiresAtMs: session.expiresAtMs,
        });
        connectSyncWs(session.accessToken);
        await get().syncNow({ uploadSnapshotIfFirst: true });
        useToastStore.getState().success('Otofy Cloud', `Account created for ${session.user.username}`);
      } catch (err: any) {
        set({ syncError: err?.message || 'Registration failed', isSyncing: false });
        throw err;
      }
    },

    completeOAuthDeepLink: async (accessToken, refreshToken) => {
      if (!accessToken) return;
      set({ isSyncing: true, syncError: null });
      try {
        const user = await cloudFetchMe(accessToken);
        const session: StoredAuth = {
          accessToken,
          refreshToken: refreshToken || '',
          expiresAtMs: Date.now() + 3600 * 1000,
          user,
        };
        saveStoredAuth(session);
        set({
          user,
          accessToken,
          refreshToken: session.refreshToken,
          expiresAtMs: session.expiresAtMs,
        });
        connectSyncWs(accessToken);
        await get().syncNow({ uploadSnapshotIfFirst: true });
        useToastStore.getState().success('Otofy Cloud', `Signed in as ${user.username}`);
      } catch (err: any) {
        set({ syncError: err?.message || 'OAuth sign-in failed', isSyncing: false });
      }
    },

    openDiscordOAuth: () => {
      const url = `${OTOFY_CLOUD_URL}/v1/auth/discord`;
      if (window.electronAPI?.openExternal) {
        void window.electronAPI.openExternal(url);
      } else {
        window.open(url, '_blank');
      }
    },

    logout: () => {
      userSyncSocket.disconnect();
      saveStoredAuth(null);
      set({
        user: null,
        accessToken: null,
        refreshToken: null,
        expiresAtMs: 0,
        lastSyncedAt: null,
        syncError: null,
      });
      useToastStore.getState().info('Otofy Cloud', 'Signed out');
    },

    syncNow: async (options) => {
      if (syncInFlight) return;
      const token = await ensureValidToken();
      if (!token) return;
      syncInFlight = true;
      set({ isSyncing: true, syncError: null });
      try {
        await flushSyncOutbox(token);
        const pulled = await pullAndApplySyncDelta(token);
        if (options?.uploadSnapshotIfFirst && pulled.currentRev === 0) {
          await pushInitialLibrarySnapshot(token);
        }
        if (pulled.changed) {
          // Dynamically reload libraryStore without circular import issues
          const { useLibraryStore } = await import('./libraryStore');
          await useLibraryStore.getState().loadLibrary();
        }
        set({ isSyncing: false, lastSyncedAt: Date.now() });
      } catch (err: any) {
        set({ isSyncing: false, syncError: err?.message || 'Sync failed' });
      } finally {
        syncInFlight = false;
      }
    },

    joinListenTogether: (token) => {
      const user = get().user;
      const name = user?.username || 'Listener';
      listenTogetherService.joinRoom(token, name, user?.avatarUrl || undefined);
      useToastStore.getState().success('Listen Together', 'Connected to listening session');
    },

    leaveListenTogether: () => {
      listenTogetherService.leaveRoom();
      useToastStore.getState().info('Listen Together', 'Left listening session');
    },

    copyListenTogetherLink: async () => {
      const user = get().user;
      if (get().ltRole === 'idle') {
        listenTogetherService.ensureHosting(user?.username || 'Host', user?.avatarUrl || undefined);
      }
      const url = listenTogetherService.getInviteUrl();
      try {
        await navigator.clipboard.writeText(url);
        useToastStore.getState().success('Listen Together', 'Invite link copied to clipboard');
      } catch {
        useToastStore.getState().info('Listen Together', url);
      }
    },

    setAllowGuestQueue: (allow) => {
      listenTogetherService.setAllowGuestQueue(allow);
    },
  };
});
