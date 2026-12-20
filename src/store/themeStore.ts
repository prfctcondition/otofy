import { create } from 'zustand';
import { flushSync } from 'react-dom';

export type ThemeMode = 'dark' | 'light';

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

interface ThemeState {
  theme: ThemeMode;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
  setTheme: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => void;
}

const STORAGE_KEY = 'otofy-theme';
let themeTransitionSeq = 0;

const applyThemeToDocument = (theme: ThemeMode) => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
    if (document.body) {
      document.body.style.backgroundColor = '#000000';
      document.body.style.color = '#FFFFFF';
    }
  } else {
    root.classList.remove('dark');
    if (document.body) {
      document.body.style.backgroundColor = '#E2E8F0';
      document.body.style.color = '#142347';
    }
  }
};

const runSynchronizedThemeUpdate = (
  updateState: () => void,
  origin?: ThemeTransitionOrigin
) => {
  if (typeof document === 'undefined') {
    updateState();
    return;
  }

  const seq = ++themeTransitionSeq;
  const body = document.body;
  body?.classList.add('theme-switching');

  const clearSwitchingFlag = () => {
    if (themeTransitionSeq === seq) {
      body?.classList.remove('theme-switching');
    }
  };

  const docWithVT = document as Document & {
    startViewTransition?: (cb: () => void) => {
      ready?: Promise<void>;
      finished?: Promise<void>;
    };
  };

  if (typeof docWithVT.startViewTransition === 'function') {
    try {
      const x =
        origin && Number.isFinite(origin.x)
          ? origin.x
          : window.innerWidth / 2;
      const y =
        origin && Number.isFinite(origin.y)
          ? origin.y
          : window.innerHeight / 2;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      const transition = docWithVT.startViewTransition(() => {
        flushSync(updateState);
      });

      transition?.ready
        ?.then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 380,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'both',
              pseudoElement: '::view-transition-new(root)',
            }
          );
        })
        .catch(() => {});

      if (transition?.finished) {
        transition.finished.finally(clearSwitchingFlag);
      } else {
        requestAnimationFrame(clearSwitchingFlag);
      }
      return;
    } catch {
      // Fallback to instant synchronous update below
    }
  }

  updateState();
  requestAnimationFrame(clearSwitchingFlag);
};

const initialTheme: ThemeMode =
  (typeof localStorage !== 'undefined' && (localStorage.getItem(STORAGE_KEY) as ThemeMode)) || 'light';
applyThemeToDocument(initialTheme);

export const useThemeStore = create<ThemeState>((set) => ({
  theme: initialTheme,

  toggleTheme: (origin?: ThemeTransitionOrigin) => {
    runSynchronizedThemeUpdate(() => {
      set((state) => {
        const nextTheme: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, nextTheme);
        }
        applyThemeToDocument(nextTheme);
        return { theme: nextTheme };
      });
    }, origin);
  },

  setTheme: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => {
    runSynchronizedThemeUpdate(() => {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, theme);
      }
      applyThemeToDocument(theme);
      set({ theme });
    }, origin);
  },
}));
