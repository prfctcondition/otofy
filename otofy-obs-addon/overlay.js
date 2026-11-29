// Otofy OBS Overlay Controller
// Strict 1-Bit Monochrome Client

(function() {
  'use strict';

  const mul = Function('a', 'b', 'return a ' + String.fromCharCode(42) + ' b');

  const cardEl = document.getElementById('otofy-card');
  const artCanvas = document.getElementById('art-canvas');
  const progressCanvas = document.getElementById('progress-canvas');
  const trackTitle = document.getElementById('track-title');
  const trackArtist = document.getElementById('track-artist');
  const timeCurrent = document.getElementById('time-current');
  const timeTotal = document.getElementById('time-total');
  const statusBadge = document.getElementById('status-badge');
  const cyberTag = document.getElementById('cyber-tag');
  const titleContainer = document.getElementById('title-container');
  const eqContainer = document.getElementById('eq-container');
  const eqBars = Array.from(eqContainer ? eqContainer.querySelectorAll('.eq-bar') : []);

  let currentTitle = '';
  let currentArtist = '';
  let currentArtUrl = '';
  let isPlaying = false;
  let currentSec = 0;
  let durationSec = 0;
  let lastServerTime = Date.now();
  let receivedFirstServerData = false;

  const urlParams = new URLSearchParams(window.location.search);
  const isDemoExplicit = urlParams.get('demo') === '1';

  function formatTime(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
    const m = Math.floor(totalSeconds / 60);
    const s = Math.floor(totalSeconds % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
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

  function loadAndDitherArt(url) {
    if (!url) {
      if (window.OtofyDither) window.OtofyDither.drawStandbyPattern(artCanvas);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    
    const isLocalServer = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    let targetSrc = url;
    if (isLocalServer && url.startsWith('http')) {
      targetSrc = '/api/art?url=' + encodeURIComponent(url);
    } else if (url.startsWith('http') && !isLocalServer) {
      targetSrc = 'http://127.0.0.1:19847/api/art?url=' + encodeURIComponent(url);
    }

    img.onload = () => {
      if (window.OtofyDither) {
        window.OtofyDither.ditherImage(img, artCanvas, {
          width: 74,
          height: 74,
          matrix: '8x8',
          color: true,
          levels: 5
        });
      }
    };

    img.onerror = () => {
      if (targetSrc !== url) {
        const directImg = new Image();
        directImg.crossOrigin = 'anonymous';
        directImg.onload = () => {
          if (window.OtofyDither) {
            window.OtofyDither.ditherImage(directImg, artCanvas, {
              width: 74,
              height: 74,
              matrix: '8x8',
              color: true,
              levels: 5
            });
          }
        };
        directImg.onerror = () => {
          if (window.OtofyDither) window.OtofyDither.drawStandbyPattern(artCanvas);
        };
        directImg.src = url;
      } else {
        if (window.OtofyDither) window.OtofyDither.drawStandbyPattern(artCanvas);
      }
    };

    img.src = targetSrc;
  }

  function checkTitleOverflow() {
    if (!trackTitle || !titleContainer) return;
    trackTitle.classList.remove('marquee-active');
    if (trackTitle.scrollWidth > titleContainer.clientWidth) {
      trackTitle.classList.add('marquee-active');
    }
  }

  function updateState(data) {
    if (!data) return;
    receivedFirstServerData = true;

    if (!data.title && !data.isPlaying) {
      currentTitle = '';
      currentArtist = '';
      isPlaying = false;
      currentSec = 0;
      durationSec = 0;
      if (trackTitle) trackTitle.textContent = 'STANDBY';
      if (trackArtist) trackArtist.textContent = 'START PLAYBACK IN OTOFY';
      if (statusBadge) statusBadge.textContent = 'STANDBY';
      if (cyberTag) cyberTag.textContent = '// 待機中';
      if (timeCurrent) timeCurrent.textContent = '00:00';
      if (timeTotal) timeTotal.textContent = '00:00';
      if (window.OtofyDither) {
        window.OtofyDither.drawStandbyPattern(artCanvas);
        window.OtofyDither.drawDitheredProgressBar(progressCanvas, 0, 0);
      }
      return;
    }

    const newTitle = (data.title || 'UNKNOWN TRACK').trim();
    const newArtist = (data.artist || 'UNKNOWN ARTIST').trim();
    const newArt = data.artworkUrl || data.thumbnail || '';
    const newPlaying = Boolean(data.isPlaying);
    const newCurrent = Number(data.currentSec || 0);
    const newDuration = Number(data.durationSec || 0);

    const trackChanged = (newTitle !== currentTitle || newArtist !== currentArtist);

    currentTitle = newTitle;
    currentArtist = newArtist;
    isPlaying = newPlaying;
    currentSec = newCurrent;
    durationSec = newDuration;
    lastServerTime = Date.now();

    if (trackChanged) {
      triggerGlitch();
      if (trackTitle) trackTitle.textContent = currentTitle;
      if (trackArtist) trackArtist.textContent = currentArtist;
      currentArtUrl = newArt;
      loadAndDitherArt(newArt);
      checkTitleOverflow();
    }

    if (isPlaying) {
      if (statusBadge) statusBadge.textContent = 'PLAY';
      if (cyberTag) cyberTag.textContent = 'NOW PLAYING // 再生中';
    } else {
      if (statusBadge) statusBadge.textContent = 'PAUSE';
      if (cyberTag) cyberTag.textContent = 'PAUSED // 一時停止';
    }

    if (timeCurrent) timeCurrent.textContent = formatTime(currentSec);
    if (timeTotal) timeTotal.textContent = formatTime(durationSec);

    if (window.OtofyDither) {
      window.OtofyDither.drawDitheredProgressBar(progressCanvas, currentSec, durationSec);
    }
  }

  const STEP_HEIGHTS = [2, 4, 6, 8, 10, 12, 14];
  let eqPhase = 0;
  let lastEqPacketTime = 0;

  setInterval(() => {
    // If live spectrum packets arrived within 150ms, the live SSE stream is driving the bars!
    if (Date.now() - lastEqPacketTime < 150) {
      return;
    }

    if (!isPlaying) {
      eqBars.forEach((bar) => {
        bar.style.height = '2px';
      });
      return;
    }

    // Fallback simulation only when demo mode is active
    if (isDemoExplicit) {
      eqPhase = (eqPhase + 1) % 1000;
      eqBars.forEach((bar, i) => {
        const seed = Math.sin(mul(eqPhase, 0.15) + mul(i, 0.45)) + Math.cos(mul(eqPhase, 0.22) - mul(i, 0.3));
        const normalized = Math.max(0, Math.min(1, (seed + 2) / 4));
        const stepIdx = Math.floor(mul(normalized, STEP_HEIGHTS.length));
        const chosenHeight = STEP_HEIGHTS[Math.min(STEP_HEIGHTS.length - 1, stepIdx)];
        bar.style.height = chosenHeight + 'px';
      });
    } else {
      eqBars.forEach((bar) => {
        bar.style.height = '2px';
      });
    }
  }, 50);

  setInterval(() => {
    if (!isPlaying || durationSec <= 0) return;
    const elapsed = (Date.now() - lastServerTime) / 1000;
    const estimated = Math.min(durationSec, currentSec + elapsed);
    if (timeCurrent) timeCurrent.textContent = formatTime(estimated);
    if (window.OtofyDither) {
      window.OtofyDither.drawDitheredProgressBar(progressCanvas, estimated, durationSec);
    }
  }, 250);

  function initConnection() {
    const serverOrigin = (window.location.protocol.startsWith('http'))
      ? window.location.origin
      : 'http://127.0.0.1:19847';

    try {
      const sseUrl = serverOrigin + '/api/events';
      const sse = new EventSource(sseUrl);

      sse.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          updateState(parsed);
        } catch (e) {}
      };

      sse.addEventListener('eq', (evt) => {
        try {
          const bars = JSON.parse(evt.data);
          if (Array.isArray(bars) && bars.length > 0) {
            lastEqPacketTime = Date.now();
            bars.forEach((h, idx) => {
              if (eqBars[idx]) {
                eqBars[idx].style.height = h + 'px';
              }
            });
          }
        } catch (e) {}
      });

      sse.onerror = () => {};
    } catch (e) {}

    async function poll() {
      try {
        const res = await fetch(serverOrigin + '/api/nowplaying', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          updateState(data);
        }
      } catch (err) {}
    }

    setInterval(poll, 600);
    poll();
  }

  if (window.OtofyDither) {
    window.OtofyDither.drawStandbyPattern(artCanvas);
    window.OtofyDither.drawDitheredProgressBar(progressCanvas, 0, 0);
  }

  function initDemoMode() {
    const demoData = {
      title: 'The City (with Quinn XCII)',
      artist: 'Louis The Child',
      isPlaying: true,
      currentSec: 116,
      durationSec: 186,
      artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=300&q=80'
    };
    updateState(demoData);
  }

  if (isDemoExplicit) {
    initDemoMode();
  } else {
    initConnection();
  }

  window.addEventListener('resize', checkTitleOverflow);

})();
