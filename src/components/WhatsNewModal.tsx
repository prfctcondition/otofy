import React, { useEffect } from 'react';
import { Cloud, Radio, Sparkles, X, ArrowRight } from 'lucide-react';
import { useSettingsStore, type SupportedLanguage } from '../store/settingsStore';

export const WHATS_NEW_STORAGE_KEY = 'otofy_seen_whats_new_v1_2_22';

interface WhatsNewCopy {
  badge: string;
  title: string;
  subtitle: string;
  cloudTitle: string;
  cloudDesc: string;
  ltTitle: string;
  ltDesc: string;
  openAccount: string;
  ok: string;
}

const COPY: Record<SupportedLanguage, WhatsNewCopy> = {
  en: {
    badge: "What's New",
    title: 'Cloud Sync & Listen Together',
    subtitle: 'Your music now follows you across devices — and you can listen live with friends.',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: 'Create a free account to sync playlists, liked songs, and original dates automatically across desktop and mobile.',
    ltTitle: 'Listen Together',
    ltDesc: 'Share a session link or Discord invite to listen in sync with approval requests and smooth VPN-resilient playback.',
    openAccount: 'Sign In / Create Account',
    ok: 'Got it',
  },
  ru: {
    badge: 'Что нового',
    title: 'Облако и совместное прослушивание',
    subtitle: 'Теперь библиотека синхронизируется между устройствами, а музыку можно слушать вместе с друзьями.',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: 'Создайте бесплатный аккаунт, чтобы автоматически синхронизировать плейлисты, лайки и даты добавления на ПК и телефоне.',
    ltTitle: 'Совместное прослушивание',
    ltDesc: 'Делитесь ссылкой или приглашением в Discord, подтверждайте вход и слушайте треки синхронно даже под ВПН.',
    openAccount: 'Войти / Создать аккаунт',
    ok: 'Понятно',
  },
  es: {
    badge: 'Novedades',
    title: 'Nube y Escucha Conjunta',
    subtitle: 'Tu música ahora se sincroniza entre dispositivos y puedes escuchar en vivo con amigos.',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: 'Crea una cuenta gratuita para sincronizar playlists, favoritos y fechas originales automáticamente.',
    ltTitle: 'Escucha Conjunta',
    ltDesc: 'Comparte un enlace o invitación de Discord para escuchar en tiempo real con solicitudes de aprobación.',
    openAccount: 'Iniciar sesión / Registrarse',
    ok: 'Entendido',
  },
  de: {
    badge: 'Neuigkeiten',
    title: 'Cloud Sync & Gemeinsam hören',
    subtitle: 'Deine Musik wird jetzt geräteübergreifend synchronisiert — und du kannst live mit Freunden hören.',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: 'Erstelle ein kostenloses Konto, um Playlists, Lieblingssongs und Hinzufügedaten automatisch zu synchronisieren.',
    ltTitle: 'Gemeinsam hören',
    ltDesc: 'Teile einen Link oder eine Discord-Einladung mit Bestätigungsdialog und VPN-robuster Synchronisation.',
    openAccount: 'Anmelden / Konto erstellen',
    ok: 'Verstanden',
  },
  fr: {
    badge: 'Nouveautés',
    title: 'Cloud Sync & Écoute partagée',
    subtitle: 'Votre musique vous suit partout et vous pouvez écouter en direct avec vos amis.',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: 'Créez un compte gratuit pour synchroniser automatiquement vos playlists, favoris et dates d’ajout.',
    ltTitle: 'Écoute partagée',
    ltDesc: 'Partagez un lien ou une invitation Discord avec approbation des invités et synchronisation fluide.',
    openAccount: 'Se connecter / Créer un compte',
    ok: 'Compris',
  },
  ja: {
    badge: '新機能',
    title: 'クラウド同期 & 一緒に聴く',
    subtitle: 'プレイリストがデバイス間で自動同期され、友達とリアルタイムに音楽を共有できます。',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: '無料アカウントでプレイリスト、お気に入り、追加日時をPCとスマホ間で自動同期。',
    ltTitle: '一緒に聴く',
    ltDesc: 'Discordやリンクで友達を招待し、承認付き＆VPN環境でも安定した同期再生が楽しめます。',
    openAccount: 'ログイン / アカウント作成',
    ok: '了解',
  },
  pt: {
    badge: 'Novidades',
    title: 'Nuvem e Ouvir Junto',
    subtitle: 'Sua música agora acompanha você em qualquer dispositivo e pode ser ouvida ao vivo com amigos.',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: 'Crie uma conta gratuita para sincronizar playlists, curtidas e datas originais automaticamente.',
    ltTitle: 'Ouvir Junto',
    ltDesc: 'Compartilhe um link ou convite do Discord com aprovação de entrada e sincronização resiliente.',
    openAccount: 'Entrar / Criar conta',
    ok: 'Entendi',
  },
  zh: {
    badge: '更新内容',
    title: '云同步与共同聆听',
    subtitle: '您的音乐现已支持跨设备自动同步，还可与好友实时一起听歌。',
    cloudTitle: 'Otofy Cloud Sync',
    cloudDesc: '创建免费账号，自动在电脑和手机间同步歌单、喜欢的歌曲及原始添加日期。',
    ltTitle: '共同聆听',
    ltDesc: '通过链接或 Discord 邀请好友加入，支持入房确认及抗高延迟/VPN 的平滑同步。',
    openAccount: '登录 / 注册账号',
    ok: '知道了',
  },
};

