import { create } from 'zustand';
import {
  cloudLogin,
  cloudRegister,
  cloudRefreshToken,
  cloudFetchMe,
  cloudUpdateUsername,
  cloudUploadAvatar,
  cloudDeleteAvatar,
  flushSyncOutbox,
  pullAndApplySyncDelta,
  pushInitialLibrarySnapshot,
  getLastSyncedUserId,
  setLastSyncedUserId,
  setStoredSyncRev,
  clearSyncOutbox,
  resetLocalLibraryForAccountSwitch,
  userSyncSocket,
  OTOFY_CLOUD_URL,
  type CloudAuthSession,
  type CloudUserProfile,
} from '../services/otofyCloudService';
import {
  listenTogetherService,
  type ListenTogetherMember,
  type ListenTogetherJoinRequest,
} from '../services/listenTogetherService';
import { useToastStore } from './toastStore';

import { compressAvatarToWebP, type AvatarCropRect } from '../utils/avatarCompression';

const getBadgeForUser = (user?: CloudUserProfile | null): 'creator' | 'crimson' | undefined =>
  user?.badge === 'creator' || user?.badge === 'crimson' ? user.badge : undefined;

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
  isUploadingAvatar: boolean;
  isUpdatingUsername: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;

  // Listen Together State (mirrored from listenTogetherService)
  sessionToken: string;
  ltRole: 'idle' | 'host' | 'guest';
  ltRoomToken: string | null;
  ltConnected: boolean;
  ltPendingApproval: boolean;
  ltHostName: string;
  ltAllowGuestQueue: boolean;
  ltMembers: ListenTogetherMember[];
  ltJoinRequests: ListenTogetherJoinRequest[];
  ltGuestStreamStatus: 'idle' | 'loading' | 'retrying' | 'error';
  ltGuestRetryAttempt: number;
  ltLeavePrompt: { trackTitle?: string; resolve: (leave: boolean) => void } | null;

  // Actions
  initCloudSession: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, username?: string) => Promise<'signed_in' | 'confirm_email'>;
  completeOAuthDeepLink: (accessToken: string, refreshToken?: string) => Promise<void>;
  openDiscordOAuth: () => void;
  logout: () => void;
  syncNow: (options?: { uploadSnapshotIfFirst?: boolean }) => Promise<void>;
  uploadAvatar: (file: File, crop?: AvatarCropRect) => Promise<{ bytes: number; width: number }>;
  removeAvatar: () => Promise<void>;
  updateUsername: (newUsername: string) => Promise<string>;

  // Listen Together Actions
  joinListenTogether: (token: string) => void;
  leaveListenTogether: () => void;
  endListenTogetherSession: () => void;
  approveJoinRequest: (clientId: string) => void;
  rejectJoinRequest: (clientId: string) => void;
  kickListenTogetherMember: (clientId: string) => void;
  transferListenTogetherHost: (clientId: string) => void;
  confirmLeaveForOwnTrack: (trackTitle?: string) => Promise<boolean>;
  respondLeavePrompt: (leave: boolean) => void;
  copyListenTogetherLink: () => Promise<void>;
  setAllowGuestQueue: (allow: boolean) => void;
  retryListenTogetherStream: () => void;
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
      ltPendingApproval: snap.pendingApproval,
      ltHostName: snap.hostName,
      ltAllowGuestQueue: snap.allowGuestQueue,
      ltMembers: snap.members,
      ltJoinRequests: snap.joinRequests,
      ltGuestStreamStatus: snap.guestStreamStatus,
      ltGuestRetryAttempt: snap.guestRetryAttempt,
    });
  });

  listenTogetherService.setEventCallback((event) => {
    if (event === 'rejected') {
      useToastStore.getState().info('Listen Together', 'Host declined your join request');
    } else if (event === 'kicked') {
      useToastStore.getState().info('Listen Together', 'You were disconnected from the session by the host');
    } else if (event === 'session_ended') {
      useToastStore.getState().info('Listen Together', 'Listening session ended');
    } else if (event === 'host_offline') {
      useToastStore.getState().info('Listen Together', 'Host is currently offline');
    } else if (event === 'promoted_host') {
      useToastStore.getState().success('Listen Together', 'You are now the host of this room');
    } else if (event === 'demoted_guest') {
      useToastStore.getState().info('Listen Together', 'Host role transferred');
    }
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

  const activateAuthenticatedSession = async (session: StoredAuth) => {
    const prevUserId = getLastSyncedUserId();
    const isAccountSwitch = Boolean(prevUserId && prevUserId !== session.user.id);

    if (isAccountSwitch) {
      await resetLocalLibraryForAccountSwitch();
      setStoredSyncRev(0, session.user.id);
      const { useLibraryStore } = await import('./libraryStore');
      await useLibraryStore.getState().loadLibrary();
    }

    setLastSyncedUserId(session.user.id);
    saveStoredAuth(session);
    set({
      user: session.user,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresAtMs: session.expiresAtMs,
    });
    listenTogetherService.updateLocalProfile(
      session.user.username,
      session.user.avatarUrl || null,
      getBadgeForUser(session.user) ?? null
    );
    connectSyncWs(session.accessToken);
    await get().syncNow({ uploadSnapshotIfFirst: !isAccountSwitch });
  };

  return {
    user: initialAuth?.user || null,
    accessToken: initialAuth?.accessToken || null,
    refreshToken: initialAuth?.refreshToken || null,
    expiresAtMs: initialAuth?.expiresAtMs || 0,
    isSyncing: false,
    isUploadingAvatar: false,
    isUpdatingUsername: false,
    lastSyncedAt: null,
    syncError: null,

    sessionToken: initialLt.sessionToken,
    ltRole: initialLt.role,
    ltRoomToken: initialLt.activeRoomToken,
    ltConnected: initialLt.connected,
    ltPendingApproval: initialLt.pendingApproval,
    ltHostName: initialLt.hostName,
    ltAllowGuestQueue: initialLt.allowGuestQueue,
    ltMembers: initialLt.members,
    ltJoinRequests: initialLt.joinRequests,
    ltGuestStreamStatus: initialLt.guestStreamStatus,
    ltGuestRetryAttempt: initialLt.guestRetryAttempt,
    ltLeavePrompt: null,

    initCloudSession: async () => {
      const token = await ensureValidToken();
      if (!token) return;
      const currentUser = get().user;
      if (currentUser?.id && !getLastSyncedUserId()) {
        setLastSyncedUserId(currentUser.id);
      }
      connectSyncWs(token);
      void get().syncNow();
      // Refresh profile (username, avatarUrl, server-assigned badge) silently on startup
      void cloudFetchMe(token)
        .then((freshUser) => {
          const st = get();
          if (!st.accessToken || st.user?.id !== freshUser.id) return;
          saveStoredAuth({
            accessToken: st.accessToken,
            refreshToken: st.refreshToken || '',
            expiresAtMs: st.expiresAtMs,
            user: freshUser,
          });
          set({ user: freshUser });
          listenTogetherService.updateLocalProfile(
            freshUser.username,
            freshUser.avatarUrl || null,
            getBadgeForUser(freshUser) ?? null
          );
        })
        .catch(() => {});
    },

    loginWithEmail: async (email, password) => {
      set({ isSyncing: true, syncError: null });
      try {
        const session = await cloudLogin(email, password);
        await activateAuthenticatedSession(session);
        useToastStore.getState().success('Otofy Cloud', `Signed in as ${session.user.username}`);
      } catch (err: any) {
        set({ syncError: err?.message || 'Login failed', isSyncing: false });
        throw err;
      }
    },

    registerWithEmail: async (email, password, username) => {
      set({ isSyncing: true, syncError: null });
      try {
        const result = await cloudRegister(email, password, username);
        if (result.status === 'confirm_email') {
          set({ isSyncing: false });
          return 'confirm_email';
        }
        const { session } = result;
        await activateAuthenticatedSession(session);
        useToastStore.getState().success('Otofy Cloud', `Account created for ${session.user.username}`);
        return 'signed_in';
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
        await activateAuthenticatedSession(session);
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
      void clearSyncOutbox();
      listenTogetherService.updateLocalProfile('', null, null);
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

    uploadAvatar: async (file: File, crop?: AvatarCropRect) => {
      const token = await ensureValidToken();
      const cur = get();
      if (!token || !cur.user) {
        throw new Error('Please sign in to Otofy Cloud first.');
      }
      set({ isUploadingAvatar: true });
      let previewUrlToRevoke: string | null = null;
      try {
        const compressed = await compressAvatarToWebP(file, crop);
        previewUrlToRevoke = compressed.previewUrl;
        const { avatarUrl, bytes } = await cloudUploadAvatar(token, compressed.blob);
        const updatedUser: CloudUserProfile = { ...cur.user, avatarUrl };
        const session: CloudAuthSession = {
          accessToken: token,
          refreshToken: get().refreshToken || cur.refreshToken || '',
          expiresAtMs: get().expiresAtMs || cur.expiresAtMs,
          user: updatedUser,
        };
        saveStoredAuth(session);
        set({ user: updatedUser });
        listenTogetherService.updateLocalProfile(
          updatedUser.username,
          avatarUrl,
          getBadgeForUser(updatedUser) ?? null
        );
        const kb = (bytes / 1024).toFixed(1);
        useToastStore.getState().success('Avatar Updated', `Compressed to ${compressed.width}×${compressed.height} WebP (${kb} KB).`);
        return { bytes, width: compressed.width };
      } finally {
        if (previewUrlToRevoke) {
          try {
            URL.revokeObjectURL(previewUrlToRevoke);
          } catch {}
        }
        set({ isUploadingAvatar: false });
      }
    },

    removeAvatar: async () => {
      const token = await ensureValidToken();
      const cur = get();
      if (!token || !cur.user) return;
      set({ isUploadingAvatar: true });
      try {
        await cloudDeleteAvatar(token);
        const updatedUser: CloudUserProfile = { ...cur.user, avatarUrl: null };
        const session: CloudAuthSession = {
          accessToken: token,
          refreshToken: get().refreshToken || cur.refreshToken || '',
          expiresAtMs: get().expiresAtMs || cur.expiresAtMs,
          user: updatedUser,
        };
        saveStoredAuth(session);
        set({ user: updatedUser });
        listenTogetherService.updateLocalProfile(
          updatedUser.username,
          null,
          getBadgeForUser(updatedUser) ?? null
        );
        useToastStore.getState().info('Avatar Removed', 'Reverted to default initial badge.');
      } finally {
        set({ isUploadingAvatar: false });
      }
    },

    updateUsername: async (newUsername) => {
      const cleaned = newUsername.trim().replace(/\s+/g, ' ');
      if (cleaned.length < 2 || cleaned.length > 32) {
        throw new Error('Display name must be between 2 and 32 characters.');
      }
      const token = await ensureValidToken();
      const cur = get();
      if (!token || !cur.user) {
        throw new Error('Please sign in to Otofy Cloud first.');
      }
      set({ isUpdatingUsername: true });
      try {
        const { username } = await cloudUpdateUsername(token, cleaned);
        const updatedUser: CloudUserProfile = { ...cur.user, username };
        const session: CloudAuthSession = {
          accessToken: token,
          refreshToken: get().refreshToken || cur.refreshToken || '',
          expiresAtMs: get().expiresAtMs || cur.expiresAtMs,
          user: updatedUser,
        };
        saveStoredAuth(session);
        set({ user: updatedUser });
        listenTogetherService.updateLocalProfile(
          username,
          updatedUser.avatarUrl ?? null,
          getBadgeForUser(updatedUser) ?? null
        );
        useToastStore.getState().success('Display Name Updated', `Now shown as "${username}".`);
        return username;
      } finally {
        set({ isUpdatingUsername: false });
      }
    },

    syncNow: async (options) => {
      if (syncInFlight) return;
      const token = await ensureValidToken();
      if (!token) return;
      const userId = get().user?.id || null;
      syncInFlight = true;
      set({ isSyncing: true, syncError: null });
      try {
        await flushSyncOutbox(token, userId);
        const pulled = await pullAndApplySyncDelta(token, userId);
        if (options?.uploadSnapshotIfFirst && pulled.currentRev === 0) {
          await pushInitialLibrarySnapshot(token, userId);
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
      const name = user?.username || '';
      listenTogetherService.joinRoom(
        token,
        name,
        user?.avatarUrl || undefined,
        getBadgeForUser(user)
      );
      useToastStore.getState().info('Listen Together', 'Waiting for host approval...');
    },

    leaveListenTogether: () => {
      listenTogetherService.leaveRoom();
      useToastStore.getState().info('Listen Together', 'Left listening session');
    },

    endListenTogetherSession: () => {
      listenTogetherService.endHostSession();
      useToastStore.getState().info('Listen Together', 'Ended listening session');
    },

    approveJoinRequest: (clientId) => {
      listenTogetherService.approveJoinRequest(clientId);
    },

    rejectJoinRequest: (clientId) => {
      listenTogetherService.rejectJoinRequest(clientId);
    },

    kickListenTogetherMember: (clientId) => {
      listenTogetherService.kickMember(clientId);
    },

    transferListenTogetherHost: (clientId) => {
      listenTogetherService.transferHost(clientId);
    },

    confirmLeaveForOwnTrack: (trackTitle) => {
      const existing = get().ltLeavePrompt;
      if (existing) {
        existing.resolve(false);
      }
      return new Promise<boolean>((resolve) => {
        set({ ltLeavePrompt: { trackTitle, resolve } });
      });
    },

    respondLeavePrompt: (leave) => {
      const prompt = get().ltLeavePrompt;
      set({ ltLeavePrompt: null });
      if (leave) {
        listenTogetherService.leaveRoom();
        useToastStore.getState().info('Listen Together', 'Left listening session');
      }
      prompt?.resolve(leave);
    },

    copyListenTogetherLink: async () => {
      const user = get().user;
      if (get().ltRole === 'idle') {
        listenTogetherService.ensureHosting(
          user?.username || '',
          user?.avatarUrl || undefined,
          getBadgeForUser(user)
        );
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

    retryListenTogetherStream: () => {
      listenTogetherService.triggerManualGuestRetry();
    },
  };
});
