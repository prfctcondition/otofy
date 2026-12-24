import Hls from 'hls.js';
import { EQ_BANDS, type EqPreset } from './presets';
import { isVisualSleep } from '../utils/windowVisibility';

interface Deck {
  id: 'A' | 'B';
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  gain: GainNode | null;
  hls: Hls | null;
  hlsCleanup: (() => void) | null;
  isUnloading: boolean;
  unloadToken: number;
  trackKey: string | null;
  onFatalAbort: ((err: Error) => void) | null;
}

export interface MediaSessionMetadataInput {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
}

export interface MediaSessionHandlersInput {
  onPlay?: () => void;
  onPause?: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  onSeek?: (time: number) => void;
}

const STORAGE_KEY_VOLUME = 'otofy_saved_volume';

function getInitialSavedVolume(): number {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_VOLUME);
      if (saved !== null) {
        const val = parseFloat(saved);
        if (Number.isFinite(val) && val >= 0 && val <= 1) {
          return val;
        }
      }
    } catch {}
  }
  return 0.5;
}

function inferArtworkMimeType(url: string): string | undefined {
  if (url.startsWith('data:')) {
    const match = /^data:(image\/[a-zA-Z0-9+.-]+)[;,]/i.exec(url);
    return match ? match[1].toLowerCase() : undefined;
  }
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.endsWith('.png')) return 'image/png';
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'image/jpeg';
    if (pathname.endsWith('.webp')) return 'image/webp';
  } catch {}
  return undefined;
}

function formatHighResArtwork(url?: string): MediaImage[] {
  if (!url || typeof url !== 'string') {
    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      return [{ src: `${window.location.origin}/icon.png`, sizes: '512x512', type: 'image/png' }];
    }
    return [];
  }

  let cleanUrl = url.trim();
  if (!cleanUrl) return [];
  if (cleanUrl.startsWith('//')) {
    cleanUrl = 'https:' + cleanUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return [];
  }

  // Windows SMTC breaks or drops artwork on custom protocols like otofy-art://
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'data:') {
    return [];
  }

  // Ensure SoundCloud thumbnails use 500x500 high-res image if available
  if (cleanUrl.includes('sndcdn.com')) {
    cleanUrl = cleanUrl.replace(/-(?:large|badge|small|tiny)\.jpg/, '-t500x500.jpg');
  }

  const type = inferArtworkMimeType(cleanUrl);
  return [
    type
      ? { src: cleanUrl, sizes: '512x512', type }
      : { src: cleanUrl, sizes: '512x512' },
  ];
}

export class AudioEngine {
  private deckA: Deck;
  private deckB: Deck;
  private activeDeckId: 'A' | 'B' = 'A';
  private ctx: AudioContext | null = null;

  private masterGainNode: GainNode | null = null;
  private normGainNode: GainNode | null = null;
  private normAnalyserNode: AnalyserNode | null = null;
  private normFloatBuffer: Float32Array<ArrayBuffer> | null = null;
  private normTimer: ReturnType<typeof setInterval> | null = null;
  private normalizeEnabled = false;
  private currentNormGainDb = 0;
  private analyserNode: AnalyserNode | null = null;
  private visualizerFreqData: Uint8Array<ArrayBuffer> | null = null;
  private energyFreqData: Uint8Array<ArrayBuffer> | null = null;
  private emptyFreqData: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private limiterNode: DynamicsCompressorNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private isInitialized = false;

  private currentVolume = getInitialSavedVolume();
  private isMuted = false;
  private currentDeviceId = 'default';
  private crossfadeCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private activeCrossfadeToken = 0;
  private isCrossfadePreparing = false;
  private isLoadingTrack = false;
  private activeLoadToken = 0;
  private abortActiveCrossfadePrep: ((reason?: string) => void) | null = null;
  private idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
  private wantsPlaying = false;
  private lastAutoResumeAt = 0;
  private deviceChangeHandler: (() => void) | null = null;
  private contextStateHandler: (() => void) | null = null;
  private onFatalMediaError: ((audio: HTMLAudioElement, message?: string) => void) | null = null;
  private mediaSessionHandlers: MediaSessionHandlersInput = {};
  private mediaSessionHandlersRegistered = false;
  private pendingSeekCleanup: (() => void) | null = null;

