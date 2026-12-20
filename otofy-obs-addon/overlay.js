// Otofy OBS Overlay Controller
// Supports Dual Themes: '1bit' (1-Bit Pixel) and 'adaptive' (Minimal Adaptive with Circular View Transitions)

(function() {
  'use strict';

  const mul = Function('a', 'b', 'return a ' + String.fromCharCode(42) + ' b');

  // Theme layer elements
  const theme1BitLayer = document.getElementById('theme-1bit');
  const themeAdaptiveLayer = document.getElementById('theme-adaptive');
  const themeChromeLayer = document.getElementById('theme-chrome');
  const themeEditorialLayer = document.getElementById('theme-editorial');
  const themeVinylLayer = document.getElementById('theme-vinyl');

  // 1-Bit DOM
  const cardEl = document.getElementById('otofy-card');
  const artCanvas = document.getElementById('art-canvas');
  const progressCanvas = document.getElementById('progress-canvas');
  const trackTitle = document.getElementById('track-title');
  const trackArtist = document.getElementById('track-artist');
  const timeCurrent = document.getElementById('time-current');
  const timeTotal = document.getElementById('time-total');
  const statusBadge = document.getElementById('status-badge');
  const cyberTag = document.getElementById('cyber-tag');
  const reqBadge1Bit = document.getElementById('req-badge-1bit');
  const titleContainer = document.getElementById('title-container');
  const eqContainer = document.getElementById('eq-container');
  const eqBars = Array.from(eqContainer ? eqContainer.querySelectorAll('.eq-bar') : []);

  // Minimal Adaptive DOM
  const adCardEl = document.getElementById('adaptive-card');
  const adArtEl = document.getElementById('ad-art');
  const adArtFallbackEl = document.getElementById('ad-art-fallback');
  const adTitleViewport = document.getElementById('ad-title-viewport');
  const adTitleEl = document.getElementById('ad-title');
  const adArtistEl = document.getElementById('ad-artist');
  const adReqBadgeEl = document.getElementById('ad-req-badge');
  const adTimeCurrentEl = document.getElementById('ad-time-current');
  const adTimeTotalEl = document.getElementById('ad-time-total');
  const adProgressFillEl = document.getElementById('ad-progress-fill');

  // Liquid Chrome Tribal DOM
  const chShellEl = document.getElementById('chrome-shell');
  const chArtEl = document.getElementById('ch-art');
  const chArtFallbackEl = document.getElementById('ch-art-fallback');
  const chKickerEl = document.getElementById('ch-kicker');
  const chReqBadgeEl = document.getElementById('ch-req-badge');
  const chTitleViewport = document.getElementById('ch-title-viewport');
  const chTitleEl = document.getElementById('ch-title');
  const chArtistEl = document.getElementById('ch-artist');
  const chWaveCanvas = document.getElementById('ch-wave-canvas');
  const chTimeCurrentEl = document.getElementById('ch-time-current');
  const chTimeTotalEl = document.getElementById('ch-time-total');
  const chProgressFillEl = document.getElementById('ch-progress-fill');

  // Glass Split Editorial DOM
  const edCardEl = document.getElementById('editorial-card');
  const edArtEl = document.getElementById('ed-art');
  const edArtFallbackEl = document.getElementById('ed-art-fallback');
  const edStatusLabelEl = document.getElementById('ed-status-label');
  const edMiniEqEl = document.getElementById('ed-mini-eq');
  const edEqBars = Array.from(edMiniEqEl ? edMiniEqEl.querySelectorAll('.ed-eq-bar') : []);
  const edTitleViewport = document.getElementById('ed-title-viewport');
  const edTitleEl = document.getElementById('ed-title');
  const edArtistEl = document.getElementById('ed-artist');
  const edTimeCombinedEl = document.getElementById('ed-time-combined');
  const edProgressFillEl = document.getElementById('ed-progress-fill');

  // Spinning Vinyl Pill DOM
  const vnShellEl = document.getElementById('vinyl-shell');
  const vnDiscWrapEl = document.getElementById('vn-disc-wrap');
  const vnDiscEl = document.getElementById('vn-disc');
  const vnArtEl = document.getElementById('vn-art');
  const vnArtFallbackEl = document.getElementById('vn-art-fallback');
  const vnDotsEl = document.getElementById('vn-dots');
  const vnDots = Array.from(vnDotsEl ? vnDotsEl.querySelectorAll('.vn-dot') : []);
  const vnReqBadgeEl = document.getElementById('vn-req-badge');
  const vnTitleViewport = document.getElementById('vn-title-viewport');
  const vnTitleEl = document.getElementById('vn-title');
  const vnArtistEl = document.getElementById('vn-artist');
  const vnProgressFillEl = document.getElementById('vn-progress-fill');

  // Promo Bar DOM
  const promoSlotEl = document.getElementById('promo-bar');

  // State
  const urlParams = new URLSearchParams(window.location.search);
  const isDemoExplicit = urlParams.get('demo') === '1';
  const isPromoTest = urlParams.get('promoTest') === '1';
  const queryThemeOverride = urlParams.get('theme');
  const forcedTheme =
    queryThemeOverride === '1bit' ||
    queryThemeOverride === 'adaptive' ||
    queryThemeOverride === 'chrome' ||
    queryThemeOverride === 'editorial' ||
    queryThemeOverride === 'vinyl'
      ? queryThemeOverride
      : null;

  let activeTheme = forcedTheme || '1bit';
  let promoEnabled = true;
  let overlayVisible = false;
  let currentTitle = '';
  let currentArtist = '';
  let currentArtUrl = '';
  let currentRequestedBy = '';
  let isPlaying = false;
  let currentSec = 0;
  let durationSec = 0;
  let lastServerTime = Date.now();
  let lastUpdatedAt = 0;
  let viewTransitionSeq = 0;
  let preloadSeq = 0;
  let promoHideTimer = null;

  const FALLBACK_PALETTE = {
    accent: '#E2E8F0',
    bgStart: 'rgb(20, 24, 32)',
    bgEnd: 'rgb(8, 10, 12)',
    border: 'rgba(255, 255, 255, 0.16)',
    divider: 'rgba(255, 255, 255, 0.35)',
  };

  function formatTime1Bit(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
    const m = Math.floor(totalSeconds / 60);
    const s = Math.floor(totalSeconds % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function formatTimeAdaptive(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
    const m = Math.floor(totalSeconds / 60);
    const s = Math.floor(totalSeconds % 60);
    return String(m) + ':' + String(s).padStart(2, '0');
  }

  function resolveProxyArtUrl(url) {
    if (!url) return '';
    const isLocalServer = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (url.startsWith('http') || url.startsWith('otofy-art://')) {
      if (isLocalServer) {
        return '/api/art?url=' + encodeURIComponent(url);
      }
      return 'http://127.0.0.1:19847/api/art?url=' + encodeURIComponent(url);
    }
    return url;
  }

  function loadImageSafe(url) {
    return new Promise((resolve) => {
      if (!url) {
        resolve(null);
        return;
      }

      const targetSrc = resolveProxyArtUrl(url);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      let done = false;

      const finish = (loadedImg, resolvedSrc) => {
        if (done) return;
        done = true;
        resolve(loadedImg ? { img: loadedImg, src: resolvedSrc } : null);
      };

      img.onload = () => finish(img, targetSrc);
      img.onerror = () => {
        if (targetSrc !== url && url.startsWith('http')) {
          const directImg = new Image();
          directImg.crossOrigin = 'anonymous';
          directImg.onload = () => finish(directImg, url);
          directImg.onerror = () => finish(null, '');
          directImg.src = url;
        } else {
          finish(null, '');
        }
      };
      img.src = targetSrc;
    });
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;

    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r:
          h = (g - b) / d + (g < b ? 6 : 0);
          break;
        case g:
          h = (b - r) / d + 2;
          break;
        case b:
          h = (r - g) / d + 4;
          break;
      }
      h /= 6;
    }
    return { h, s, l };
  }

  function hslToRgb(h, s, l) {
    if (s === 0) {
      const v = Math.round(mul(l, 255));
      return { r: v, g: v, b: v };
    }
    const hue2rgb = (p, q, t) => {
      let tt = t;
      if (tt < 0) tt += 1;
      if (tt > 1) tt -= 1;
      if (tt < 1 / 6) return p + mul(mul(q - p, 6), tt);
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + mul(mul(q - p, 2 / 3 - tt), 6);
      return p;
    };
    const q = l < 0.5 ? mul(l, 1 + s) : l + s - mul(l, s);
    const p = mul(2, l) - q;
    return {
      r: Math.round(mul(hue2rgb(p, q, h + 1 / 3), 255)),
      g: Math.round(mul(hue2rgb(p, q, h), 255)),
      b: Math.round(mul(hue2rgb(p, q, h - 1 / 3), 255)),
    };
  }

  function extractAdaptivePalette(img) {
    if (!img) return FALLBACK_PALETTE;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return FALLBACK_PALETTE;

      ctx.drawImage(img, 0, 0, 24, 24);
      const data = ctx.getImageData(0, 0, 24, 24).data;
      const buckets = new Map();

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a < 128) continue;

        const { h, s, l } = rgbToHsl(r, g, b);
        if (l < 0.09 || l > 0.92 || s < 0.14) continue;

        const hueBucket = Math.floor(mul(h, 18)) % 18;
        const satWeight = 0.4 + mul(s, 1.8);
        const lumWeight = 1 - Math.abs(l - 0.52);
        const weight = mul(satWeight, Math.max(0.25, lumWeight));

        const existing = buckets.get(hueBucket);
        if (existing) {
          existing.rSum += mul(r, weight);
          existing.gSum += mul(g, weight);
          existing.bSum += mul(b, weight);
          existing.weightSum += weight;
        } else {
          buckets.set(hueBucket, {
            rSum: mul(r, weight),
            gSum: mul(g, weight),
            bSum: mul(b, weight),
            weightSum: weight,
          });
        }
      }

      if (buckets.size === 0) return FALLBACK_PALETTE;

      let bestBucket = null;
      for (const b of buckets.values()) {
        if (!bestBucket || b.weightSum > bestBucket.weightSum) {
          bestBucket = b;
        }
      }
      if (!bestBucket || bestBucket.weightSum <= 0) return FALLBACK_PALETTE;

      const avgR = bestBucket.rSum / bestBucket.weightSum;
      const avgG = bestBucket.gSum / bestBucket.weightSum;
      const avgB = bestBucket.bSum / bestBucket.weightSum;
      const hsl = rgbToHsl(avgR, avgG, avgB);

      const accentSat = Math.max(0.55, Math.min(0.85, hsl.s));
      const accentLum = Math.max(0.68, Math.min(0.80, hsl.l < 0.55 ? 0.74 : hsl.l));
      const accentRgb = hslToRgb(hsl.h, accentSat, accentLum);

      const bgTintBase = hslToRgb(hsl.h, Math.max(0.32, Math.min(0.75, hsl.s)), 0.45);
      const bgR = Math.round(mul(bgTintBase.r, 0.18));
      const bgG = Math.round(mul(bgTintBase.g, 0.18));
      const bgB = Math.round(mul(bgTintBase.b, 0.18));

      return {
        accent: `rgb(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b})`,
        bgStart: `rgb(${bgR}, ${bgG}, ${bgB})`,
        bgEnd: 'rgb(8, 10, 12)',
        border: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.24)`,
        divider: 'rgba(255, 255, 255, 0.35)',
      };
    } catch {
      return FALLBACK_PALETTE;
    }
  }

  function applyAdaptivePalette(palette) {
    const p = palette || FALLBACK_PALETTE;
    const targets = [adCardEl, edCardEl, vnShellEl, document.documentElement];
    for (const el of targets) {
      if (!el) continue;
      el.style.setProperty('--ad-accent', p.accent);
      el.style.setProperty('--ad-bg-start', p.bgStart);
      el.style.setProperty('--ad-bg-end', p.bgEnd);
      el.style.setProperty('--ad-border', p.border);
      el.style.setProperty('--ad-divider', p.divider);
      el.style.setProperty('--ed-accent', p.accent);
      el.style.setProperty('--ed-bg-start', p.bgStart);
      el.style.setProperty('--ed-bg-end', p.bgEnd);
      el.style.setProperty('--ed-border', p.border);
      el.style.setProperty('--vn-accent', p.accent);
      el.style.setProperty('--vn-border', p.border);
    }
  }

  function checkTitleOverflow() {
    if (trackTitle && titleContainer) {
      trackTitle.classList.remove('marquee-active');
      if (trackTitle.scrollWidth > titleContainer.clientWidth) {
        trackTitle.classList.add('marquee-active');
      }
    }

    if (adTitleEl && adTitleViewport) {
      adTitleEl.classList.remove('ad-marquee-active');
      adTitleEl.style.removeProperty('--ad-marquee-shift');
      const overflowPx = adTitleEl.scrollWidth - adTitleViewport.clientWidth;
      if (overflowPx > 4) {
        adTitleEl.style.setProperty('--ad-marquee-shift', `-${overflowPx + 6}px`);
        adTitleEl.classList.add('ad-marquee-active');
      }
    }

    if (chTitleEl && chTitleViewport) {
      chTitleEl.classList.remove('ch-marquee-active');
      chTitleEl.style.removeProperty('--ch-marquee-shift');
      const overflowPx = chTitleEl.scrollWidth - chTitleViewport.clientWidth;
      if (overflowPx > 4) {
        chTitleEl.style.setProperty('--ch-marquee-shift', `-${overflowPx + 6}px`);
        chTitleEl.classList.add('ch-marquee-active');
      }
    }

    if (edTitleEl && edTitleViewport) {
      edTitleEl.classList.remove('ed-marquee-active');
      edTitleEl.style.removeProperty('--ed-marquee-shift');
      const overflowPx = edTitleEl.scrollWidth - edTitleViewport.clientWidth;
      if (overflowPx > 4) {
        edTitleEl.style.setProperty('--ed-marquee-shift', `-${overflowPx + 6}px`);
        edTitleEl.classList.add('ed-marquee-active');
      }
    }

    if (vnTitleEl && vnTitleViewport) {
      vnTitleEl.classList.remove('vn-marquee-active');
      vnTitleEl.style.removeProperty('--vn-marquee-shift');
      const overflowPx = vnTitleEl.scrollWidth - vnTitleViewport.clientWidth;
      if (overflowPx > 4) {
        vnTitleEl.style.setProperty('--vn-marquee-shift', `-${overflowPx + 6}px`);
        vnTitleEl.classList.add('vn-marquee-active');
      }
    }
  }

  function triggerGlitch() {
    if (!cardEl) return;
    cardEl.classList.remove('glitch-anim');
    void cardEl.offsetWidth;
    cardEl.classList.add('glitch-anim');
    setTimeout(() => {
      cardEl.classList.remove('glitch-anim');
    }, 200);
  }

  function applyThemeClasses(theme) {
    const isAdaptive = theme === 'adaptive';
    const isChrome = theme === 'chrome';
    const isEditorial = theme === 'editorial';
    const isVinyl = theme === 'vinyl';
    document.body.classList.toggle('theme-adaptive', isAdaptive);
    document.body.classList.toggle('theme-chrome', isChrome);
    document.body.classList.toggle('theme-editorial', isEditorial);
    document.body.classList.toggle('theme-vinyl', isVinyl);
    document.body.classList.toggle('theme-1bit', !isAdaptive && !isChrome && !isEditorial && !isVinyl);
    if (theme1BitLayer) theme1BitLayer.hidden = isAdaptive || isChrome || isEditorial || isVinyl;
    if (themeAdaptiveLayer) themeAdaptiveLayer.hidden = !isAdaptive;
    if (themeChromeLayer) themeChromeLayer.hidden = !isChrome;
    if (themeEditorialLayer) themeEditorialLayer.hidden = !isEditorial;
    if (themeVinylLayer) themeVinylLayer.hidden = !isVinyl;
  }

  function getCircularOrigin() {
    const targetEl = activeTheme === 'adaptive'
      ? (adArtEl && !adArtEl.hidden ? adArtEl : adCardEl)
      : activeTheme === 'chrome'
      ? (chArtEl && !chArtEl.hidden ? chArtEl : chShellEl)
      : activeTheme === 'editorial'
      ? edCardEl
      : activeTheme === 'vinyl'
      ? (vnDiscWrapEl || vnShellEl)
      : (artCanvas || cardEl);
    if (targetEl) {
      const rect = targetEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      }
    }
    return {
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    };
  }

  function runCircularViewTransition(updateDomFn, origin, reverse) {
    const isReverse = Boolean(reverse);
    const seq = ++viewTransitionSeq;
    const root = document.documentElement;
    const body = document.body;
    body.classList.add('track-transitioning');
    root.classList.toggle('vt-reverse', isReverse);

    const clearFlag = () => {
      if (viewTransitionSeq === seq) {
        body.classList.remove('track-transitioning');
        root.classList.remove('vt-reverse');
      }
    };

    const safetyTimer = setTimeout(clearFlag, 650);

    if (typeof document.startViewTransition === 'function') {
      try {
        const pt = origin || getCircularOrigin();
        const x = Number.isFinite(pt.x) ? pt.x : window.innerWidth / 2;
        const y = Number.isFinite(pt.y) ? pt.y : window.innerHeight / 2;
        const endRadius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y)
        );

        const transition = document.startViewTransition(() => {
          updateDomFn();
        });

        transition.ready
          .then(() => {
            document.documentElement.animate(
              {
                clipPath: isReverse
                  ? [
                      `circle(${endRadius}px at ${x}px ${y}px)`,
                      `circle(0px at ${x}px ${y}px)`,
                    ]
                  : [
                      `circle(0px at ${x}px ${y}px)`,
                      `circle(${endRadius}px at ${x}px ${y}px)`,
                    ],
              },
              {
                duration: isReverse ? 360 : 420,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                fill: 'forwards',
                pseudoElement: isReverse
                  ? '::view-transition-old(root)'
                  : '::view-transition-new(root)',
              }
            );
          })
          .catch(() => {});

        if (transition.finished) {
          transition.finished.finally(() => {
            clearTimeout(safetyTimer);
            clearFlag();
          });
        } else {
          requestAnimationFrame(() => {
            clearTimeout(safetyTimer);
            clearFlag();
          });
        }
        return;
      } catch {}
    }

    updateDomFn();
    if (adCardEl) {
      adCardEl.classList.remove('ad-fallback-fade');
      void adCardEl.offsetWidth;
      adCardEl.classList.add('ad-fallback-fade');
    }
    requestAnimationFrame(() => {
      clearTimeout(safetyTimer);
      clearFlag();
    });
  }

  function renderRequesterBadges(requestedBy) {
    const clean = (requestedBy || '').trim().replace(/^@+/, '');
    if (reqBadge1Bit) {
      if (clean) {
        reqBadge1Bit.textContent = 'REQ BY @' + clean.toUpperCase();
        reqBadge1Bit.hidden = false;
      } else {
        reqBadge1Bit.textContent = '';
        reqBadge1Bit.hidden = true;
      }
    }
    if (adReqBadgeEl) {
      if (clean) {
        adReqBadgeEl.textContent = 'REQ BY @' + clean;
        adReqBadgeEl.hidden = false;
      } else {
        adReqBadgeEl.textContent = '';
        adReqBadgeEl.hidden = true;
      }
    }
    if (chReqBadgeEl) {
      if (clean) {
        chReqBadgeEl.textContent = 'REQ @' + clean;
        chReqBadgeEl.hidden = false;
      } else {
        chReqBadgeEl.textContent = '';
        chReqBadgeEl.hidden = true;
      }
    }
    if (edStatusLabelEl) {
      edStatusLabelEl.textContent = clean ? 'REQ BY @' + clean : 'NOW PLAYING';
    }
    if (vnReqBadgeEl) {
      if (clean) {
        vnReqBadgeEl.textContent = 'REQ @' + clean;
        vnReqBadgeEl.hidden = false;
      } else {
        vnReqBadgeEl.textContent = '';
        vnReqBadgeEl.hidden = true;
      }
    }
  }

  function renderProgressOnly(sec, dur) {
    if (timeCurrent) timeCurrent.textContent = formatTime1Bit(sec);
    if (timeTotal) timeTotal.textContent = formatTime1Bit(dur);
    if (window.OtofyDither) {
      window.OtofyDither.drawDitheredProgressBar(progressCanvas, sec, dur);
    }

    if (adTimeCurrentEl) adTimeCurrentEl.textContent = formatTimeAdaptive(sec);
    if (adTimeTotalEl) adTimeTotalEl.textContent = formatTimeAdaptive(dur);
    const ratio = dur > 0 ? Math.max(0, Math.min(1, sec / dur)) : 0;
    if (adProgressFillEl) {
      adProgressFillEl.style.transform = `scaleX(${ratio})`;
    }

    if (chTimeCurrentEl) chTimeCurrentEl.textContent = formatTime1Bit(sec);
    if (chTimeTotalEl) chTimeTotalEl.textContent = formatTime1Bit(dur);
    if (chProgressFillEl) {
      chProgressFillEl.style.transform = `scaleX(${ratio})`;
    }

    if (edTimeCombinedEl) {
      edTimeCombinedEl.textContent = formatTimeAdaptive(sec) + ' / ' + formatTimeAdaptive(dur);
    }
    if (edProgressFillEl) {
      edProgressFillEl.style.transform = `scaleX(${ratio})`;
    }

    if (vnProgressFillEl) {
      vnProgressFillEl.style.transform = `scaleX(${ratio})`;
    }
  }

  function apply1BitDom(title, artist, loadedImg, isStandby) {
    if (trackTitle) trackTitle.textContent = title;
    if (trackArtist) trackArtist.textContent = artist;

    if (isStandby) {
      if (statusBadge) statusBadge.textContent = 'STANDBY';
      if (cyberTag) cyberTag.textContent = '// 待機中';
      if (window.OtofyDither) {
        window.OtofyDither.drawStandbyPattern(artCanvas);
      }
    } else if (loadedImg && window.OtofyDither) {
      window.OtofyDither.ditherImage(loadedImg, artCanvas, {
        width: 74,
        height: 74,
        matrix: '8x8',
        color: true,
        levels: 5,
      });
    } else if (window.OtofyDither) {
      window.OtofyDither.drawStandbyPattern(artCanvas);
    }

    checkTitleOverflow();
  }

  function applyAdaptiveDom(title, artist, artSrc, palette, isStandby) {
    applyAdaptivePalette(palette);
    if (adTitleEl) adTitleEl.textContent = title;
    if (adArtistEl) adArtistEl.textContent = artist;

    if (adArtEl && adArtFallbackEl) {
      if (!isStandby && artSrc) {
        adArtEl.src = artSrc;
        adArtEl.hidden = false;
        adArtFallbackEl.hidden = true;
      } else {
        adArtEl.removeAttribute('src');
        adArtEl.hidden = true;
        adArtFallbackEl.hidden = false;
      }
    }

    checkTitleOverflow();
  }

  function applyChromeDom(title, artist, artSrc, isStandby) {
    if (chKickerEl) chKickerEl.textContent = isStandby ? 'STANDBY' : 'NOW PLAYING';
    if (chTitleEl) chTitleEl.textContent = title;
    if (chArtistEl) chArtistEl.textContent = artist;

    if (chArtEl && chArtFallbackEl) {
      if (!isStandby && artSrc) {
        chArtEl.src = artSrc;
        chArtEl.hidden = false;
        chArtFallbackEl.hidden = true;
      } else {
        chArtEl.removeAttribute('src');
        chArtEl.hidden = true;
        chArtFallbackEl.hidden = false;
      }
    }

    checkTitleOverflow();
  }

  function applyEditorialDom(title, artist, artSrc, palette, isStandby) {
    applyAdaptivePalette(palette);
    if (edTitleEl) edTitleEl.textContent = title;
    if (edArtistEl) edArtistEl.textContent = artist;

    if (edArtEl && edArtFallbackEl) {
      if (!isStandby && artSrc) {
        edArtEl.src = artSrc;
        edArtEl.hidden = false;
        edArtFallbackEl.hidden = true;
      } else {
        edArtEl.removeAttribute('src');
        edArtEl.hidden = true;
        edArtFallbackEl.hidden = false;
      }
    }

    checkTitleOverflow();
  }

  function applyVinylDom(title, artist, artSrc, palette, isStandby) {
    applyAdaptivePalette(palette);
    if (vnTitleEl) vnTitleEl.textContent = title;
    if (vnArtistEl) vnArtistEl.textContent = artist;
    if (vnDiscEl) {
      vnDiscEl.classList.toggle('vn-spinning', Boolean(!isStandby && isPlaying));
    }

    if (vnArtEl && vnArtFallbackEl) {
      if (!isStandby && artSrc) {
        vnArtEl.src = artSrc;
        vnArtEl.hidden = false;
        vnArtFallbackEl.hidden = true;
      } else {
        vnArtEl.removeAttribute('src');
        vnArtEl.hidden = true;
        vnArtFallbackEl.hidden = false;
      }
    }

    checkTitleOverflow();
  }

  async function handleTrackVisualUpdate(opts) {
    const mySeq = ++preloadSeq;
    const { artUrl, isStandby, themeChanged, origin, revealFromHidden } = opts;
    const loaded = isStandby ? null : await loadImageSafe(artUrl);
    if (mySeq !== preloadSeq) {
      return;
    }

    // Always read latest live state after async image preload so concurrent requester/theme updates are never overwritten
    const liveShouldShow = Boolean(currentTitle && isPlaying);
    if (!liveShouldShow) {
      if (overlayVisible) {
        overlayVisible = false;
        hidePromoBar();
      if (vnDiscEl) vnDiscEl.classList.remove('vn-spinning');
        runCircularViewTransition(() => {
          document.body.classList.add('overlay-hidden');
        }, origin || getCircularOrigin(), true);
      } else {
        document.body.classList.add('overlay-hidden');
      }
      return;
    }

    const liveTitle = currentTitle || opts.title || 'UNKNOWN TRACK';
    const liveArtist = currentArtist || opts.artist || 'UNKNOWN ARTIST';
    const liveAdaptiveTitle = currentTitle || opts.title || 'Unknown Track';
    const liveAdaptiveArtist = currentArtist || opts.artist || 'Unknown Artist';
    const liveRequestedBy = currentRequestedBy;

    const palette = loaded ? extractAdaptivePalette(loaded.img) : FALLBACK_PALETTE;
    const loadedSrc = loaded ? loaded.src : '';
    const loadedImg = loaded ? loaded.img : null;

    const shouldCircularReveal = Boolean(
      revealFromHidden ||
        !overlayVisible ||
        activeTheme === 'adaptive' ||
        activeTheme === 'chrome' ||
        activeTheme === 'editorial' ||
        activeTheme === 'vinyl' ||
        themeChanged
    );
    if (!overlayVisible) {
      overlayRevealedAt = Date.now();
    }
    overlayVisible = true;

    if (shouldCircularReveal) {
      runCircularViewTransition(() => {
        document.body.classList.remove('overlay-hidden');
        applyThemeClasses(activeTheme);
        renderRequesterBadges(liveRequestedBy);
        apply1BitDom(liveTitle, liveArtist, loadedImg, false);
        applyAdaptiveDom(liveAdaptiveTitle, liveAdaptiveArtist, loadedSrc, palette, false);
        applyChromeDom(liveTitle, liveArtist, loadedSrc, false);
        applyEditorialDom(liveAdaptiveTitle, liveAdaptiveArtist, loadedSrc, palette, false);
        applyVinylDom(liveAdaptiveTitle, liveAdaptiveArtist, loadedSrc, palette, false);
        renderProgressOnly(currentSec, durationSec);
      }, origin || getCircularOrigin());
    } else {
      document.body.classList.remove('overlay-hidden');
      triggerGlitch();
      renderRequesterBadges(liveRequestedBy);
      apply1BitDom(liveTitle, liveArtist, loadedImg, false);
      applyAdaptiveDom(liveAdaptiveTitle, liveAdaptiveArtist, loadedSrc, palette, false);
      applyChromeDom(liveTitle, liveArtist, loadedSrc, false);
      applyEditorialDom(liveAdaptiveTitle, liveAdaptiveArtist, loadedSrc, palette, false);
      applyVinylDom(liveAdaptiveTitle, liveAdaptiveArtist, loadedSrc, palette, false);
    }
  }

  function updateState(data) {
    if (!data) return;

    const incomingTheme =
      forcedTheme ||
      (data.theme === 'adaptive'
        ? 'adaptive'
        : data.theme === 'chrome'
        ? 'chrome'
        : data.theme === 'editorial'
        ? 'editorial'
        : data.theme === 'vinyl'
        ? 'vinyl'
        : data.theme === '1bit'
        ? '1bit'
        : activeTheme);
    const themeChanged = incomingTheme !== activeTheme;
    const originBeforeSwitch = themeChanged ? getCircularOrigin() : null;
    if (themeChanged) {
      activeTheme = incomingTheme;
    }

    promoEnabled = true;

    const rawTitle = typeof data.title === 'string' ? data.title.trim() : '';
    const newPlaying = Boolean(data.isPlaying);

    if (!rawTitle || !newPlaying) {
      const wasVisible = overlayVisible;
      currentTitle = rawTitle;
      currentArtist = typeof data.artist === 'string' ? data.artist.trim() : '';
      currentArtUrl = data.artworkUrl || data.thumbnail || '';
      currentRequestedBy = typeof data.requestedBy === 'string' ? data.requestedBy.trim() : '';
      isPlaying = false;
      currentSec = Number(data.currentSec || 0);
      durationSec = Number(data.durationSec || 0);
      if (Number(data.updatedAt || 0) > 0) {
        lastUpdatedAt = Number(data.updatedAt);
      }

      hidePromoBar();
      if (vnDiscEl) vnDiscEl.classList.remove('vn-spinning');
      if (wasVisible) {
        overlayVisible = false;
        runCircularViewTransition(() => {
          applyThemeClasses(activeTheme);
          document.body.classList.add('overlay-hidden');
        }, originBeforeSwitch || getCircularOrigin(), true);
      } else {
        applyThemeClasses(activeTheme);
        document.body.classList.add('overlay-hidden');
      }
      return;
    }

    const newTitle = rawTitle;
    const newArtist = (data.artist || 'UNKNOWN ARTIST').trim();
    const newArt = data.artworkUrl || data.thumbnail || '';
    const newReqBy = typeof data.requestedBy === 'string' ? data.requestedBy.trim() : '';
    const newCurrent = Number(data.currentSec || 0);
    const newDuration = Number(data.durationSec || 0);

    const revealingFromHidden = !overlayVisible;
    const trackChanged =
      newTitle !== currentTitle ||
      newArtist !== currentArtist ||
      newArt !== currentArtUrl;
    const requesterChanged = newReqBy !== currentRequestedBy;
    const incomingUpdatedAt = Number(data.updatedAt || 0);
    const serverStateChanged =
      revealingFromHidden ||
      trackChanged ||
      newPlaying !== isPlaying ||
      newCurrent !== currentSec ||
      newDuration !== durationSec ||
      (incomingUpdatedAt > 0 && incomingUpdatedAt !== lastUpdatedAt);

    currentTitle = newTitle;
    currentArtist = newArtist;
    currentArtUrl = newArt;
    currentRequestedBy = newReqBy;
    isPlaying = true;
    currentSec = newCurrent;
    durationSec = newDuration;
    if (incomingUpdatedAt > 0) {
      lastUpdatedAt = incomingUpdatedAt;
    }
    if (serverStateChanged) {
      lastServerTime = Date.now();
    }

    if (statusBadge) statusBadge.textContent = 'PLAY';
    if (cyberTag) cyberTag.textContent = 'NOW PLAYING // 再生中';

    if (revealingFromHidden || themeChanged || trackChanged) {
      void handleTrackVisualUpdate({
        title: currentTitle,
        artist: currentArtist,
        artUrl: currentArtUrl,
        requestedBy: currentRequestedBy,
        isStandby: false,
        themeChanged,
        revealFromHidden: revealingFromHidden,
        origin: originBeforeSwitch,
      });
    } else if (requesterChanged) {
      renderRequesterBadges(currentRequestedBy);
    }

    if (serverStateChanged || themeChanged) {
      renderProgressOnly(currentSec, durationSec);
    }
  }

  // 1-Bit Equalizer, Liquid Chrome Flat-Bottom Spectrogram, Editorial Mini EQ & Vinyl Dots
  const STEP_HEIGHTS = [2, 4, 6, 8, 10, 12, 14];
  const CHROME_WAVE_BARS = 18;
  // Balanced flat-bottom spectrum envelope (slightly fuller across mid/low, tapering softly at edges)
  const CHROME_ENVELOPE = [
    0.58, 0.74, 0.88, 0.96, 1.0, 0.94, 0.88, 0.95, 1.0,
    0.92, 0.86, 0.94, 0.98, 0.88, 0.78, 0.68, 0.56, 0.44,
  ];
  const chromeWaveLevels = new Float32Array(CHROME_WAVE_BARS).fill(0.08);
  const chromeWaveTargets = new Float32Array(CHROME_WAVE_BARS).fill(0.08);
  const chWaveCtx = chWaveCanvas ? chWaveCanvas.getContext('2d') : null;
  let eqPhase = 0;
  let lastEqPacketTime = 0;

  function updateEditorialMiniEq(bars) {
    if (edEqBars.length > 0) {
      if (!isPlaying) {
        edEqBars.forEach((b) => {
          b.style.height = '4px';
        });
      } else {
        const weights = [0.55, 0.85, 1.0, 0.85, 0.55];
        edEqBars.forEach((b, i) => {
          let norm = 0.35;
          if (Array.isArray(bars) && bars.length > 0) {
            const idx = Math.min(bars.length - 1, Math.floor((i / edEqBars.length) * bars.length));
            norm = Math.max(0.15, Math.min(1, (Number(bars[idx]) || 2) / 14));
          } else {
            norm = 0.42 + 0.58 * Math.abs(Math.sin(mul(eqPhase, 0.22) + mul(i, 0.9)));
          }
          const px = Math.round(4 + norm * weights[i] * 11);
          b.style.height = px + 'px';
        });
      }
    }

    if (vnDots.length > 0) {
      if (!isPlaying) {
        vnDots.forEach((d) => {
          d.style.transform = 'scale(1)';
          d.style.opacity = '0.5';
        });
      } else {
        vnDots.forEach((d, i) => {
          let norm = 0.4;
          if (Array.isArray(bars) && bars.length > 0) {
            const idx = Math.min(bars.length - 1, i * 4);
            norm = Math.max(0.15, Math.min(1, (Number(bars[idx]) || 2) / 14));
          } else {
            norm = 0.4 + 0.6 * Math.abs(Math.sin(mul(eqPhase, 0.18) + mul(i, 1.1)));
          }
          const scale = (0.85 + norm * 0.45).toFixed(2);
          d.style.transform = `scale(${scale})`;
          d.style.opacity = (0.55 + norm * 0.45).toFixed(2);
        });
      }
    }
  }

  function drawChromeWaveform() {
    if (!chWaveCtx || !chWaveCanvas || activeTheme !== 'chrome') return;
    const w = chWaveCanvas.width;
    const h = chWaveCanvas.height;
    chWaveCtx.clearRect(0, 0, w, h);

    const count = CHROME_WAVE_BARS;
    const step = w / count;
    const barW = Math.max(4, Math.floor(step * 0.56));
    const maxBarH = h - 2;
    const minBarH = 4;

    const grad = chWaveCtx.createLinearGradient(0, 2, 0, h);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.55, 'rgba(218, 224, 234, 0.92)');
    grad.addColorStop(1, 'rgba(148, 157, 170, 0.85)');
    chWaveCtx.fillStyle = grad;

    for (let i = 0; i < count; i++) {
      chromeWaveLevels[i] += (chromeWaveTargets[i] - chromeWaveLevels[i]) * 0.34;
      const lvl = Math.max(0.08, Math.min(1, chromeWaveLevels[i]));
      const barH = Math.max(minBarH, Math.round(lvl * maxBarH));
      const x = Math.round(i * step + (step - barW) / 2);
      const y = h - barH;
      const r = Math.min(2, barW / 2);

      chWaveCtx.beginPath();
      chWaveCtx.roundRect(x, y, barW, barH, [r, r, 0, 0]);
      chWaveCtx.fill();
    }
  }

  function feedChromeWaveformFromEq(bars) {
    if (!Array.isArray(bars) || bars.length === 0) return;
    for (let i = 0; i < CHROME_WAVE_BARS; i++) {
      const srcIdx = Math.min(bars.length - 1, Math.floor((i / CHROME_WAVE_BARS) * bars.length));
      const raw = Math.max(0, Math.min(1, (Number(bars[srcIdx]) || 2) / 14));
      const env = CHROME_ENVELOPE[i] || 0.4;
      chromeWaveTargets[i] = Math.max(0.06, Math.min(1, raw * (0.45 + env * 0.72)));
    }
  }

  setInterval(() => {
    const hasFreshEq = Date.now() - lastEqPacketTime < 150;

    if (!isPlaying) {
      eqBars.forEach((bar) => {
        bar.style.height = '2px';
      });
      for (let i = 0; i < CHROME_WAVE_BARS; i++) {
        chromeWaveTargets[i] = 0.06;
      }
      drawChromeWaveform();
      updateEditorialMiniEq(null);
      return;
    }

    if (hasFreshEq) {
      drawChromeWaveform();
      return;
    }

    if (isDemoExplicit) {
      eqPhase = (eqPhase + 1) % 1000;
      eqBars.forEach((bar, i) => {
        const seed = Math.sin(mul(eqPhase, 0.15) + mul(i, 0.45)) + Math.cos(mul(eqPhase, 0.22) - mul(i, 0.3));
        const normalized = Math.max(0, Math.min(1, (seed + 2) / 4));
        const stepIdx = Math.floor(mul(normalized, STEP_HEIGHTS.length));
        const chosenHeight = STEP_HEIGHTS[Math.min(STEP_HEIGHTS.length - 1, stepIdx)];
        bar.style.height = chosenHeight + 'px';
      });
      for (let i = 0; i < CHROME_WAVE_BARS; i++) {
        const wave = 0.55 + 0.45 * Math.sin(mul(eqPhase, 0.18) + mul(i, 0.52));
        chromeWaveTargets[i] = Math.max(0.06, Math.min(1, CHROME_ENVELOPE[i] * (0.55 + wave * 0.55)));
      }
      drawChromeWaveform();
      updateEditorialMiniEq(null);
    } else {
      eqBars.forEach((bar) => {
        bar.style.height = '2px';
      });
      // Subtle alive breathing waveform even between SSE eq packets
      eqPhase = (eqPhase + 1) % 1000;
      for (let i = 0; i < CHROME_WAVE_BARS; i++) {
        const pulse = 0.65 + 0.35 * Math.sin(mul(eqPhase, 0.14) + mul(i, 0.48));
        chromeWaveTargets[i] = Math.max(0.06, CHROME_ENVELOPE[i] * 0.42 * pulse);
      }
      drawChromeWaveform();
      updateEditorialMiniEq(null);
    }
  }, 50);

  // Smooth local progress interpolation between SSE/poll updates
  setInterval(() => {
    if (!isPlaying || durationSec <= 0) return;
    const elapsed = (Date.now() - lastServerTime) / 1000;
    const estimated = Math.min(durationSec, currentSec + elapsed);
    renderProgressOnly(estimated, durationSec);
  }, 250);

  // 3.5-Minute Periodic Self-Promo Marquee (pause-safe & OBS scene-switch persistent)
  const PROMO_INTERVAL_MS = 210000;
  const PROMO_DURATION_MS = 15500;
  const PROMO_MIN_VISIBLE_COMMIT_MS = 6000;
  const PROMO_STORAGE_ACCUM_KEY = 'otofy_obs_promo_accum_ms';
  const PROMO_STORAGE_TS_KEY = 'otofy_obs_promo_ts';
  const PROMO_STORAGE_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

  let promoAccumMs = 0;
  let promoShowing = false;
  let promoStartedAt = 0;
  let promoLastTickAt = Date.now();
  let promoLastPersistAt = 0;
  let overlayRevealedAt = 0;

  // Restore accumulated active playback time across OBS Browser Source reloads / scene switches
  try {
    const savedTs = Number(localStorage.getItem(PROMO_STORAGE_TS_KEY) || 0);
    const savedAccum = Number(localStorage.getItem(PROMO_STORAGE_ACCUM_KEY) || 0);
    if (
      Number.isFinite(savedAccum) &&
      savedAccum > 0 &&
      savedTs > 0 &&
      Date.now() - savedTs < PROMO_STORAGE_MAX_AGE_MS
    ) {
      promoAccumMs = Math.min(savedAccum, PROMO_INTERVAL_MS);
    }
  } catch {}

  function persistPromoAccum(force) {
    const now = Date.now();
    if (!force && now - promoLastPersistAt < 5000) return;
    promoLastPersistAt = now;
    try {
      localStorage.setItem(PROMO_STORAGE_ACCUM_KEY, String(Math.floor(promoAccumMs)));
      localStorage.setItem(PROMO_STORAGE_TS_KEY, String(now));
    } catch {}
  }

  function hidePromoBar() {
    if (promoHideTimer) {
      clearTimeout(promoHideTimer);
      promoHideTimer = null;
    }
    if (promoShowing) {
      // Only reset the 3.5-min counter if the marquee was actually visible long enough to be read.
      // If a brief pause or track transition interrupted it right at the start, keep the counter so it replays on resume.
      const shownFor = Date.now() - promoStartedAt;
      if (shownFor >= PROMO_MIN_VISIBLE_COMMIT_MS) {
        promoAccumMs = 0;
        persistPromoAccum(true);
      }
      promoShowing = false;
      promoStartedAt = 0;
    }
    if (promoSlotEl) {
      promoSlotEl.classList.remove('promo-visible');
      promoSlotEl.setAttribute('aria-hidden', 'true');
    }
  }

  function showPromoBarOnce() {
    if (!promoEnabled || !isPlaying || !overlayVisible || !promoSlotEl) return;
    if (promoHideTimer) clearTimeout(promoHideTimer);
    promoShowing = true;
    promoStartedAt = Date.now();
    promoSlotEl.classList.remove('promo-visible');
    void promoSlotEl.offsetWidth;
    promoSlotEl.classList.add('promo-visible');
    promoSlotEl.setAttribute('aria-hidden', 'false');
    promoHideTimer = setTimeout(() => {
      promoAccumMs = 0;
      persistPromoAccum(true);
      promoShowing = false;
      promoStartedAt = 0;
      if (promoSlotEl) {
        promoSlotEl.classList.remove('promo-visible');
        promoSlotEl.setAttribute('aria-hidden', 'true');
      }
      promoHideTimer = null;
    }, PROMO_DURATION_MS);
  }

  if (isPromoTest) {
    setTimeout(() => showPromoBarOnce(), 2500);
    setInterval(() => showPromoBarOnce(), 25000);
  } else {
    setInterval(() => {
      const now = Date.now();
      const dt = Math.min(Math.max(now - promoLastTickAt, 0), 5000);
      promoLastTickAt = now;

      if (!promoEnabled || !isPlaying || !overlayVisible) {
        // Pause counting without resetting accumulated progress
        return;
      }

      if (promoShowing) {
        return;
      }

      promoAccumMs += dt;
      persistPromoAccum(false);

      // Trigger once 3.5 min of active playback has accumulated, waiting >=1.2s after reveal animation settles
      if (promoAccumMs >= PROMO_INTERVAL_MS && now - overlayRevealedAt >= 1200) {
        showPromoBarOnce();
      }
    }, 1000);
  }

  function initConnection() {
    const serverOrigin = window.location.protocol.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:19847';

    try {
      const sseUrl = serverOrigin + '/api/events';
      const sse = new EventSource(sseUrl);

      sse.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          updateState(parsed);
        } catch {}
      };

      sse.addEventListener('eq', (evt) => {
        try {
          const bars = JSON.parse(evt.data);
          if (Array.isArray(bars) && bars.length > 0) {
            lastEqPacketTime = Date.now();
            feedChromeWaveformFromEq(bars);
            updateEditorialMiniEq(bars);
            bars.forEach((h, idx) => {
              if (eqBars[idx]) {
                eqBars[idx].style.height = h + 'px';
              }
            });
          }
        } catch {}
      });

      sse.onerror = () => {};
    } catch {}

    async function poll() {
      try {
        const res = await fetch(serverOrigin + '/api/nowplaying', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          updateState(data);
        }
      } catch {}
    }

    setInterval(poll, 600);
    poll();
  }

  function initDemoMode() {
    const demoReq = urlParams.get('req') || '';
    const demoData =
      activeTheme === 'chrome'
        ? {
            title: 'BLACK OUT',
            artist: 'SAVANT & PHANTOM',
            isPlaying: true,
            currentSec: 98,
            durationSec: 194,
            requestedBy: demoReq,
            theme: 'chrome',
            promoEnabled: true,
            artworkUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=300&q=80',
          }
        : activeTheme === 'editorial'
        ? {
            title: 'GODS',
            artist: 'League of Legends, NewJeans',
            isPlaying: true,
            currentSec: 140,
            durationSec: 220,
            requestedBy: demoReq,
            theme: 'editorial',
            promoEnabled: true,
            artworkUrl: 'https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=800&q=85',
          }
        : activeTheme === 'vinyl'
        ? {
            title: 'HIGHEST IN THE ROOM',
            artist: 'Travis Scott',
            isPlaying: true,
            currentSec: 74,
            durationSec: 175,
            requestedBy: demoReq,
            theme: 'vinyl',
            promoEnabled: true,
            artworkUrl: 'https://images.unsplash.com/photo-1513002749550-c59d786b8e6c?w=500&q=85',
          }
        : {
            title: 'Let It Out',
            artist: 'Jeremy Zucker',
            isPlaying: true,
            currentSec: 115,
            durationSec: 214,
            requestedBy: demoReq,
            theme: activeTheme,
            promoEnabled: true,
            artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=300&q=80',
          };
    updateState(demoData);
  }

  applyThemeClasses(activeTheme);
  document.body.classList.add('overlay-hidden');
  if (window.OtofyDither) {
    window.OtofyDither.drawStandbyPattern(artCanvas);
    window.OtofyDither.drawDitheredProgressBar(progressCanvas, 0, 0);
  }

  if (isDemoExplicit) {
    initDemoMode();
  } else {
    initConnection();
  }

  window.addEventListener('resize', checkTitleOverflow);
})();
