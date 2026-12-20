import React, { useRef, useState } from 'react';
import { Mail, Lock, User, Eye, EyeOff, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useSettingsStore } from '../store/settingsStore';

interface CloudAuthFormProps {
  defaultMode?: 'login' | 'register';
  onSuccess?: () => void;
  compact?: boolean;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function getPasswordStrength(pw: string): { level: 0 | 1 | 2 | 3; labelEn: string; labelRu: string } {
  if (!pw) return { level: 0, labelEn: '', labelRu: '' };
  let score = 0;
  if (pw.length >= 6) score++;
  if (pw.length >= 10) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;

  if (pw.length < 6 || score <= 1) return { level: 1, labelEn: 'Weak', labelRu: 'Слабый' };
  if (score <= 3) return { level: 2, labelEn: 'Medium', labelRu: 'Средний' };
  return { level: 3, labelEn: 'Strong', labelRu: 'Надёжный' };
}

function mapFriendlyAuthError(raw: string, isRu: boolean): { message: string; suggestLogin?: boolean } {
  const lower = (raw || '').toLowerCase();
  if (lower.includes('already registered') || lower.includes('already exists') || lower.includes('user_already_exists')) {
    return {
      message: isRu
        ? 'Аккаунт с этой почтой уже существует. Попробуйте войти.'
        : 'An account with this email already exists. Try signing in instead.',
      suggestLogin: true,
    };
  }
  if (lower.includes('invalid login credentials') || lower.includes('invalid_credentials')) {
    return {
      message: isRu ? 'Неверная почта или пароль.' : 'Incorrect email or password.',
    };
  }
  if (lower.includes('email not confirmed')) {
    return {
      message: isRu
        ? 'Подтвердите почту по ссылке из письма, затем войдите.'
        : 'Please confirm your email via the link we sent you, then sign in.',
    };
  }
  if (lower.includes('rate limit') || lower.includes('429') || lower.includes('too many')) {
    return {
      message: isRu
        ? 'Слишком много попыток. Подождите минуту и повторите.'
        : 'Too many attempts. Please wait a minute and try again.',
    };
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('timeout')) {
    return {
      message: isRu
        ? 'Нет связи с сервером Otofy Cloud. Проверьте интернет.'
        : 'Cannot reach Otofy Cloud server. Check your internet connection.',
    };
  }
  return { message: raw || (isRu ? 'Ошибка авторизации.' : 'Authentication failed.') };
}

export const CloudAuthForm: React.FC<CloudAuthFormProps> = ({
  defaultMode = 'login',
  onSuccess,
  compact = false,
}) => {
  const language = useSettingsStore((s) => s.language);
  const isRu = language === 'ru';

  const loginWithEmail = useCloudAccountStore((s) => s.loginWithEmail);
  const registerWithEmail = useCloudAccountStore((s) => s.registerWithEmail);

  const [mode, setMode] = useState<'login' | 'register'>(defaultMode);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [suggestLogin, setSuggestLogin] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const strength = mode === 'register' ? getPasswordStrength(password) : { level: 0, labelEn: '', labelRu: '' };

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setErrorMsg(null);
    setSuggestLogin(false);
    setInfoMsg(null);
    setConfirmPassword('');
  };

