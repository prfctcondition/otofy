import React, { useState } from 'react';
import { Copy, Check, Radio, Users, Link2 } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useSettingsStore } from '../store/settingsStore';

export const CloudSyncSettingsCard: React.FC = () => {
  const {
    sessionToken,
    ltRole,
    ltHostName,
    ltMembers,
    joinListenTogether,
    leaveListenTogether,
    copyListenTogetherLink,
  } = useCloudAccountStore();

  const listenTogetherViaDiscord = useSettingsStore((s) => s.listenTogetherViaDiscord);
  const setListenTogetherViaDiscord = useSettingsStore((s) => s.setListenTogetherViaDiscord);

  const [joinInput, setJoinInput] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);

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
    <section className="bg-white/75 dark:bg-white/[0.03] border border-white/60 dark:border-white/10 rounded-2xl p-6 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Radio size={18} className="text-[#142347] dark:text-white shrink-0" />
          <div>
            <h2 className="text-base font-bold text-[#142347] dark:text-white">Listen Together</h2>
            <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
              Share a fresh per-launch session token in Discord Rich Presence so friends can listen along in real time.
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
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer"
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
    </section>
  );
};