export function markWhatsNewSeen(): void {
  try {
    localStorage.setItem(WHATS_NEW_STORAGE_KEY, '1');
  } catch {}
}

export function shouldShowWhatsNewOnce(options: {
  onboardingCompleted: boolean;
  isCloudSignedIn: boolean;
}): boolean {
  if (!options.onboardingCompleted || options.isCloudSignedIn) return false;
  try {
    return localStorage.getItem(WHATS_NEW_STORAGE_KEY) !== '1';
  } catch {
    return false;
  }
}

interface WhatsNewModalProps {
  onDismiss: () => void;
  onOpenAccount: () => void;
}

const WhatsNewModal: React.FC<WhatsNewModalProps> = ({ onDismiss, onOpenAccount }) => {
  const language = useSettingsStore((s) => s.language);
  const c = COPY[language] || COPY.en;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        markWhatsNewSeen();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDismiss]);

  const handleOk = () => {
    markWhatsNewSeen();
    onDismiss();
  };

  const handleOpenAccount = () => {
    markWhatsNewSeen();
    onOpenAccount();
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-900/35 dark:bg-black/75 backdrop-blur-md animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
    >
      <div className="relative w-full max-w-md rounded-3xl p-6 bg-white/92 dark:bg-[#0B0B0D]/95 border border-white/90 dark:border-white/12 shadow-[0_28px_70px_-14px_rgba(15,23,42,0.3),inset_0_1.5px_1.5px_rgba(255,255,255,0.95)] dark:shadow-[0_28px_70px_-14px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl select-none">
        <button
          type="button"
          onClick={handleOk}
          aria-label="Close"
          className="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center text-[#64748B] hover:text-[#142347] hover:bg-black/[0.05] dark:text-white/50 dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X size={16} />
        </button>

        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#142347]/[0.07] dark:bg-white/[0.10] border border-[#142347]/[0.08] dark:border-white/10 text-[11px] font-bold text-[#142347] dark:text-white mb-3.5">
          <Sparkles size={12} />
          <span>{c.badge}</span>
        </div>

        <h2
          id="whats-new-title"
          className="text-xl font-extrabold text-[#142347] dark:text-white tracking-tight leading-snug pr-6"
        >
          {c.title}
        </h2>
        <p className="text-xs text-[#475569] dark:text-white/65 mt-1.5 leading-relaxed">
          {c.subtitle}
        </p>

        <div className="mt-5 space-y-2.5">
          <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.08]">
            <div className="w-9 h-9 rounded-xl bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 shadow-xs">
              <Cloud size={17} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#142347] dark:text-white">
                {c.cloudTitle}
              </h3>
              <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5 leading-relaxed">
                {c.cloudDesc}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.08]">
            <div className="w-9 h-9 rounded-xl bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 shadow-xs">
              <Radio size={17} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#142347] dark:text-white">
                {c.ltTitle}
              </h3>
              <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5 leading-relaxed">
                {c.ltDesc}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={handleOpenAccount}
            className="flex-1 h-10 px-4 rounded-xl bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] border border-black/[0.06] dark:border-white/10 text-[#142347] dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98]"
          >
            <span>{c.openAccount}</span>
            <ArrowRight size={13} />
          </button>

          <button
            type="button"
            onClick={handleOk}
            className="sm:min-w-[110px] h-10 px-5 rounded-xl bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:hover:bg-white/90 text-white dark:text-black text-xs font-bold shadow-[0_8px_20px_-6px_rgba(20,35,71,0.35)] dark:shadow-[0_8px_20px_-6px_rgba(255,255,255,0.2)] transition-all cursor-pointer active:scale-[0.98]"
          >
            {c.ok}
          </button>
        </div>
      </div>
    </div>
  );
};

export default WhatsNewModal;