  const validate = (): string | null => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length > 254 || !EMAIL_REGEX.test(cleanEmail)) {
      return isRu ? 'Введите корректный адрес электронной почты.' : 'Please enter a valid email address.';
    }
    if (mode === 'register') {
      const cleanName = username.trim().replace(/[\x00-\x1F\x7F]/g, '');
      if (cleanName && (cleanName.length < 2 || cleanName.length > 32)) {
        return isRu
          ? 'Имя должно быть от 2 до 32 символов.'
          : 'Display name must be between 2 and 32 characters.';
      }
    }
    if (!password || !password.trim()) {
      return isRu ? 'Пароль не может быть пустым.' : 'Password cannot be empty or spaces only.';
    }
    if (password.length < 6) {
      return isRu ? 'Пароль должен содержать минимум 6 символов.' : 'Password must be at least 6 characters.';
    }
    if (password.length > 128) {
      return isRu ? 'Пароль слишком длинный (макс. 128 символов).' : 'Password is too long (max 128 characters).';
    }
    if (mode === 'register' && password !== confirmPassword) {
      return isRu ? 'Пароли не совпадают.' : 'Passwords do not match.';
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return isRu ? 'Нет подключения к интернету.' : 'You appear to be offline. Check your connection.';
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;

    setErrorMsg(null);
    setSuggestLogin(false);
    setInfoMsg(null);

    const validationErr = validate();
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = username.trim().replace(/[\x00-\x1F\x7F]/g, '');

    try {
      if (mode === 'login') {
        await loginWithEmail(cleanEmail, password);
        setPassword('');
        onSuccess?.();
      } else {
        const res = await registerWithEmail(cleanEmail, password, cleanName || undefined);
        if (res === 'confirm_email') {
          setInfoMsg(
            isRu
              ? 'Аккаунт создан! Подтвердите почту по ссылке из письма, затем войдите.'
              : 'Account created! Check your inbox to confirm your email, then sign in.'
          );
          setMode('login');
          setPassword('');
          setConfirmPassword('');
        } else {
          setPassword('');
          setConfirmPassword('');
          onSuccess?.();
        }
      }
    } catch (err: any) {
      const mapped = mapFriendlyAuthError(err?.message || '', isRu);
      setErrorMsg(mapped.message);
      setSuggestLogin(Boolean(mapped.suggestLogin));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className={compact ? 'space-y-3' : 'space-y-3.5'}>
      {mode === 'register' && (
        <div className="relative">
          <User size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-white/45" />
          <input
            type="text"
            value={username}
            onChange={(e) => { setUsername(e.target.value); setErrorMsg(null); }}
            disabled={submitting}
            maxLength={32}
            placeholder={isRu ? 'Никнейм (необязательно)' : 'Display name (optional)'}
            autoComplete="username"
            className="w-full pl-10 pr-3.5 py-2.5 rounded-xl text-xs font-medium bg-white/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 focus:border-[#142347] dark:focus:border-white/40 text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/35 outline-none transition-colors disabled:opacity-60"
          />
        </div>
      )}

      <div className="relative">
        <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-white/45" />
        <input
          type="email"
          required
          value={email}
          onChange={(e) => { setEmail(e.target.value); setErrorMsg(null); }}
          disabled={submitting}
          maxLength={254}
          placeholder={isRu ? 'Электронная почта' : 'Email address'}
          autoComplete="email"
          className="w-full pl-10 pr-3.5 py-2.5 rounded-xl text-xs font-medium bg-white/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 focus:border-[#142347] dark:focus:border-white/40 text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/35 outline-none transition-colors disabled:opacity-60"
        />
      </div>

      <div className="space-y-1.5">
        <div className="relative">
          <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-white/45" />
          <input
            type={showPassword ? 'text' : 'password'}
            required
            value={password}
            onChange={(e) => { setPassword(e.target.value); setErrorMsg(null); }}
            disabled={submitting}
            maxLength={128}
            placeholder={isRu ? 'Пароль (минимум 6 символов)' : 'Password (min 6 characters)'}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            className="w-full pl-10 pr-10 py-2.5 rounded-xl text-xs font-medium bg-white/90 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 focus:border-[#142347] dark:focus:border-white/40 text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/35 outline-none transition-colors disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-white/45 hover:text-[#142347] dark:hover:text-white cursor-pointer"
            tabIndex={-1}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
          >
            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        {mode === 'register' && password.length > 0 && (
          <div className="flex items-center gap-2 px-1">
            <div className="flex-1 grid grid-cols-3 gap-1">
              {[1, 2, 3].map((step) => (
                <div
                  key={step}
                  className={`h-1 rounded-full transition-colors ${
                    strength.level >= step
                      ? strength.level === 1
                        ? 'bg-rose-500'
                        : strength.level === 2
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                      : 'bg-black/10 dark:bg-white/10'
                  }`}
                />
              ))}
            </div>
            <span className="text-[10.5px] font-semibold text-[#64748B] dark:text-white/55">
              {isRu ? strength.labelRu : strength.labelEn}
            </span>
          </div>
        )}
      </div>

      {mode === 'register' && (
        <div className="relative">
          <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-white/45" />
          <input
            type={showPassword ? 'text' : 'password'}
            required
            value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); setErrorMsg(null); }}
            disabled={submitting}
            maxLength={128}
            placeholder={isRu ? 'Повторите пароль' : 'Confirm password'}
            autoComplete="new-password"
            className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl text-xs font-medium bg-white/90 dark:bg-white/[0.05] border text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/35 outline-none transition-colors disabled:opacity-60 ${
              confirmPassword && confirmPassword !== password
                ? 'border-rose-400 dark:border-rose-500/60'
                : 'border-slate-200 dark:border-white/10 focus:border-[#142347] dark:focus:border-white/40'
            }`}
          />
        </div>
      )}

      {infoMsg && (
        <div className="flex items-start gap-2 text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 p-3 rounded-xl text-xs font-medium">
          <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
          <span>{infoMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start justify-between gap-2 text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 p-3 rounded-xl text-xs font-medium">
          <div className="flex items-start gap-2">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          {suggestLogin && (
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="shrink-0 underline font-bold cursor-pointer"
            >
              {isRu ? 'Войти' : 'Sign In'}
            </button>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-92 disabled:opacity-50 transition-opacity shadow-sm flex items-center justify-center gap-2 cursor-pointer"
      >
        {submitting && <Loader2 size={14} className="animate-spin" />}
        <span>
          {submitting
            ? isRu ? 'Подождите...' : 'Please wait...'
            : mode === 'login'
            ? isRu ? 'Войти' : 'Sign In'
            : isRu ? 'Создать аккаунт' : 'Create Account'}
        </span>
      </button>

      <div className="text-center pt-0.5">
        <button
          type="button"
          onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
          className="text-xs font-semibold text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white transition-colors cursor-pointer"
        >
          {mode === 'login'
            ? isRu ? 'Нет аккаунта? Создать' : "Don't have an account? Create one"
            : isRu ? 'Уже есть аккаунт? Войти' : 'Already have an account? Sign in'}
        </button>
      </div>
    </form>
  );
};
