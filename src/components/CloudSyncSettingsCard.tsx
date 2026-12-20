import React, { useState } from 'react';
import { Cloud, Copy, Check, LogOut, RefreshCw, Radio, Users, Link2 } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useSettingsStore } from '../store/settingsStore';

export const CloudSyncSettingsCard: React.FC = () => {
  const {
    user,
    isSyncing,
    lastSyncedAt,
    syncError,
    sessionToken,
    ltRole,
    ltHostName,
    ltMembers,
    loginWithEmail,
    registerWithEmail,
    openDiscordOAuth,
    logout,
    syncNow,
    joinListenTogether,
    leaveListenTogether,
    copyListenTogetherLink,
  } = useCloudAccountStore();

  const listenTogetherViaDiscord = useSettingsStore((s) => s.listenTogetherViaDiscord);
  const setListenTogetherViaDiscord = useSettingsStore((s) => s.setListenTogetherViaDiscord);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [joinInput, setJoinInput] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;
    setAuthError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await loginWithEmail(email.trim(), password);
      } else {
        await registerWithEmail(email.trim(), password, username.trim() || undefined);
      }
      setPassword('');
    } catch (err: any) {
      setAuthError(err?.message || 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyInvite = async () => {
    await copyListenTogetherLink();
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = joinInput.trim();
    if (!raw) return;
    let token = raw;
    try {
      if (raw.includes('token=')) {
        const u = new URL(raw);
        token = u.searchParams.get('token') || raw;
      } else if (raw.startsWith('otofy://join/')) {
        token = raw.replace('otofy://join/', '').trim();
      }
    } catch {}
    joinListenTogether(token);
    setJoinInput('');
  };

  return (
    <div className="space-y-4">
      {/* Otofy Cloud Account Sync */}
      <div className="liquid-glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center">
              <Cloud size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#142347] dark:text-white">Otofy Cloud Sync</h3>
              <p className="text-[11px] text-[#64748B] dark:text-white/60">
                Sync liked songs &amp; playlists across Desktop and Mobile via Supabase + Cloudflare.
              </p>
            </div>
          </div>
          {user && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void syncNow()}
                disabled={isSyncing}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#142347] text-white dark:bg-white dark:text-black hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
              >
                <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
                <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
              </button>
              <button
                type="button"
                onClick={logout}
                className="p-1.5 rounded-lg text-[#64748B] dark:text-white/60 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                title="Sign out"
              >
                <LogOut size={15} />
              </button>
            </div>
          )}
        </div>

        {user ? (
          <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/10 rounded-xl p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#142347] dark:text-white truncate">{user.username}</div>
              <div className="text-[11px] text-[#64748B] dark:text-white/55 truncate">
                {user.email || user.id}
                {lastSyncedAt ? ` · Last synced ${new Date(lastSyncedAt).toLocaleTimeString()}` : ''}
              </div>
              {syncError && <div className="text-[11px] text-red-500 mt-1">{syncError}</div>}
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
              Connected
            </span>
          </div>
        ) : (
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { setMode('login'); setAuthError(null); }}
                className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                  mode === 'login'
                    ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                    : 'bg-black/5 dark:bg-white/10 text-[#64748B] dark:text-white/70'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setAuthError(null); }}
                className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                  mode === 'register'
                    ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                    : 'bg-black/5 dark:bg-white/10 text-[#64748B] dark:text-white/70'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {mode === 'register' && (
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Username"
                  className="px-3 py-2 rounded-xl text-xs bg-white/80 dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white outline-none"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="px-3 py-2 rounded-xl text-xs bg-white/80 dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white outline-none"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="px-3 py-2 rounded-xl text-xs bg-white/80 dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white outline-none"
              />
            </div>

            {authError && <p className="text-xs text-red-500">{authError}</p>}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] text-white dark:bg-white dark:text-black hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
              >
                {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
              </button>
              <button
                type="button"
                onClick={openDiscordOAuth}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#5865F2] text-white hover:opacity-90 transition-opacity cursor-pointer"
              >
                Continue with Discord
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Listen Together (Discord RPC + Live Session) */}
      <div className="liquid-glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center">
              <Radio size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#142347] dark:text-white">Listen Together</h3>
              <p className="text-[11px] text-[#64748B] dark:text-white/60">
                Ephemeral session token generated on every launch. Friends join via your Discord RPC button or invite link.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setListenTogetherViaDiscord(!listenTogetherViaDiscord)}
            className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
              listenTogetherViaDiscord ? 'bg-[#142347] dark:bg-white' : 'bg-black/15 dark:bg-white/20'
            }`}
            aria-label="Allow Listen Together via Discord"
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform ${
                listenTogetherViaDiscord
                  ? 'translate-x-5 bg-white dark:bg-black'
                  : 'translate-x-0 bg-white dark:bg-white/80'
              }`}
            />
          </button>
        </div>

        <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/10 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Users size={14} className="text-[#64748B] dark:text-white/60 shrink-0" />
            <span className="text-xs font-medium text-[#142347] dark:text-white truncate">
              {ltRole === 'guest'
                ? `Listening with ${ltHostName} (${ltMembers.length} online)`
                : `Session token: ${sessionToken}${ltMembers.length > 1 ? ` · ${ltMembers.length} listening` : ''}`}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyInvite()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-white/10 border border-black/10 dark:border-white/15 text-[#142347] dark:text-white hover:bg-black/5 dark:hover:bg-white/15 cursor-pointer"
            >
              {copiedInvite ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
              <span>{copiedInvite ? 'Copied!' : 'Copy Invite Link'}</span>
            </button>
            {ltRole === 'guest' && (
              <button
                type="button"
                onClick={leaveListenTogether}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-500/15 text-red-500 hover:bg-red-500/25 cursor-pointer"
              >
                Leave
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleJoinSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Link2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-white/50" />
            <input
              type="text"
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value)}
              placeholder="Paste friend's Listen Together link or token..."
              className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-white/80 dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white outline-none"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl text-xs font-bold bg-[#142347] text-white dark:bg-white dark:text-black hover:opacity-90 cursor-pointer shrink-0"
          >
            Join
          </button>
        </form>
      </div>
    </div>
  );
};