  constructor() {
    this.deckA = {
      id: 'A',
      audio: new Audio(),
      source: null,
      gain: null,
      hls: null,
      hlsCleanup: null,
      isUnloading: false,
      unloadToken: 0,
      trackKey: null,
      onFatalAbort: null,
    };
    this.deckB = {
      id: 'B',
      audio: new Audio(),
      source: null,
      gain: null,
      hls: null,
      hlsCleanup: null,
      isUnloading: false,
      unloadToken: 0,
      trackKey: null,
      onFatalAbort: null,
    };

    this.configureAudioElement(this.deckA.audio);
    this.configureAudioElement(this.deckB.audio);

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      this.deviceChangeHandler = () => {
        this.logRareEvent(
          'audio.devicechange',
          `wantsPlaying=${this.wantsPlaying} ctx=${this.ctx?.state ?? 'none'}`
        );
        if (this.wantsPlaying) {
          void this.resumeContextIfPlaying();
        }
      };
      try {
        navigator.mediaDevices.addEventListener('devicechange', this.deviceChangeHandler);
      } catch {}
    }
  }

  private logRareEvent(event: string, detail?: string): void {
    if (typeof window !== 'undefined') {
      window.electronAPI?.logPlaybackEvent?.(event, detail);
    }
  }

  public setIntentPlaying(playing: boolean): void {
    this.wantsPlaying = playing;
    if (playing) {
      this.cancelIdleSuspend();
    }
  }

  public async resumeContextIfPlaying(): Promise<boolean> {
    if (!this.wantsPlaying || !this.ctx || this.ctx.state === 'closed') return false;
    const now = Date.now();
    if (now - this.lastAutoResumeAt < 1500) return false;
    this.lastAutoResumeAt = now;

    let resumed = false;
    try {
      const state = this.ctx.state as string;
      if (state === 'suspended' || state === 'interrupted') {
        this.cancelIdleSuspend();
        await this.ctx.resume();
        resumed = true;
        this.logRareEvent('AudioContext.auto-resume', `from=${state} to=${this.ctx.state}`);
      }
      const el = this.activeAudioElement;
      if (this.wantsPlaying && el.paused && !el.ended && (el.currentSrc || el.src || this.deckA.hls || this.deckB.hls)) {
        await el.play().catch(() => {});
        resumed = true;
      }
    } catch (err: any) {
      this.logRareEvent('AudioContext.auto-resume-failed', err?.message || String(err));
    }
    return resumed;
  }

  public setOnFatalMediaError(handler: ((audio: HTMLAudioElement, message?: string) => void) | null): void {
    this.onFatalMediaError = handler;
  }

  private isHlsUrl(url: string): boolean {
    if (!url) return false;
    return url.includes('.m3u8') || url.includes('/stream/hls') || url.includes('application/x-mpegURL');
  }

  private destroyHlsInstance(deck: Deck): void {
    if (deck.hlsCleanup) {
      try {
        deck.hlsCleanup();
      } catch {}
      deck.hlsCleanup = null;
    }
    if (deck.hls) {
      const hls = deck.hls;
      deck.hls = null;
      try {
        hls.removeAllListeners();
        hls.stopLoad();
        hls.detachMedia();
        hls.destroy();
      } catch {}
    }
  }

  private clearCrossfadeTimer(): void {
    this.activeCrossfadeToken++;
    if (this.crossfadeCleanupTimer) {
      clearTimeout(this.crossfadeCleanupTimer);
      this.crossfadeCleanupTimer = null;
    }
    if (this.abortActiveCrossfadePrep) {
      const abort = this.abortActiveCrossfadePrep;
      this.abortActiveCrossfadePrep = null;
      abort('Crossfade cancelled');
    }
  }

  private cancelIdleSuspend(): void {
    if (this.idleSuspendTimer) {
      clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
  }

  private scheduleIdleSuspend(): void {
    this.cancelIdleSuspend();
    this.idleSuspendTimer = setTimeout(() => {
      if (
        this.ctx &&
        this.ctx.state === 'running' &&
        this.deckA.audio.paused &&
        this.deckB.audio.paused &&
        !this.crossfadeCleanupTimer &&
        !this.isCrossfadePreparing &&
        !this.isLoadingTrack
      ) {
        this.ctx.suspend().catch(() => {});
      }
    }, 25000);
  }

  private async ensureAudioContextResumed(): Promise<AudioContext> {
    this.cancelIdleSuspend();
    await this.initialize();
    const ctx = this.ensureContext();
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      await ctx.resume();
    }
    return ctx;
  }

  public isElementUnloading(el: EventTarget | null): boolean {
    if (el === this.deckA.audio) return this.deckA.isUnloading === true;
    if (el === this.deckB.audio) return this.deckB.isUnloading === true;
    return false;
  }

  private attachTrackToDeck(deck: Deck, url: string, trackKey?: string): void {
    ++deck.unloadToken;
    deck.isUnloading = true;
    deck.trackKey = null;
    this.destroyHlsInstance(deck);
    try {
      deck.audio.pause();
    } catch {}
    if (deck.audio.hasAttribute('src')) {
      deck.audio.removeAttribute('src');
      deck.audio.load();
    }
    deck.isUnloading = false;
    deck.trackKey = trackKey || null;

    if (this.isHlsUrl(url) && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        backBufferLength: 10,
        maxBufferLength: 20,
        maxMaxBufferLength: 30,
        fragLoadingTimeOut: 12000,
        manifestLoadingTimeOut: 10000,
        levelLoadingTimeOut: 10000,
      });

      let networkRetries = 0;
      let mediaRetries = 0;

      const onFragLoaded = () => {
        networkRetries = 0;
        mediaRetries = 0;
      };

      const failFatal = (reason: string) => {
        if (deck.hls !== hls || deck.isUnloading) return;
        this.logRareEvent('hls-fatal', reason);
        const abortPlay = deck.onFatalAbort;
        deck.onFatalAbort = null;
        if (abortPlay) {
          abortPlay(new Error(reason));
        }
        deck.isUnloading = false;
        deck.audio.dispatchEvent(new Event('error'));
        this.onFatalMediaError?.(deck.audio, reason);
        if (deck.hls === hls) {
          this.stopAndUnloadDeck(deck);
        }
      };

      const onHlsError = (_event: unknown, data: { fatal: boolean; type: string; details?: string }) => {
        if (deck.hls !== hls || deck.isUnloading) return;
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              if (networkRetries < 2) {
                networkRetries++;
                console.warn(`[AudioEngine] Recovering from HLS network error (${networkRetries}/2) on Deck ${deck.id}...`);
                hls.startLoad();
              } else {
                failFatal(`HLS network error: ${data.details || 'unknown'}`);
              }
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              if (mediaRetries < 1) {
                mediaRetries++;
                console.warn(`[AudioEngine] Recovering from HLS media error on Deck ${deck.id}...`);
                hls.recoverMediaError();
              } else {
                failFatal(`HLS media error: ${data.details || 'unknown'}`);
              }
              break;
            default:
              failFatal(`HLS fatal error: ${data.details || data.type}`);
              break;
          }
        }
      };

      hls.on(Hls.Events.FRAG_LOADED, onFragLoaded);
      hls.on(Hls.Events.ERROR, onHlsError);
      deck.hlsCleanup = () => {
        hls.off(Hls.Events.FRAG_LOADED, onFragLoaded);
        hls.off(Hls.Events.ERROR, onHlsError);
      };

      hls.loadSource(url);
      hls.attachMedia(deck.audio);
      deck.hls = hls;
    } else {
      deck.audio.src = url;
      deck.audio.load();
    }
  }

  private stopAndUnloadDeck(deck: Deck): void {
    const token = ++deck.unloadToken;
    deck.isUnloading = true;
    deck.trackKey = null;
    deck.onFatalAbort = null;
    if (deck === (this.activeDeckId === 'A' ? this.deckA : this.deckB)) {
      this.clearPendingSeek();
    }
    this.destroyHlsInstance(deck);
    if (this.ctx && deck.gain) {
      try {
        deck.gain.gain.cancelScheduledValues(this.ctx.currentTime);
      } catch {}
    }
    try {
      deck.audio.pause();
    } catch {}
    deck.audio.removeAttribute('src');
    deck.audio.load();
    queueMicrotask(() => {
      if (deck.unloadToken === token) {
        deck.isUnloading = false;
      }
    });
  }

  private configureAudioElement(el: HTMLAudioElement): void {
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    if (typeof document !== 'undefined') {
      el.style.display = 'none';
      if (!el.isConnected && document.body) {
        document.body.appendChild(el);
      }
    }
    if (this.currentDeviceId && this.currentDeviceId !== 'default' && 'setSinkId' in el) {
      (el as any).setSinkId(this.currentDeviceId).catch(() => {});
    }

    const syncDurationToMediaSession = () => {
      if (el !== this.activeAudioElement) return;
      const dur = this.duration;
      if (dur > 0) {
        this.updateMediaSessionPosition(this.currentTime, dur, !this.paused);
      }
    };
    el.addEventListener('loadedmetadata', syncDurationToMediaSession);
    el.addEventListener('durationchange', syncDurationToMediaSession);
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new AudioCtx();
      this.ctx = ctx;
      this.contextStateHandler = () => {
        const state = ctx.state as string;
        this.logRareEvent('AudioContext.state', `state=${state} wantsPlaying=${this.wantsPlaying}`);
        if (this.wantsPlaying && (state === 'suspended' || state === 'interrupted')) {
          void this.resumeContextIfPlaying();
        }
      };
      ctx.addEventListener('statechange', this.contextStateHandler);
    }
    return this.ctx;
  }

  get activeAudioElement(): HTMLAudioElement {
    return this.activeDeckId === 'A' ? this.deckA.audio : this.deckB.audio;
  }

  get element(): HTMLAudioElement {
    return this.activeAudioElement;
  }

  get activeDeck(): 'A' | 'B' {
    return this.activeDeckId;
  }

  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (typeof document !== 'undefined' && document.body) {
      if (!this.deckA.audio.isConnected) document.body.appendChild(this.deckA.audio);
      if (!this.deckB.audio.isConnected) document.body.appendChild(this.deckB.audio);
    }

    // 1. Initialize Master Gain (controls player volume independently of crossfade with logarithmic curve)
    this.masterGainNode = ctx.createGain();
    this.masterGainNode.gain.value = this.isMuted ? 0 : Math.pow(this.currentVolume, 2.5);

    // 2. Initialize Analyser with fast transient response for lively beat bouncing
    this.analyserNode = ctx.createAnalyser();
    this.analyserNode.fftSize = 256;
    this.analyserNode.smoothingTimeConstant = 0.45;
    this.analyserNode.minDecibels = -90;
    this.analyserNode.maxDecibels = -15;
    this.visualizerFreqData = new Uint8Array(this.analyserNode.frequencyBinCount);

    // 3. Initialize Normalization AGC Gain & RMS Analyser + Brickwall Peak Limiter
    if (!this.normalizeEnabled) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          const rawSettings = localStorage.getItem('otofy-settings');
          if (rawSettings) {
            const parsed = JSON.parse(rawSettings);
            if (typeof parsed?.state?.normalizeVolume === 'boolean') {
              this.normalizeEnabled = parsed.state.normalizeVolume;
            }
          }
        }
      } catch {}
    }

    this.normAnalyserNode = ctx.createAnalyser();
    this.normAnalyserNode.fftSize = 2048;
    this.normAnalyserNode.smoothingTimeConstant = 0.0;
    this.normFloatBuffer = new Float32Array(new ArrayBuffer(this.normAnalyserNode.fftSize * 4));

    this.normGainNode = ctx.createGain();
    this.normGainNode.gain.value = 1.0;

    this.limiterNode = ctx.createDynamicsCompressor();
    this.limiterNode.threshold.value = -1.0;
    this.limiterNode.knee.value = 3;
    this.limiterNode.ratio.value = 20;
    this.limiterNode.attack.value = 0.002;
    this.limiterNode.release.value = 0.15;

    // 4. Initialize 10-band EQ filters with persisted storage
    let savedEqBands: number[] | null = null;
    let savedEqEnabled = true;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = localStorage.getItem('otofy-eq-storage');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.state) {
            if (Array.isArray(parsed.state.bands)) savedEqBands = parsed.state.bands;
            if (typeof parsed.state.isEnabled === 'boolean') savedEqEnabled = parsed.state.isEnabled;
          }
        }
      }
    } catch {}

    this.eqFilters = EQ_BANDS.map((band, index) => {
      const filter = ctx.createBiquadFilter();
      filter.frequency.value = band.frequency;

      let initGain = 0;
      if (savedEqEnabled && savedEqBands && typeof savedEqBands[index] === 'number') {
        initGain = Math.max(-12, Math.min(12, savedEqBands[index]));
      }
      filter.gain.value = initGain;

      if (index === 0) {
        filter.type = 'lowshelf';
      } else if (index === EQ_BANDS.length - 1) {
        filter.type = 'highshelf';
      } else {
        filter.type = 'peaking';
        filter.Q.value = 1.414;
      }

      return filter;
    });

    // 5. Initialize Deck A (guard against duplicate MediaElementAudioSourceNode creation)
    if (!this.deckA.source) {
      this.deckA.source = ctx.createMediaElementSource(this.deckA.audio);
    }
    this.deckA.gain = ctx.createGain();
    this.deckA.gain.gain.value = 1.0;
    this.deckA.source.connect(this.deckA.gain);

    // 6. Initialize Deck B
    if (!this.deckB.source) {
      this.deckB.source = ctx.createMediaElementSource(this.deckB.audio);
    }
    this.deckB.gain = ctx.createGain();
    this.deckB.gain.gain.value = 0.0;
    this.deckB.source.connect(this.deckB.gain);

    // Connect Deck A & B gains to the first EQ band
    const firstFilter = this.eqFilters[0];
    this.deckA.gain.connect(firstFilter);
    this.deckB.gain.connect(firstFilter);

    // Chain EQ filters
    let currentNode: AudioNode = firstFilter;
    for (let i = 1; i < this.eqFilters.length; i++) {
      currentNode.connect(this.eqFilters[i]);
      currentNode = this.eqFilters[i];
    }

    // EQ -> normAnalyser (tap) & EQ -> normGain (AGC) -> Master Gain -> Limiter -> Destination
    // Tap leveled signal into Analyser for lively, consistent beat visualization
    currentNode.connect(this.normAnalyserNode);
    currentNode.connect(this.normGainNode);
    this.normGainNode.connect(this.masterGainNode);
    this.normGainNode.connect(this.analyserNode);
    this.masterGainNode.connect(this.limiterNode);
    this.limiterNode.connect(ctx.destination);

    this.isInitialized = true;
    if (this.normalizeEnabled) {
      this.startNormalizationLoop();
    }
  }

  async loadTrack(url: string, trackKey?: string): Promise<void> {
    const loadToken = ++this.activeLoadToken;
    this.isLoadingTrack = true;
    try {
      this.cancelIdleSuspend();
      this.clearCrossfadeTimer();
      const ctx = await this.ensureAudioContextResumed();
      if (loadToken !== this.activeLoadToken) {
        const abortErr = new Error('loadTrack superseded by a newer track');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
      const inactive = this.activeDeckId === 'A' ? this.deckB : this.deckA;

      // Reset gain ramps
      if (active.gain && inactive.gain) {
        active.gain.gain.cancelScheduledValues(ctx.currentTime);
        active.gain.gain.setValueAtTime(1.0, ctx.currentTime);
        inactive.gain.gain.cancelScheduledValues(ctx.currentTime);
        inactive.gain.gain.setValueAtTime(0.0, ctx.currentTime);
      }

      // Stop and cleanly unload inactive deck, and pause active before swap
      this.clearPendingSeek();
      this.stopAndUnloadDeck(inactive);
      try {
        active.audio.pause();
      } catch {}

      // Attach to active deck (whether HLS SoundCloud or direct YouTube/local)
      this.resetNormalizationGain();
      this.attachTrackToDeck(active, url, trackKey);
    } finally {
      if (loadToken === this.activeLoadToken) {
        this.isLoadingTrack = false;
      }
    }
  }

  private playDeckWithGuard(deck: Deck, timeoutMs: number = 12000): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        deck.audio.removeEventListener('error', onAudioError);
        if (deck.onFatalAbort === onFatalAbort) {
          deck.onFatalAbort = null;
        }
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const succeed = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onFatalAbort = (err: Error) => {
        fail(err);
      };

      const onAudioError = () => {
        if (this.isElementUnloading(deck.audio)) return;
        const mediaErr = deck.audio.error;
        const msg = mediaErr?.message || `Media error code ${mediaErr?.code ?? 'unknown'}`;
        fail(new Error(`Audio deck error: ${msg}`));
      };

      deck.onFatalAbort = onFatalAbort;
      deck.audio.addEventListener('error', onAudioError);
      timer = setTimeout(() => {
        fail(new Error(`Deck ${deck.id} play() timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      deck.audio
        .play()
        .then(succeed)
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err || 'Playback failed');
          const outErr = err instanceof Error ? err : new Error(message);
          fail(outErr);
        });
    });
  }

  async play(): Promise<void> {
    this.wantsPlaying = true;
    const ctx = await this.ensureAudioContextResumed();

    // Ensure active deck gain is never stuck at 0 when no crossfade is active
    const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
    if (!this.crossfadeCleanupTimer && !this.isCrossfadePreparing && active.gain && active.gain.gain.value < 0.99) {
      active.gain.gain.cancelScheduledValues(ctx.currentTime);
      active.gain.gain.setValueAtTime(1.0, ctx.currentTime);
    }

    await this.playDeckWithGuard(active, 12000);
  }

  pause(): void {
    this.wantsPlaying = false;
    if (this.crossfadeCleanupTimer || this.isCrossfadePreparing) {
      this.clearCrossfadeTimer();
      const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
      const inactive = this.activeDeckId === 'A' ? this.deckB : this.deckA;
      this.stopAndUnloadDeck(inactive);
      if (this.ctx) {
        if (active.gain) {
          active.gain.gain.cancelScheduledValues(this.ctx.currentTime);
          active.gain.gain.setValueAtTime(1.0, this.ctx.currentTime);
        }
        if (inactive.gain) {
          inactive.gain.gain.cancelScheduledValues(this.ctx.currentTime);
          inactive.gain.gain.setValueAtTime(0.0, this.ctx.currentTime);
        }
      }
    }
    this.deckA.audio.pause();
    this.deckB.audio.pause();
    this.scheduleIdleSuspend();
  }

  async togglePlay(): Promise<void> {
    if (this.activeAudioElement.paused) {
      await this.play();
    } else {
      this.pause();
    }
  }

  get canSeek(): boolean {
    const el = this.activeAudioElement;
    return Boolean(el && (el.currentSrc || el.src) && !el.error && el.readyState >= 1);
  }

  get hasActiveSource(): boolean {
    const el = this.activeAudioElement;
    return Boolean(el && (el.currentSrc || el.src) && !el.error);
  }

  get activeTrackKey(): string | null {
    const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
    return active.trackKey;
  }

  get activeStreamUrl(): string {
    const el = this.activeAudioElement;
    return el?.currentSrc || el?.src || '';
  }

  isAudioForTrack(el: EventTarget | null, trackKey: string): boolean {
    if (!trackKey) return false;
    const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
    if (el !== active.audio) return false;
    if (active.isUnloading || !this.hasActiveSource) return false;
    return active.trackKey === trackKey;
  }

  clearPendingSeek(): void {
    if (this.pendingSeekCleanup) {
      this.pendingSeekCleanup();
      this.pendingSeekCleanup = null;
    }
  }

  /**
   * Immediately stops and unloads the active deck (clearing src, HLS instance,
   * and any pending seeks) so late events from a previous/heavy stream can never
   * overwrite the newly selected track's duration or continue playing.
   */
  stopAndClearActiveTrack(): void {
    this.activeLoadToken++;
    this.isLoadingTrack = false;
    this.wantsPlaying = false;
    this.clearPendingSeek();
    this.clearCrossfadeTimer();
    const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
    const inactive = this.activeDeckId === 'A' ? this.deckB : this.deckA;
    this.stopAndUnloadDeck(active);
    this.stopAndUnloadDeck(inactive);
  }

  seek(time: number): void {
    if (Number.isFinite(time) && time >= 0) {
      this.clearPendingSeek();
      try {
        this.activeAudioElement.currentTime = time;
      } catch (err) {
        console.warn('[AudioEngine] Seek error:', err);
      }
    }
  }

  /**
   * Seeks immediately if metadata is ready, otherwise attaches a one-shot listener
   * so seeks right after stream load are never silently dropped.
   */
  seekWhenReady(time: number, onApplied?: (appliedTime: number) => void): void {
    if (!Number.isFinite(time) || time < 0) return;
    this.clearPendingSeek();
    const el = this.activeAudioElement;
    if (!el) return;

    const applySeek = () => {
      try {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        const target = dur > 1 ? Math.min(Math.max(0, time), Math.max(0, dur - 0.25)) : Math.max(0, time);
        el.currentTime = target;
        onApplied?.(target);
      } catch (err) {
        console.warn('[AudioEngine] seekWhenReady error:', err);
      }
    };

    if (el.readyState >= 1) {
      applySeek();
      return;
    }

    const onReady = () => {
      this.clearPendingSeek();
      applySeek();
    };
    const timeout = setTimeout(() => {
      this.clearPendingSeek();
    }, 10_000);

    el.addEventListener('loadedmetadata', onReady, { once: true });
    el.addEventListener('canplay', onReady, { once: true });
    this.pendingSeekCleanup = () => {
      clearTimeout(timeout);
      el.removeEventListener('loadedmetadata', onReady);
      el.removeEventListener('canplay', onReady);
    };
  }

  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    const clamped = Math.max(0.5, Math.min(2.0, rate));
    try {
      const el = this.activeAudioElement as HTMLAudioElement & {
        preservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      if (typeof el.preservesPitch === 'boolean') el.preservesPitch = true;
      if (typeof el.webkitPreservesPitch === 'boolean') el.webkitPreservesPitch = true;
      if (Math.abs(el.playbackRate - clamped) > 0.001) {
        el.playbackRate = clamped;
      }
    } catch (err) {
      console.warn('[AudioEngine] setPlaybackRate error:', err);
    }
  }

  get playbackRate(): number {
    const r = this.activeAudioElement.playbackRate;
    return Number.isFinite(r) && r > 0 ? r : 1;
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.currentVolume = clamped;
    const actualGain = Math.pow(clamped, 2.5);
    if (this.masterGainNode && this.ctx) {
      this.masterGainNode.gain.setTargetAtTime(this.isMuted ? 0 : actualGain, this.ctx.currentTime, 0.015);
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(STORAGE_KEY_VOLUME, String(clamped));
      } catch {}
    }
  }

  get volume(): number {
    return this.currentVolume;
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    const actualGain = Math.pow(this.currentVolume, 2.5);
    if (this.masterGainNode && this.ctx) {
      this.masterGainNode.gain.setTargetAtTime(muted ? 0 : actualGain, this.ctx.currentTime, 0.015);
    }
  }

  private prepareAndStartIncomingDeck(
    incoming: Deck,
    url: string,
    token: number,
    timeoutMs: number = 10000,
    trackKey?: string
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        incoming.audio.removeEventListener('error', onAudioError);
        if (incoming.onFatalAbort === onFatalAbort) {
          incoming.onFatalAbort = null;
        }
        if (this.abortActiveCrossfadePrep === abortHandler) {
          this.abortActiveCrossfadePrep = null;
        }
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        const active = this.activeDeckId === 'A' ? this.deckA : this.deckB;
        if (incoming !== active) {
          this.stopAndUnloadDeck(incoming);
        }
        reject(err);
      };

      const succeed = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onFatalAbort = (err: Error) => {
        fail(err);
      };

      const onAudioError = () => {
        if (this.isElementUnloading(incoming.audio)) return;
        const mediaErr = incoming.audio.error;
        const msg = mediaErr?.message || `Media error code ${mediaErr?.code ?? 'unknown'}`;
        fail(new Error(`Crossfade incoming deck failed: ${msg}`));
      };

      const abortHandler = (reason = 'Crossfade aborted') => {
        fail(new Error(reason));
      };

      incoming.onFatalAbort = onFatalAbort;
      this.abortActiveCrossfadePrep = abortHandler;
      incoming.audio.addEventListener('error', onAudioError);

      timer = setTimeout(() => {
        fail(new Error(`Crossfade incoming deck timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.attachTrackToDeck(incoming, url, trackKey);
      if (incoming.audio.readyState >= 1) {
        try {
          incoming.audio.currentTime = 0;
        } catch {}
      }

      incoming.audio
        .play()
        .then(() => {
          if (token !== this.activeCrossfadeToken) {
            fail(new Error('Crossfade superseded'));
            return;
          }
          succeed();
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err || 'Playback failed');
          fail(new Error(`Crossfade incoming play() failed: ${message}`));
        });
    });
  }

  /**
   * Dual Deck Crossfade Transition:
   * Smoothly crossfades from current active deck to the incoming deck over durationSec.
   */
  async crossfadeTo(nextTrackUrl: string, durationSec: number, trackKey?: string): Promise<void> {
    this.activeLoadToken++;
    this.wantsPlaying = true;
    this.cancelIdleSuspend();
    this.clearCrossfadeTimer();
    const token = this.activeCrossfadeToken;
    this.isCrossfadePreparing = true;

    try {
      const ctx = await this.ensureAudioContextResumed();
      if (token !== this.activeCrossfadeToken) {
        throw new Error('Crossfade aborted before initialization');
      }

      const isCurrentA = this.activeDeckId === 'A';
      const outgoing = isCurrentA ? this.deckA : this.deckB;
      const incoming = isCurrentA ? this.deckB : this.deckA;
      const duration = Math.max(0.5, Math.min(15, Number.isFinite(durationSec) ? durationSec : 3));

      // 1. Prepare incoming deck with silent volume
      if (incoming.gain) {
        incoming.gain.gain.cancelScheduledValues(ctx.currentTime);
        incoming.gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      }

      // 2. Attach track and await play() with error listener and 10s timeout guard
      await this.prepareAndStartIncomingDeck(incoming, nextTrackUrl, token, 10000, trackKey);

      if (token !== this.activeCrossfadeToken) {
        throw new Error('Crossfade superseded');
      }

      const state = ctx.state as string;
      if (state === 'suspended' || state === 'interrupted') {
        await ctx.resume();
      }

      // 3. Perform smooth Web Audio linear gain crossfade (background-safe, no rAF)
      const now = ctx.currentTime;
      if (outgoing.gain) {
        const startOutgoingGain =
          Number.isFinite(outgoing.gain.gain.value) && outgoing.gain.gain.value > 0
            ? outgoing.gain.gain.value
            : 1.0;
        outgoing.gain.gain.cancelScheduledValues(now);
        outgoing.gain.gain.setValueAtTime(startOutgoingGain, now);
        outgoing.gain.gain.linearRampToValueAtTime(0.0001, now + duration);
      }

      if (incoming.gain) {
        incoming.gain.gain.cancelScheduledValues(now);
        incoming.gain.gain.setValueAtTime(0.0001, now);
        incoming.gain.gain.linearRampToValueAtTime(1.0, now + duration);
      }

      // 4. Switch active deck ID and sync duration if already available
      this.activeDeckId = isCurrentA ? 'B' : 'A';
      this.resetNormalizationGain();
      this.isCrossfadePreparing = false;
      if (this.duration > 0) {
        this.updateMediaSessionPosition(this.currentTime, this.duration, !this.paused);
      }

      // 5. Cleanup outgoing deck after transition completes using wall-clock timer
      this.crossfadeCleanupTimer = setTimeout(() => {
        this.crossfadeCleanupTimer = null;
        if (token !== this.activeCrossfadeToken) return;
        this.stopAndUnloadDeck(outgoing);
        if (this.ctx && outgoing.gain) {
          outgoing.gain.gain.cancelScheduledValues(this.ctx.currentTime);
          outgoing.gain.gain.setValueAtTime(0.0, this.ctx.currentTime);
        }
      }, Math.round(duration * 1000) + 120);
    } catch (err) {
      this.isCrossfadePreparing = false;
      if (token === this.activeCrossfadeToken) {
        this.clearCrossfadeTimer();
        const isCurrentA = this.activeDeckId === 'A';
        const outgoing = isCurrentA ? this.deckA : this.deckB;
        const incoming = isCurrentA ? this.deckB : this.deckA;
        this.stopAndUnloadDeck(incoming);
        if (this.ctx) {
          const now = this.ctx.currentTime;
          if (incoming.gain) {
            incoming.gain.gain.cancelScheduledValues(now);
            incoming.gain.gain.setValueAtTime(0.0, now);
          }
          if (outgoing.gain) {
            outgoing.gain.gain.cancelScheduledValues(now);
            outgoing.gain.gain.setValueAtTime(1.0, now);
          }
        }
      }
      throw err;
    }
  }

  setMonoAudio(enabled: boolean): void {
    const ctx = this.ensureContext();
    try {
      ctx.destination.channelCount = enabled ? 1 : 2;
      ctx.destination.channelCountMode = 'explicit';
    } catch (err) {
      console.warn('[AudioEngine] Mono audio setting error:', err);
    }
  }

  private resetNormalizationGain(): void {
    this.currentNormGainDb = 0;
    if (this.normGainNode && this.ctx) {
      const now = this.ctx.currentTime;
      this.normGainNode.gain.cancelScheduledValues(now);
      this.normGainNode.gain.setTargetAtTime(1.0, now, 0.08);
    }
  }

  private startNormalizationLoop(): void {
    if (this.normTimer) return;
    const TARGET_RMS_DB = -15.0; // Perceived loudness target (comparable to Spotify Normal / -14 LUFS)
    const NOISE_GATE_DB = -46.0; // Freeze gain during silence / quiet fade-ins to avoid pumping noise
    const MIN_GAIN_DB = -10.0;   // Tame ultra-loud tracks and heavy drops
    const MAX_GAIN_DB = 14.0;    // Lift quiet uploads and soft verses
    const TICK_SEC = 0.05;       // 50 ms update cadence

    this.normTimer = setInterval(() => {
      if (!this.normalizeEnabled || !this.normAnalyserNode || !this.normGainNode || !this.ctx || !this.normFloatBuffer) {
        return;
      }
      if (this.ctx.state !== 'running') return;
      const el = this.activeAudioElement;
      if (!el || el.paused || el.ended) return;

      this.normAnalyserNode.getFloatTimeDomainData(this.normFloatBuffer);
      let sumSq = 0;
      const len = this.normFloatBuffer.length;
      for (let i = 0; i < len; i++) {
        const s = this.normFloatBuffer[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / len);
      if (rms < 1e-6) return;

      const rmsDb = 20 * Math.log10(rms);
      if (!Number.isFinite(rmsDb) || rmsDb < NOISE_GATE_DB) {
        return;
      }

      const desiredGainDb = Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, TARGET_RMS_DB - rmsDb));
      // Asymmetric ballistics: duck quickly when a loud drop hits, lift smoothly on quiet parts
      const tau = desiredGainDb < this.currentNormGainDb ? 0.12 : 0.65;
      const alpha = 1 - Math.exp(-TICK_SEC / tau);
      this.currentNormGainDb += (desiredGainDb - this.currentNormGainDb) * alpha;

      const linearGain = Math.pow(10, this.currentNormGainDb / 20);
      this.normGainNode.gain.setTargetAtTime(linearGain, this.ctx.currentTime, 0.04);
    }, 50);
  }

  private stopNormalizationLoop(): void {
    if (this.normTimer) {
      clearInterval(this.normTimer);
      this.normTimer = null;
    }
  }

  setNormalizeVolume(enabled: boolean): void {
    this.normalizeEnabled = Boolean(enabled);
    if (!this.ctx || !this.normGainNode || !this.limiterNode) {
      // Will be applied automatically once AudioContext initializes
      return;
    }
    const now = this.ctx.currentTime;
    if (this.normalizeEnabled) {
      // Gentle pre-ceiling safety + brickwall limiter so AGC boosts never clip
      this.limiterNode.threshold.setTargetAtTime(-1.5, now, 0.05);
      this.limiterNode.knee.setTargetAtTime(6, now, 0.05);
      this.limiterNode.ratio.setTargetAtTime(16, now, 0.05);
      this.limiterNode.attack.setTargetAtTime(0.002, now, 0.05);
      this.limiterNode.release.setTargetAtTime(0.18, now, 0.05);
      this.startNormalizationLoop();
    } else {
      this.stopNormalizationLoop();
      this.currentNormGainDb = 0;
      this.normGainNode.gain.cancelScheduledValues(now);
      this.normGainNode.gain.setTargetAtTime(1.0, now, 0.12);
      // Transparent brickwall peak limiter
      this.limiterNode.threshold.setTargetAtTime(-1.0, now, 0.05);
      this.limiterNode.knee.setTargetAtTime(3, now, 0.05);
      this.limiterNode.ratio.setTargetAtTime(20, now, 0.05);
      this.limiterNode.attack.setTargetAtTime(0.002, now, 0.05);
      this.limiterNode.release.setTargetAtTime(0.15, now, 0.05);
    }
  }

  async setOutputDevice(deviceId: string): Promise<void> {
    const id = deviceId || 'default';
    this.currentDeviceId = id;
    const tasks: Promise<any>[] = [];

    // 1. AudioContext destination setSinkId (Web Audio API graph)
    if (this.ctx && 'setSinkId' in this.ctx && typeof (this.ctx as any).setSinkId === 'function') {
      tasks.push(
        (this.ctx as any).setSinkId(id).catch((err: any) => {
          console.warn('[AudioEngine] AudioContext setSinkId failed:', err);
        })
      );
    }

    // 2. Both Deck elements setSinkId
    if (
      this.deckA?.audio &&
      'setSinkId' in this.deckA.audio &&
      typeof (this.deckA.audio as any).setSinkId === 'function'
    ) {
      tasks.push(
        (this.deckA.audio as any).setSinkId(id).catch((err: any) => {
          console.warn('[AudioEngine] DeckA setSinkId failed:', err);
        })
      );
    }
    if (
      this.deckB?.audio &&
      'setSinkId' in this.deckB.audio &&
      typeof (this.deckB.audio as any).setSinkId === 'function'
    ) {
      tasks.push(
        (this.deckB.audio as any).setSinkId(id).catch((err: any) => {
          console.warn('[AudioEngine] DeckB setSinkId failed:', err);
        })
      );
    }

    try {
      await Promise.all(tasks);
    } catch (err) {
      console.warn('[AudioEngine] setOutputDevice error:', err);
    }
  }

  // Event listener delegation across both decks
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void {
    this.deckA.audio.addEventListener(type, listener, options);
    this.deckB.audio.addEventListener(type, listener, options);
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ): void {
    this.deckA.audio.removeEventListener(type, listener, options);
    this.deckB.audio.removeEventListener(type, listener, options);
  }

  // EQ Methods
  setEqBand(index: number, gainDb: number): void {
    if (index >= 0 && index < this.eqFilters.length) {
      const clamped = Math.max(-12, Math.min(12, gainDb));
      const filter = this.eqFilters[index];
      const ctx = this.ensureContext();
      filter.gain.setTargetAtTime(clamped, ctx.currentTime, 0.015);
    }
  }

  applyEqPreset(preset: EqPreset): void {
    preset.bands.forEach((gain, i) => this.setEqBand(i, gain));
  }

  setEqEnabled(enabled: boolean): void {
    this.eqFilters.forEach(filter => {
      if (!enabled) {
        const ctx = this.ensureContext();
        filter.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      }
    });
  }

  // Analyser data for visualizations (reuses pre-allocated buffer to avoid GC pressure)
  getFrequencyData(): Uint8Array {
    if (!this.analyserNode || isVisualSleep()) return this.emptyFreqData;
    if (!this.visualizerFreqData || this.visualizerFreqData.length !== this.analyserNode.frequencyBinCount) {
      this.visualizerFreqData = new Uint8Array(this.analyserNode.frequencyBinCount);
    }
    this.analyserNode.getByteFrequencyData(this.visualizerFreqData);
    return this.visualizerFreqData;
  }

  getTimeDomainData(): Uint8Array {
    if (!this.analyserNode) return new Uint8Array(0);
    const data = new Uint8Array(this.analyserNode.frequencyBinCount);
    this.analyserNode.getByteTimeDomainData(data);
    return data;
  }

  get isPlaying(): boolean {
    return !this.activeAudioElement.paused && !this.activeAudioElement.ended && this.activeAudioElement.readyState > 1;
  }

  // Multi-band audio energy analysis for dynamic living ambient background (zero-allocation)
  getAudioEnergy(): { bass: number; mid: number; high: number; overall: number } {
    if (!this.analyserNode || this.activeAudioElement.paused || isVisualSleep()) {
      return { bass: 0, mid: 0, high: 0, overall: 0 };
    }
    if (!this.energyFreqData) {
      this.energyFreqData = new Uint8Array(16);
    }
    const data = this.energyFreqData;
    this.analyserNode.getByteFrequencyData(data);

    // Sub-bass & kick (bins 0, 1: 0-680Hz)
    const bass = (data[0] + data[1]) / 510;
    // Low mids & vocal presence & snare (bins 2, 3, 4, 5: 680-2000Hz)
    const mid = (data[2] + data[3] + data[4] + data[5]) / 1020;
    // Highs & hi-hats (bins 6, 7, 8, 9: 2000-4500Hz)
    const high = (data[6] + data[7] + data[8] + data[9]) / 1020;
    const overall = (bass + bass + mid + high) / 4;

    return { bass, mid, high, overall };
  }

  // Bass kick energy normalized 0.0 to 1.0 (sub-bass 30-150Hz)
  getBassEnergy(): number {
    return this.getAudioEnergy().bass;
  }

  get currentTime(): number {
    const t = this.activeAudioElement.currentTime;
    return Number.isFinite(t) && t >= 0 ? t : 0;
  }

  get duration(): number {
    const d = this.activeAudioElement.duration;
    return Number.isFinite(d) && d > 0 ? d : 0;
  }

  get paused(): boolean {
    return this.activeAudioElement.paused;
  }

  setMediaSessionHandlers(handlers: MediaSessionHandlersInput): void {
    this.mediaSessionHandlers = { ...handlers };
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (this.mediaSessionHandlersRegistered) return;

    try {
      navigator.mediaSession.setActionHandler('play', () => {
        this.mediaSessionHandlers.onPlay?.();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        this.mediaSessionHandlers.onPause?.();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        this.mediaSessionHandlers.onNext?.();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        this.mediaSessionHandlers.onPrev?.();
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime != null && Number.isFinite(details.seekTime)) {
          this.mediaSessionHandlers.onSeek?.(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        this.mediaSessionHandlers.onPause?.();
      });
      this.mediaSessionHandlersRegistered = true;
    } catch (err) {
      console.warn('[AudioEngine] setMediaSessionHandlers failed:', err);
    }
  }

  setMediaSessionMetadata(metadata: MediaSessionMetadataInput): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    try {
      const artworks = formatHighResArtwork(metadata.artworkUrl);
      navigator.mediaSession.metadata = new MediaMetadata({
        title: metadata.title || 'Unknown Track',
        artist: metadata.artist || 'Unknown Artist',
        album: metadata.album || 'Otofy',
        artwork: artworks,
      });
    } catch (err) {
      console.warn('[AudioEngine] setMediaSessionMetadata failed:', err);
    }
  }

  // Setup media session
  setupMediaSession(
    metadata: MediaSessionMetadataInput,
    handlers: MediaSessionHandlersInput
  ): void {
    this.setMediaSessionHandlers(handlers);
    this.setMediaSessionMetadata(metadata);
  }

  updateMediaSessionPosition(position: number, duration: number, _isPlaying: boolean = true): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) {
      return;
    }
    try {
      const rawRate = this.activeAudioElement.playbackRate;
      const playbackRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1;
      if (
        Number.isFinite(duration) &&
        duration > 0 &&
        Number.isFinite(position) &&
        position >= 0 &&
        position <= duration &&
        playbackRate > 0
      ) {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate,
          position,
        });
      }
    } catch {
      // ignore invalid state
    }
  }

  setPlaybackState(state: 'none' | 'paused' | 'playing'): void {
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = state;
        this.updateMediaSessionPosition(this.currentTime, this.duration, state === 'playing');
      } catch {}
    }
  }

  getVisualizerBars(barCount: number = 18): number[] {
    const defaultBars = [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2];
    if (!this.analyserNode || !this.isInitialized) {
      return defaultBars;
    }
    if (!this.visualizerFreqData || this.visualizerFreqData.length !== this.analyserNode.frequencyBinCount) {
      this.visualizerFreqData = new Uint8Array(this.analyserNode.frequencyBinCount);
    }
    this.analyserNode.getByteFrequencyData(this.visualizerFreqData);

    const binRanges = [
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 6],
      [7, 8],
      [9, 11],
      [12, 15],
      [16, 20],
      [21, 26],
      [27, 33],
      [34, 41],
      [42, 50],
      [51, 60],
      [61, 70],
      [71, 80],
      [81, 92]
    ];

    const stepHeights = [2, 4, 6, 8, 10, 12, 14];
    const bandWeights = [
      0.88, 0.90, 0.94, 0.98, 1.02,
      1.06, 1.12, 1.18, 1.24, 1.30,
      1.36, 1.42, 1.48, 1.54, 1.62,
      1.70, 1.80, 1.95
    ];

    const result: number[] = [];
    const maxStepsIdx = stepHeights.length - 1;

    for (let i = 0; i < barCount; i++) {
      const range = binRanges[i] || [i, i];
      let sum = 0;
      let count = 0;
      for (let b = range[0]; b <= range[1]; b++) {
        sum += this.visualizerFreqData[b];
        count++;
      }
      const avg = sum / Math.max(1, count);

      const activeVal = Math.max(0, avg - 25);
      const weight = bandWeights[i] || 1.0;
      const amplified = activeVal / (1 / weight);

      const norm = Math.max(0, Math.min(1.0, amplified / 215));

      const shaped = Math.pow(norm, 1.4);
      const stepIdx = Math.floor(shaped / (1 / maxStepsIdx));
      const clampedIdx = Math.max(0, Math.min(maxStepsIdx, stepIdx));
      result.push(stepHeights[clampedIdx]);
    }

    return result;
  }

  destroy(): void {
    this.wantsPlaying = false;
    this.cancelIdleSuspend();
    this.clearCrossfadeTimer();
    this.isCrossfadePreparing = false;
    this.isLoadingTrack = false;
    this.onFatalMediaError = null;
    this.mediaSessionHandlers = {};
    this.mediaSessionHandlersRegistered = false;
    if (this.deviceChangeHandler && typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
      try {
        navigator.mediaDevices.removeEventListener('devicechange', this.deviceChangeHandler);
      } catch {}
    }
    this.deviceChangeHandler = null;
    if (this.ctx && this.contextStateHandler) {
      try {
        this.ctx.removeEventListener('statechange', this.contextStateHandler);
      } catch {}
    }
    this.contextStateHandler = null;
    this.stopAndUnloadDeck(this.deckA);
    this.stopAndUnloadDeck(this.deckB);
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close();
    }
    this.isInitialized = false;
    this.eqFilters = [];
    this.deckA.source = null;
    this.deckA.gain = null;
    this.deckB.source = null;
    this.deckB.gain = null;
    this.masterGainNode = null;
    this.analyserNode = null;
    this.visualizerFreqData = null;
    this.energyFreqData = null;
    this.limiterNode = null;
    this.ctx = null;
  }
}

// Singleton
export const audioEngine = new AudioEngine();
export default audioEngine;
