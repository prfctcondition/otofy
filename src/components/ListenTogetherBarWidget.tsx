import React, { useState, useRef, useEffect } from 'react';
import { Monitor, Smartphone, LogOut, Crown, Loader2, X } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useTranslation } from '../i18n';
import type { ListenTogetherMember } from '../services/listenTogetherService';

const MAX_VISIBLE_SQUARES = 4;

const TILE_ACCENTS = [
  'bg-[#142347] text-white dark:bg-white dark:text-black',
  'bg-[#334155] text-white dark:bg-white/85 dark:text-black',
  'bg-[#1E3A8A] text-white dark:bg-slate-200 dark:text-black',
  'bg-[#475569] text-white dark:bg-zinc-300 dark:text-black',
];

function getMemberTooltip(member: ListenTogetherMember, hostLabel: string): string {
  const computer = (member.computerName || member.name || 'Desktop').trim();
  const displayName = (member.name || '').trim();
  const base =
    displayName && displayName.toLowerCase() !== computer.toLowerCase()
      ? `${computer} · ${displayName}`
      : computer;
  return member.role === 'host' ? `${base} (${hostLabel})` : base;
}

export const ListenTogetherBarWidget: React.FC = () => {
  const { t } = useTranslation();
  const ltRole = useCloudAccountStore((s) => s.ltRole);
  const ltPendingApproval = useCloudAccountStore((s) => s.ltPendingApproval);
  const ltMembers = useCloudAccountStore((s) => s.ltMembers);
  const leaveListenTogether = useCloudAccountStore((s) => s.leaveListenTogether);
  const endListenTogetherSession = useCloudAccountStore((s) => s.endListenTogetherSession);

  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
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
      <div className="flex items-center gap-1.5 shrink-0">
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

  // Sort host first, then guests
  const sortedMembers = [...ltMembers].sort((a, b) => {
    if (a.role === 'host' && b.role !== 'host') return -1;
    if (b.role === 'host' && a.role !== 'host') return 1;
    return 0;
  });

  // For host, show listeners (and optionally self? Actually showing everyone except self keeps it compact for host,
  // while guests always see the host + other listeners). Wait: showing all others for host gives clear count of "who listens with you".
  const visiblePool =
    ltRole === 'host'
      ? sortedMembers.filter((m) => m.role === 'guest')
      : sortedMembers;

  const displayMembers = visiblePool.slice(0, MAX_VISIBLE_SQUARES);
  const overflowCount = Math.max(0, visiblePool.length - MAX_VISIBLE_SQUARES);
  const handleDisconnect = ltRole === 'host' ? endListenTogetherSession : leaveListenTogether;
  const disconnectLabel = ltRole === 'host' ? t.player.ltEndSession : t.player.ltDisconnect;

  return (
    <div ref={containerRef} className="relative flex items-center gap-1 shrink-0 mr-1">
      {/* Organic square listener tiles */}
      <div className="flex items-center gap-1 p-0.5 rounded-[10px] bg-black/[0.04] dark:bg-white/[0.07] border border-black/[0.05] dark:border-white/[0.09]">
        {displayMembers.map((member, idx) => {
          const initial = (member.computerName || member.name || '?').trim().charAt(0).toUpperCase();
          const tooltip = getMemberTooltip(member, t.player.ltHostLabel);
          const isHost = member.role === 'host';
          const isHovered = hoveredId === member.clientId;
          const accent = TILE_ACCENTS[idx % TILE_ACCENTS.length];

          return (
            <div key={member.clientId} className="relative">
              <button
                type="button"
                onClick={() => setIsPopoverOpen((prev) => !prev)}
                onMouseEnter={() => setHoveredId(member.clientId)}
                onMouseLeave={() => setHoveredId((cur) => (cur === member.clientId ? null : cur))}
                title={tooltip}
                aria-label={tooltip}
                className={`relative w-6 h-6 rounded-[7px] overflow-hidden flex items-center justify-center text-[10px] font-extrabold transition-transform duration-150 cursor-pointer hover:scale-110 active:scale-95 ${
                  member.avatar ? 'bg-slate-200 dark:bg-white/10' : accent
                } ${isHost ? 'ring-1 ring-[#142347]/40 dark:ring-white/60' : ''}`}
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
              </button>

              {/* Crisp floating computer-name tooltip on hover */}
              {isHovered && !isPopoverOpen && (
                <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1.5 rounded-xl bg-white/95 dark:bg-[#111114]/95 border border-black/[0.08] dark:border-white/15 shadow-[0_8px_24px_rgba(15,23,42,0.18)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.85)] backdrop-blur-xl whitespace-nowrap z-[100] flex items-center gap-1.5">
                  {isHost ? (
                    <Crown size={11} className="text-[#142347] dark:text-white shrink-0" />
                  ) : member.device === 'mobile' ? (
                    <Smartphone size={11} className="text-[#475569] dark:text-white/70 shrink-0" />
                  ) : (
                    <Monitor size={11} className="text-[#475569] dark:text-white/70 shrink-0" />
                  )}
                  <span className="text-[11px] font-bold text-[#142347] dark:text-white">
                    {member.computerName || member.name}
                  </span>
                  {member.name &&
                    member.computerName &&
                    member.name.trim().toLowerCase() !== member.computerName.trim().toLowerCase() && (
                      <span className="text-[10px] font-medium text-[#64748B] dark:text-white/55">
                        · {member.name}
                      </span>
                    )}
                </div>
              )}
            </div>
          );
        })}

        {overflowCount > 0 && (
          <button
            type="button"
            onClick={() => setIsPopoverOpen((prev) => !prev)}
            className="w-6 h-6 rounded-[7px] bg-[#142347]/[0.10] hover:bg-[#142347]/[0.18] dark:bg-white/[0.15] dark:hover:bg-white/[0.25] text-[#142347] dark:text-white text-[10px] font-extrabold tabular-nums flex items-center justify-center transition-colors cursor-pointer"
            title={`+${overflowCount}`}
          >
            +{overflowCount}
          </button>
        )}
      </div>

      {/* Disconnect / End session button right beside the squares */}
      <button
        type="button"
        onClick={handleDisconnect}
        title={disconnectLabel}
        aria-label={disconnectLabel}
        className="w-7 h-7 rounded-[9px] flex items-center justify-center bg-black/[0.04] hover:bg-rose-500/15 dark:bg-white/[0.07] dark:hover:bg-rose-500/20 text-[#64748B] hover:text-rose-600 dark:text-white/65 dark:hover:text-rose-400 border border-black/[0.05] dark:border-white/[0.09] transition-colors cursor-pointer shrink-0 active:scale-95"
      >
        <LogOut size={13} strokeWidth={2.2} />
      </button>

      {/* Full member list popover when clicked (great for many listeners) */}
      {isPopoverOpen && (
        <div className="absolute bottom-full right-0 mb-2.5 w-60 max-h-64 overflow-y-auto rounded-2xl p-2 bg-white/95 dark:bg-[#0E0E11]/95 border border-black/[0.08] dark:border-white/15 shadow-[0_18px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_40px_-8px_rgba(0,0,0,0.9)] backdrop-blur-2xl z-[100]">
          <div className="px-2 py-1.5 mb-1 flex items-center justify-between border-b border-black/[0.06] dark:border-white/10">
            <span className="text-[11px] font-extrabold text-[#142347] dark:text-white tracking-tight">
              Listen Together
            </span>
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
                  className="flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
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
                      {isHost && <Crown size={10} className="text-[#142347] dark:text-white shrink-0" />}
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
