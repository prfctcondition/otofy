import React, { useState, useRef, useEffect } from 'react';
import { Monitor, Smartphone, LogOut, Crown, Loader2, X } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useTranslation } from '../i18n';

const TILE_ACCENTS = [
  'bg-[#142347] text-white dark:bg-white dark:text-black',
  'bg-[#334155] text-white dark:bg-white/85 dark:text-black',
  'bg-[#1E3A8A] text-white dark:bg-slate-200 dark:text-black',
  'bg-[#475569] text-white dark:bg-zinc-300 dark:text-black',
];

/** Crisp dual-monitor sync icon matching Lucide's stroke style */
const DualMonitorSyncIcon: React.FC<{ className?: string }> = ({ className = 'w-[17px] h-[17px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {/* Left monitor */}
    <rect x="2" y="5" width="9" height="7" rx="1.5" />
    <path d="M5 15h3" />
    <path d="M6.5 12v3" />
    {/* Right monitor */}
    <rect x="13" y="9" width="9" height="7" rx="1.5" />
    <path d="M16 19h3" />
    <path d="M17.5 16v3" />
    {/* Signal arc sending from left monitor to right */}
    <path d="M11.5 6.2c2.1-1.3 4.6-1.1 6.3.6" />
    <path d="M16.2 7.1l1.7-.2-.2-1.7" />
  </svg>
);

export const ListenTogetherBarWidget: React.FC = () => {
  const { t } = useTranslation();
  const ltRole = useCloudAccountStore((s) => s.ltRole);
  const ltPendingApproval = useCloudAccountStore((s) => s.ltPendingApproval);
  const ltMembers = useCloudAccountStore((s) => s.ltMembers);
  const leaveListenTogether = useCloudAccountStore((s) => s.leaveListenTogether);
  const endListenTogetherSession = useCloudAccountStore((s) => s.endListenTogetherSession);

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
      <div className="flex items-center gap-1 shrink-0 mr-1">
        <div
          className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[#142347]/[0.07] dark:bg-white/[0.10] border border-[#142347]/[0.08] dark:border-white/12 text-[11px] font-semibold text-[#142347] dark:text-white max-w-[160px]"
          title={t.player.ltWaitingApproval}
        >
          <Loader2 size={12} className="animate-spin shrink-0" />
          <span className="truncate">{t.player.ltWaitingApproval}</span>
        </div>
        <button
          type="button"
          onClick={leaveListenTogether}
          className="w-7 h-7 rounded-lg flex items-center justify-center bg-black/[0.05] hover:bg-rose-500/15 dark:bg-white/[0.08] dark:hover:bg-rose-500/20 text-[#64748B] hover:text-rose-600 dark:text-white/70 dark:hover:text-rose-400 border border-black/[0.06] dark:border-white/10 transition-colors cursor-pointer shrink-0"
          title={t.player.ltDisconnect}
          aria-label={t.player.ltDisconnect}
        >
          <X size={13} strokeWidth={2.5} />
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
    <div ref={containerRef} className="relative flex items-center gap-1 shrink-0 mr-1">
      {/* Single clean dual-monitor button showing all listeners */}
      <button
        type="button"
        id="player-lt-members-btn"
        onClick={() => setIsPopoverOpen((prev) => !prev)}
        className={`relative h-7 px-2 rounded-[9px] flex items-center gap-1.5 border transition-all cursor-pointer active:scale-95 ${
          isPopoverOpen
            ? 'bg-[#142347] text-white border-[#142347] dark:bg-white dark:text-black dark:border-white'
            : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#142347] border-black/[0.06] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white dark:border-white/[0.10]'
        }`}
        title={`Listen Together (${sortedMembers.length})`}
        aria-label={`Listen Together (${sortedMembers.length})`}
      >
        <DualMonitorSyncIcon className="w-[16px] h-[16px] shrink-0" />
        <span className="text-[11px] font-extrabold tabular-nums leading-none">
          {sortedMembers.length}
        </span>
      </button>

      {/* Disconnect / End session button */}
      <button
        type="button"
        onClick={handleDisconnect}
        title={disconnectLabel}
        aria-label={disconnectLabel}
        className="w-7 h-7 rounded-[9px] flex items-center justify-center bg-black/[0.04] hover:bg-rose-500/15 dark:bg-white/[0.07] dark:hover:bg-rose-500/20 text-[#64748B] hover:text-rose-600 dark:text-white/65 dark:hover:text-rose-400 border border-black/[0.05] dark:border-white/[0.09] transition-colors cursor-pointer shrink-0 active:scale-95"
      >
        <LogOut size={13} strokeWidth={2.2} />
      </button>

      {/* Full member list popover */}
      {isPopoverOpen && (
        <div className="absolute bottom-full right-0 mb-2.5 w-64 max-h-72 overflow-y-auto rounded-2xl p-2 bg-white/95 dark:bg-[#0E0E11]/95 border border-black/[0.08] dark:border-white/15 shadow-[0_18px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_40px_-8px_rgba(0,0,0,0.9)] backdrop-blur-2xl z-[100]">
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
              const initial = (member.computerName || member.name || '?').trim().charAt(0).toUpperCase();
              const isHost = member.role === 'host';
              const accent = TILE_ACCENTS[idx % TILE_ACCENTS.length];
              return (
                <div
                  key={member.clientId}
                  className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
                >
                  <div
                    className={`w-6 h-6 rounded-[7px] overflow-hidden shrink-0 flex items-center justify-center text-[10px] font-extrabold ${
                      member.avatar ? 'bg-slate-200 dark:bg-white/10' : accent
                    }`}
                  >
                    {member.avatar ? (
                      <img
                        src={member.avatar}
                        alt={member.name}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span>{initial}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className="text-xs font-bold text-[#142347] dark:text-white truncate">
                        {member.computerName || member.name}
                      </span>
                      {isHost && (
                        <Crown
                          size={10}
                          className="text-[#142347] dark:text-white shrink-0"
                          aria-label={t.player.ltHostLabel}
                        />
                      )}
                    </div>
                    {member.name &&
                      member.computerName &&
                      member.name.trim().toLowerCase() !== member.computerName.trim().toLowerCase() && (
                        <div className="text-[10px] text-[#64748B] dark:text-white/50 truncate">
                          {member.name}
                        </div>
                      )}
                  </div>
                  {member.device === 'mobile' ? (
                    <Smartphone size={12} className="text-[#94A3B8] dark:text-white/40 shrink-0" />
                  ) : (
                    <Monitor size={12} className="text-[#94A3B8] dark:text-white/40 shrink-0" />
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
