import React, { useEffect } from 'react';
import { Monitor, Smartphone, Radio, Check, X, Sparkles } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useTranslation } from '../i18n';

export const ListenTogetherJoinRequestModal: React.FC = () => {
  const { t } = useTranslation();
  const ltJoinRequests = useCloudAccountStore((s) => s.ltJoinRequests);
  const approveJoinRequest = useCloudAccountStore((s) => s.approveJoinRequest);
  const rejectJoinRequest = useCloudAccountStore((s) => s.rejectJoinRequest);

  const current = ltJoinRequests[0] ?? null;

  useEffect(() => {
    if (!current) {
      window.electronAPI?.flashFrame?.(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        rejectJoinRequest(current.clientId);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        approveJoinRequest(current.clientId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, approveJoinRequest, rejectJoinRequest]);

  if (!current) return null;

  const displayName = current.name || current.computerName || 'Listener';
  const initial = displayName.trim().charAt(0).toUpperCase();
  const isMobile = current.device === 'mobile';
  const isCreator = current.badge === 'creator';
  const isCrimson = current.badge === 'crimson';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/30 dark:bg-black/70 backdrop-blur-md animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lt-join-request-title"
    >
      <div className="relative w-full max-w-sm rounded-3xl p-6 bg-white/90 dark:bg-[#0B0B0D]/95 border border-white/90 dark:border-white/12 shadow-[0_24px_60px_-12px_rgba(15,23,42,0.28),inset_0_1.5px_1.5px_rgba(255,255,255,0.95)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl select-none">
        {/* Top row: badge + queue counter */}
        <div className="flex items-center justify-between mb-4">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#142347]/[0.07] dark:bg-white/[0.10] border border-[#142347]/[0.08] dark:border-white/10 text-[11px] font-bold text-[#142347] dark:text-white tracking-tight">
            <Radio size={12} className="animate-pulse" />
            <span>Listen Together</span>
          </div>
          {ltJoinRequests.length > 1 && (
            <span className="px-2 py-0.5 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black text-[10px] font-bold tabular-nums">
              1 / {ltJoinRequests.length}
            </span>
          )}
        </div>

        {/* User Identity */}
        <div className="flex items-center gap-3.5 mb-5">
          <div
            className={`relative w-12 h-12 rounded-2xl overflow-hidden shrink-0 bg-[#142347] dark:bg-white text-white dark:text-black flex items-center justify-center text-lg font-extrabold shadow-sm border border-black/5 dark:border-white/15 ${
              isCreator
                ? 'ring-2 ring-[#2563EB]/75 dark:ring-sky-300/80 shadow-[0_0_14px_rgba(37,99,235,0.4)] dark:shadow-[0_0_16px_rgba(125,211,252,0.55)]'
                : isCrimson
                  ? 'ring-2 ring-red-600/80 dark:ring-rose-400/85 shadow-[0_0_14px_rgba(220,38,38,0.45)] dark:shadow-[0_0_16px_rgba(248,113,113,0.6)]'
                  : ''
            }`}
          >
            {current.avatar ? (
              <img
                src={current.avatar}
                alt={displayName}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span>{initial}</span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h3
              id="lt-join-request-title"
              className="text-base font-extrabold text-[#142347] dark:text-white leading-snug tracking-tight"
            >
              {t.player.ltJoinRequestTitle}
            </h3>
            <p className="text-xs text-[#475569] dark:text-white/70 mt-0.5 leading-relaxed">
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  isCreator
                    ? 'creator-name-glow font-extrabold'
                    : isCrimson
                      ? 'crimson-name-glow font-extrabold'
                      : 'text-[#142347] dark:text-white'
                }`}
              >
                {displayName}
                {isCreator && (
                  <Sparkles
                    size={11}
                    className="text-[#2563EB] dark:text-sky-300 shrink-0"
                    aria-label="Otofy Creator"
                  />
                )}
                {isCrimson && (
                  <Sparkles
                    size={11}
                    className="text-red-600 dark:text-rose-400 shrink-0"
                    aria-label="Special Member"
                  />
                )}
              </span>{' '}
              {t.player.ltJoinRequestDesc}
            </p>
          </div>
        </div>

        {/* Device Pill */}
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08] mb-5">
          {isMobile ? (
            <Smartphone size={14} className="text-[#475569] dark:text-white/70 shrink-0" />
          ) : (
            <Monitor size={14} className="text-[#475569] dark:text-white/70 shrink-0" />
          )}
          <span
            className={`text-xs font-semibold truncate ${
              isCreator
                ? 'creator-name-glow font-extrabold'
                : isCrimson
                  ? 'crimson-name-glow font-extrabold'
                  : 'text-[#142347] dark:text-white'
            }`}
          >
            {displayName}
          </span>
          <span className="ml-auto text-[10px] font-medium text-[#64748B] dark:text-white/45 shrink-0">
            {isMobile ? 'Mobile' : 'Desktop'}
          </span>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => rejectJoinRequest(current.clientId)}
            className="h-10 px-4 rounded-xl bg-black/[0.06] hover:bg-black/[0.10] dark:bg-white/[0.08] dark:hover:bg-white/[0.15] border border-black/[0.06] dark:border-white/10 text-[#334155] dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
          >
            <X size={14} strokeWidth={2.5} />
            <span>{t.player.ltDecline}</span>
          </button>

          <button
            type="button"
            onClick={() => approveJoinRequest(current.clientId)}
            className="h-10 px-4 rounded-xl bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black text-xs font-bold flex items-center justify-center gap-1.5 shadow-[0_6px_18px_-4px_rgba(20,35,71,0.35)] dark:shadow-[0_6px_18px_-4px_rgba(255,255,255,0.2)] transition-all active:scale-[0.98] cursor-pointer"
          >
            <Check size={14} strokeWidth={2.5} />
            <span>{t.player.ltAccept}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
