import React, { useEffect } from 'react';
import { LogOut, X, Radio } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useSettingsStore, type SupportedLanguage } from '../store/settingsStore';

interface LeaveCopy {
  badge: string;
  title: string;
  bodyPrefix: string;
  bodySuffix: string;
  bodyGeneric: string;
  cancel: string;
  confirm: string;
}

const COPY: Record<SupportedLanguage, LeaveCopy> = {
  en: {
    badge: 'Listen Together',
    title: 'Leave Listen Together?',
    bodyPrefix: 'Playing',
    bodySuffix: 'will disconnect you from the shared session.',
    bodyGeneric: 'Playing your own track will disconnect you from the shared session.',
    cancel: 'Stay',
    confirm: 'Leave & Play',
  },
  ru: {
    badge: 'Совместное прослушивание',
    title: 'Выйти из совместного прослушивания?',
    bodyPrefix: 'Включение трека',
    bodySuffix: 'отключит вас от текущей сессии с друзьями.',
    bodyGeneric: 'Включение своего трека отключит вас от совместного прослушивания.',
    cancel: 'Остаться',
    confirm: 'Выйти и включить',
  },
  es: {
    badge: 'Escucha Conjunta',
    title: '¿Salir de Escucha Conjunta?',
    bodyPrefix: 'Reproducir',
    bodySuffix: 'te desconectará de la sesión compartida.',
    bodyGeneric: 'Reproducir tu propia pista te desconectará de la sesión compartida.',
    cancel: 'Quedarse',
    confirm: 'Salir y reproducir',
  },
  de: {
    badge: 'Gemeinsam hören',
    title: 'Hörsession verlassen?',
    bodyPrefix: 'Wenn du',
    bodySuffix: 'abspielst, verlässt du die gemeinsame Hörsession.',
    bodyGeneric: 'Wenn du deinen eigenen Titel abspielst, verlässt du die gemeinsame Hörsession.',
    cancel: 'Bleiben',
    confirm: 'Verlassen & abspielen',
  },
  fr: {
    badge: 'Écoute partagée',
    title: 'Quitter l’écoute partagée ?',
    bodyPrefix: 'Lancer',
    bodySuffix: 'vous déconnectera de la session partagée.',
    bodyGeneric: 'Lancer votre propre morceau vous déconnectera de la session partagée.',
    cancel: 'Rester',
    confirm: 'Quitter et lire',
  },
  ja: {
    badge: '一緒に聴く',
    title: 'セッションから退出しますか？',
    bodyPrefix: '「',
    bodySuffix: '」を再生すると、一緒に聴くセッションから切断されます。',
    bodyGeneric: '自分の曲を再生すると、一緒に聴くセッションから切断されます。',
    cancel: '残る',
    confirm: '退出して再生',
  },
  pt: {
    badge: 'Ouvir Junto',
    title: 'Sair da sessão compartilhada?',
    bodyPrefix: 'Reproduzir',
    bodySuffix: 'vai desconectar você da sessão compartilhada.',
    bodyGeneric: 'Reproduzir sua própria faixa vai desconectar você da sessão compartilhada.',
    cancel: 'Ficar',
    confirm: 'Sair e tocar',
  },
  zh: {
    badge: '共同聆听',
    title: '退出共同聆听？',
    bodyPrefix: '播放',
    bodySuffix: '将使您断开当前的共同聆听会话。',
    bodyGeneric: '播放您自己的曲目将使您断开当前的共同聆听会话。',
    cancel: '留在这里',
    confirm: '退出并播放',
  },
};

export const ListenTogetherLeaveConfirmModal: React.FC = () => {
  const ltLeavePrompt = useCloudAccountStore((s) => s.ltLeavePrompt);
  const respondLeavePrompt = useCloudAccountStore((s) => s.respondLeavePrompt);
  const language = useSettingsStore((s) => s.language);
  const c = COPY[language] || COPY.en;

  useEffect(() => {
    if (!ltLeavePrompt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        respondLeavePrompt(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        respondLeavePrompt(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ltLeavePrompt, respondLeavePrompt]);

  if (!ltLeavePrompt) return null;

  return (
    <div
      className="fixed inset-0 z-[125] flex items-center justify-center p-4 bg-slate-900/35 dark:bg-black/75 backdrop-blur-md animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lt-leave-confirm-title"
    >
      <div className="relative w-full max-w-sm rounded-3xl p-6 bg-white/92 dark:bg-[#0B0B0D]/95 border border-white/90 dark:border-white/12 shadow-[0_24px_60px_-12px_rgba(15,23,42,0.28),inset_0_1.5px_1.5px_rgba(255,255,255,0.95)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl select-none">
        <button
          type="button"
          onClick={() => respondLeavePrompt(false)}
          aria-label="Close"
          className="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center text-[#64748B] hover:text-[#142347] hover:bg-black/[0.05] dark:text-white/50 dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X size={16} />
        </button>

        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#142347]/[0.07] dark:bg-white/[0.10] border border-[#142347]/[0.08] dark:border-white/10 text-[11px] font-bold text-[#142347] dark:text-white mb-4">
          <Radio size={12} />
          <span>{c.badge}</span>
        </div>

        <h3
          id="lt-leave-confirm-title"
          className="text-lg font-extrabold text-[#142347] dark:text-white tracking-tight leading-snug pr-6"
        >
          {c.title}
        </h3>

        <p className="text-xs text-[#475569] dark:text-white/65 mt-2 leading-relaxed">
          {ltLeavePrompt.trackTitle ? (
            <>
              {c.bodyPrefix}{' '}
              <span className="font-bold text-[#142347] dark:text-white">
                {language === 'ja' ? ltLeavePrompt.trackTitle : `“${ltLeavePrompt.trackTitle}”`}
              </span>{' '}
              {c.bodySuffix}
            </>
          ) : (
            c.bodyGeneric
          )}
        </p>

        <div className="grid grid-cols-2 gap-2.5 mt-5">
          <button
            type="button"
            onClick={() => respondLeavePrompt(false)}
            className="h-10 px-4 rounded-xl bg-black/[0.06] hover:bg-black/[0.10] dark:bg-white/[0.08] dark:hover:bg-white/[0.15] border border-black/[0.06] dark:border-white/10 text-[#334155] dark:text-white text-xs font-bold flex items-center justify-center transition-all active:scale-[0.98] cursor-pointer"
          >
            {c.cancel}
          </button>

          <button
            type="button"
            onClick={() => respondLeavePrompt(true)}
            className="h-10 px-4 rounded-xl bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black text-xs font-bold flex items-center justify-center gap-1.5 shadow-[0_6px_18px_-4px_rgba(20,35,71,0.35)] dark:shadow-[0_6px_18px_-4px_rgba(255,255,255,0.2)] transition-all active:scale-[0.98] cursor-pointer"
          >
            <LogOut size={13} strokeWidth={2.3} />
            <span>{c.confirm}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
