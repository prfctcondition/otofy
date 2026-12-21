import React, { useState, useRef, useEffect } from 'react';
import { Monitor, Smartphone, LogOut, Crown, Loader2, X, UserX, RotateCw, Sparkles } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useTranslation } from '../i18n';

const TILE_ACCENTS = [
  'bg-[#142347] text-white dark:bg-white dark:text-black',
  'bg-[#334155] text-white dark:bg-white/85 dark:text-black',
  'bg-[#1E3A8A] text-white dark:bg-slate-200 dark:text-black',
  'bg-[#475569] text-white dark:bg-zinc-300 dark:text-black',
];

/** Thin dual-monitor sync icon matching Heart / Download / Lyrics stroke style */
const DualMonitorSyncIcon: React.FC<{ className?: string }> = ({ className = 'w-[17px] h-[17px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <rect x="2.2" y="5.2" width="8.6" height="6.6" rx="1.4" />
    <path d="M4.8 14.6h3.4" />
    <path d="M6.5 11.8v2.8" />
    <rect x="13.2" y="9.2" width="8.6" height="6.6" rx="1.4" />
    <path d="M15.8 18.6h3.4" />
    <path d="M17.5 15.8v2.8" />
    <path d="M11.6 6.2c2-1.2 4.3-1 5.9.5" />
    <path d="M15.9 7l1.7-.2-.2-1.6" />
  </svg>
);

export const ListenTogetherBarWidget: React.FC = () => {
  const { t } = useTranslation();
  const ltRole = useCloudAccountStore((s) => s.ltRole);
  const ltPendingApproval = useCloudAccountStore((s) => s.ltPendingApproval);
  const ltMembers = useCloudAccountStore((s) => s.ltMembers);
  const ltGuestStreamStatus = useCloudAccountStore((s) => s.ltGuestStreamStatus);
  const leaveListenTogether = useCloudAccountStore((s) => s.leaveListenTogether);
  const endListenTogetherSession = useCloudAccountStore((s) => s.endListenTogetherSession);
  const kickListenTogetherMember = useCloudAccountStore((s) => s.kickListenTogetherMember);
  const transferListenTogetherHost = useCloudAccountStore((s) => s.transferListenTogetherHost);
  const retryListenTogetherStream = useCloudAccountStore((s) => s.retryListenTogetherStream);

  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isPopoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isPopoverOpen]);

  // Guest waiting for host approval
  if (ltRole === 'guest' && ltPendingApproval) {
    return (
      <div className="flex items-center gap-0.5 shrink-0 mr-0.5">
        <div
          className="flex items-center gap-1.5 px-1.5 xl:px-2 py-1 rounded-full text-[11px] font-medium text-[#64748B] dark:text-white/70 bg-black/[0.04] dark:bg-white/[0.06] shrink-0"
          title={t.player.ltWaitingApproval}
        >
          <Loader2 size={13} strokeWidth={1.7} className="animate-spin shrink-0" />
          <span className="hidden xl:inline max-w-[115px] truncate">{t.player.ltWaitingApproval}</span>
        </div>
        <button
          type="button"
          onClick={leaveListenTogether}
          className="p-1.5 rounded-full text-[#64748B] dark:text-white/70 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
          title={t.player.ltDisconnect}
          aria-label={t.player.ltDisconnect}
        >
          <X size={15} strokeWidth={1.7} />
        </button>
      </div>
    );
  }

  // Show only when guest is connected OR host has at least 1 listener connected
  const isGuestActive = ltRole === 'guest';
  const hasGuests = ltRole === 'host' && ltMembers.some((m) => m.role === 'guest');
  if (!isGuestActive && !hasGuests) return null;

  const sortedMembers = [...ltMembers].sort((a, b) => {
    if (a.role === 'host' && b.role !== 'host') return -1;
    if (b.role === 'host' && a.role !== 'host') return 1;
    return 0;
  });

  const handleDisconnect = ltRole === 'host' ? endListenTogetherSession : leaveListenTogether;
  const disconnectLabel = ltRole === 'host' ? t.player.ltEndSession : t.player.ltDisconnect;

  return (
    <div ref={containerRef} className="relative flex items-center gap-0.5 shrink-0">
      {/* Subtle non-blocking guest stream recovery / manual retry button */}
      {isGuestActive && (ltGuestStreamStatus === 'retrying' || ltGuestStreamStatus === 'error') && (
        <button
          type="button"
          onClick={retryListenTogetherStream}
          title={ltGuestStreamStatus === 'retrying' ? t.player.ltStreamReconnecting : t.player.ltRetryStream}
          aria-label={ltGuestStreamStatus === 'retrying' ? t.player.ltStreamReconnecting : t.player.ltRetryStream}
          className="p-1.5 rounded-full text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          {ltGuestStreamStatus === 'retrying' ? (
            <Loader2 size={14} strokeWidth={1.7} className="animate-spin" />
          ) : (
            <RotateCw size={14} strokeWidth={1.6} />
          )}
        </button>
      )}

      {/* Clean borderless dual-monitor button matching Heart / Download / Lyrics style */}
      <button
        type="button"
        id="player-lt-members-btn"
        onClick={() => setIsPopoverOpen((prev) => !prev)}
        className={`relative px-1.5 py-1 rounded-full flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
          isPopoverOpen
            ? 'text-[#142347] dark:text-white bg-black/[0.08] dark:bg-white/[0.16]'
            : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10'
        }`}
        title={`Listen Together (${sortedMembers.length})`}
        aria-label={`Listen Together (${sortedMembers.length})`}
      >
        <DualMonitorSyncIcon className="w-[17px] h-[17px] shrink-0" />
        <span className="text-[11px] font-semibold tabular-nums leading-none">
          {sortedMembers.length}
        </span>
      </button>

      {/* Clean borderless disconnect button matching other utility icons */}
      <button
        type="button"
        onClick={handleDisconnect}
        title={disconnectLabel}
        aria-label={disconnectLabel}
        className="p-1.5 rounded-full text-[#64748B] dark:text-white/70 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
      >
        <LogOut size={15} strokeWidth={1.6} />
      </button>

      {/* Full member list popover with host kick (disconnect) control */}
      {isPopoverOpen && (
        <div className="absolute bottom-full right-0 mb-2.5 w-64 max-h-72 overflow-y-auto rounded-2xl p-2 bg-white dark:bg-[#0E0E11] border border-slate-200/90 dark:border-white/15 shadow-[0_18px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_40px_-8px_rgba(0,0,0,0.9)] z-[100]">
          <div className="px-2.5 py-1.5 mb-1 flex items-center justify-between border-b border-black/[0.06] dark:border-white/10">
            <div className="flex items-center gap-1.5">
              <DualMonitorSyncIcon className="w-3.5 h-3.5 text-[#142347] dark:text-white" />
              <span className="text-[11px] font-extrabold text-[#142347] dark:text-white tracking-tight">
                Listen Together
              </span>
            </div>
            <span className="text-[10px] font-bold text-[#64748B] dark:text-white/55 tabular-nums">
              {sortedMembers.length}
            </span>
          </div>

          <div className="space-y-0.5">
            {sortedMembers.map((member, idx) => {
              const displayName = member.name || member.computerName || '?';
              const initial = displayName.trim().charAt(0).toUpperCase();
              const isHost = member.role === 'host';
              const isCreator = member.badge === 'creator';
              const isCrimson = member.badge === 'crimson';
              const accent = TILE_ACCENTS[idx % TILE_ACCENTS.length];
              const canKick = ltRole === 'host' && !isHost;
              return (
                <div
                  key={member.clientId}
                  className="group flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
                >
                  <div
                    className={`w-6 h-6 rounded-[7px] overflow-hidden shrink-0 flex items-center justify-center text-[10px] font-extrabold ${
                      member.avatar ? 'bg-slate-200 dark:bg-white/10' : accent
                    } ${
                      isCreator
                        ? 'ring-[1.5px] ring-[#2563EB]/70 dark:ring-sky-300/80 shadow-[0_0_8px_rgba(37,99,235,0.35)] dark:shadow-[0_0_10px_rgba(125,211,252,0.55)]'
                        : isCrimson
                          ? 'ring-[1.5px] ring-red-600/75 dark:ring-rose-400/85 shadow-[0_0_8px_rgba(220,38,38,0.4)] dark:shadow-[0_0_10px_rgba(248,113,113,0.6)]'
                          : ''
                    }`}
                  >
                    {member.avatar ? (
                      <img
                        src={member.avatar}
                        alt={displayName}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span>{initial}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span
                        className={`text-xs font-bold truncate ${
                          isCreator
                            ? 'creator-name-glow font-extrabold'
                            : isCrimson
                              ? 'crimson-name-glow font-extrabold'
                              : 'text-[#142347] dark:text-white'
                        }`}
                      >
                        {displayName}
                      </span>
                      {isCreator && (
                        <Sparkles
                          size={10}
                          className="text-[#2563EB] dark:text-sky-300 shrink-0 drop-shadow-[0_0_4px_rgba(59,130,246,0.55)]"
                          aria-label="Otofy Creator"
                        />
                      )}
                      {isCrimson && (
                        <Sparkles
                          size={10}
                          className="text-red-600 dark:text-rose-400 shrink-0 drop-shadow-[0_0_4px_rgba(239,68,68,0.6)]"
                          aria-label="Special Member"
                        />
                      )}
                      {isHost && (
                        <Crown
                          size={10}
                          className="text-[#142347] dark:text-white shrink-0"
                          aria-label={t.player.ltHostLabel}
                        />
                      )}
                    </div>
                  </div>

                  {canKick ? (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => transferListenTogetherHost(member.clientId)}
                        title="Make host"
                        aria-label="Make host"
                        className="p-1 rounded-full text-[#94A3B8] hover:text-amber-500 dark:text-white/40 dark:hover:text-amber-400 hover:bg-amber-500/10 transition-colors cursor-pointer shrink-0"
                      >
                        <Crown size={13} strokeWidth={1.8} />
                      </button>
                      <button
                        type="button"
                        onClick={() => kickListenTogetherMember(member.clientId)}
                        title={t.player.ltDisconnect}
                        aria-label={t.player.ltDisconnect}
                        className="p-1 rounded-full text-[#94A3B8] hover:text-rose-600 dark:text-white/40 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                      >
                        <UserX size={13} strokeWidth={1.8} />
                      </button>
                    </div>
                  ) : member.device === 'mobile' ? (
                    <Smartphone size={12} strokeWidth={1.7} className="text-[#94A3B8] dark:text-white/40 shrink-0" />
                  ) : (
                    <Monitor size={12} strokeWidth={1.7} className="text-[#94A3B8] dark:text-white/40 shrink-0" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
