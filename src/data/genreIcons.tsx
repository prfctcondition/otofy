import React from 'react';

export interface GenreGlyphProps {
  className?: string;
}

type GenreGlyphComponent = React.FC<GenreGlyphProps>;

const svgBaseProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.85,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
};

// --- Core Waveforms & Oscillators ---

const SineGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 12c2.25-6.5 6.75-6.5 9 0s6.75 6.5 9 0" />
    <line x1="3" y1="18.5" x2="21" y2="18.5" />
  </svg>
);

const DoubleSineGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 12c2.2-5.5 5.8-5.5 9 0s6.8 5.5 9 0" />
    <path d="M3 12c2.2 5.5 5.8 5.5 9 0s6.8-5.5 9 0" />
  </svg>
);

const SawGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 16.5L9 6.5v10l6-10v10l6-10v10" />
  </svg>
);

const SquareGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 16.5h3v-9h6v9h6v-9h3" />
  </svg>
);

const PulseWidthGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 16.5h2v-9h7v9h3v-9h3v9h3" />
  </svg>
);

const TriangleGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 15.5l4.5-8L12 15.5l4.5-8L21 15.5" />
  </svg>
);

const FmWaveGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M2.5 12c2-6 4.5-6 6 0s3 6 4 0 2-6 2.75 0 1.75 6 2.5 0 1.5-6 2.25 0" />
    <line x1="2.5" y1="19" x2="21.5" y2="19" />
  </svg>
);

const SubDropGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 7c3 0 4.5 9 7.5 9s3.5-7 6-7 2.5 8 4.5 8" />
    <line x1="3" y1="19.5" x2="21" y2="19.5" />
  </svg>
);

const NoiseWaveGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 13l2-5 2 8 2-10 2 9 2-7 2 6 2-8 2 6 2-3" />
  </svg>
);

// --- Transients, Distortion & Harmonics ---

const TransientGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="2.5" y1="12" x2="7.5" y2="12" />
    <path d="M7.5 12L10 4.5l2 15 2.5-10.5 2 3" />
    <line x1="16.5" y1="12" x2="21.5" y2="12" />
  </svg>
);

const DualPeakGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M2.5 14h2.5l2-8 2 10 1.5-2h3l2-8 2 10 1.5-2h2.5" />
  </svg>
);

const ClippingGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 12l2.5-5h4l5 10h4L21 12" />
    <line x1="4" y1="4" x2="10" y2="4" />
    <line x1="14" y1="20" x2="20" y2="20" />
  </svg>
);

const HarmonicSeriesGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4" y1="5" x2="4" y2="19" />
    <line x1="8" y1="8" x2="8" y2="19" />
    <line x1="12" y1="10.5" x2="12" y2="19" />
    <line x1="16" y1="13" x2="16" y2="19" />
    <line x1="20" y1="15.5" x2="20" y2="19" />
  </svg>
);

const WaveformGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4" y1="10" x2="4" y2="14" />
    <line x1="8" y1="6.5" x2="8" y2="17.5" />
    <line x1="12" y1="4" x2="12" y2="20" />
    <line x1="16" y1="6.5" x2="16" y2="17.5" />
    <line x1="20" y1="10" x2="20" y2="14" />
  </svg>
);

const EqBarsGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="5" y1="19" x2="5" y2="11" />
    <line x1="9.6" y1="19" x2="9.6" y2="5" />
    <line x1="14.4" y1="19" x2="14.4" y2="9" />
    <line x1="19" y1="19" x2="19" y2="13" />
  </svg>
);

const DecayTailGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4.5" y1="5" x2="4.5" y2="19" />
    <line x1="9" y1="7.5" x2="9" y2="16.5" />
    <line x1="13.5" y1="9.5" x2="13.5" y2="14.5" />
    <line x1="18" y1="11" x2="18" y2="13" />
  </svg>
);

// --- Filters & Envelopes ---

const LowPassGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 8h6.5c3 0 4.5 3.5 6.5 9.5l5 1" />
    <line x1="3" y1="18.5" x2="21" y2="18.5" />
  </svg>
);

const HighPassGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 18.5l5-1c2-6 3.5-9.5 6.5-9.5H21" />
    <line x1="3" y1="18.5" x2="21" y2="18.5" />
  </svg>
);

const BandPassGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 18c4 0 5.5-11 9-11s5 11 9 11" />
    <line x1="3" y1="18" x2="21" y2="18" />
  </svg>
);

const ResonantPeakGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 14h6l2.5-8.5L14 17l2.5 1H21" />
    <line x1="3" y1="18" x2="21" y2="18" />
  </svg>
);

const AdsrGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 18L7.5 6l4 6.5h5L21 18" />
    <line x1="3" y1="18" x2="21" y2="18" />
  </svg>
);

const RampUpGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M4 18c7 0 12-5 16-12" />
    <line x1="4" y1="18" x2="20" y2="18" />
    <line x1="20" y1="6" x2="20" y2="18" />
  </svg>
);

const RampDownGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M4 6c4 7 9 12 16 12" />
    <line x1="4" y1="6" x2="4" y2="18" />
    <line x1="4" y1="18" x2="20" y2="18" />
  </svg>
);

// --- Rhythm, Sequencers & Harmony ---

const BrokenBeatGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4.5" y1="10" x2="4.5" y2="18" />
    <line x1="9.5" y1="5" x2="9.5" y2="14" />
    <line x1="14.5" y1="9" x2="14.5" y2="19" />
    <line x1="19.5" y1="6" x2="19.5" y2="13" />
  </svg>
);

const TripletsGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="6" y1="6.5" x2="18" y2="6.5" />
    <line x1="6" y1="10" x2="6" y2="18" />
    <line x1="12" y1="10" x2="12" y2="18" />
    <line x1="18" y1="10" x2="18" y2="18" />
  </svg>
);

const FourOnFloorGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4" y1="19" x2="20" y2="19" />
    <line x1="5.5" y1="10" x2="5.5" y2="16" />
    <line x1="9.8" y1="10" x2="9.8" y2="16" />
    <line x1="14.2" y1="10" x2="14.2" y2="16" />
    <line x1="18.5" y1="10" x2="18.5" y2="16" />
  </svg>
);

const OffBeatGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4.5" y1="14" x2="4.5" y2="19" />
    <line x1="9.5" y1="5.5" x2="9.5" y2="12.5" />
    <line x1="14.5" y1="14" x2="14.5" y2="19" />
    <line x1="19.5" y1="5.5" x2="19.5" y2="12.5" />
  </svg>
);

const StepGridGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <rect x="4.5" y="5.5" width="5.5" height="4.5" rx="1" />
    <rect x="14" y="5.5" width="5.5" height="4.5" rx="1" />
    <rect x="4.5" y="14" width="5.5" height="4.5" rx="1" />
    <line x1="14" y1="16.25" x2="19.5" y2="16.25" />
  </svg>
);

const MatrixDotsGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="6" cy="7.5" r="1.25" />
    <circle cx="12" cy="7.5" r="1.25" />
    <circle cx="18" cy="7.5" r="1.25" />
    <line x1="6" y1="15.5" x2="11" y2="15.5" />
    <line x1="14.5" y1="15.5" x2="18.5" y2="15.5" />
  </svg>
);

const ArpeggioGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4" y1="17" x2="8" y2="17" />
    <line x1="8" y1="13.5" x2="12" y2="13.5" />
    <line x1="12" y1="10" x2="16" y2="10" />
    <line x1="16" y1="6.5" x2="20" y2="6.5" />
  </svg>
);

const ChordStackGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="5" y1="7" x2="15" y2="7" />
    <line x1="7" y1="12" x2="19" y2="12" />
    <line x1="5" y1="17" x2="16" y2="17" />
  </svg>
);

const StringsGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="4" y1="7" x2="20" y2="7" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <line x1="4" y1="17" x2="20" y2="17" />
    <circle cx="15.5" cy="12" r="1.5" />
  </svg>
);

// --- Spatial, Media & Hardware Geometry ---

const VinylGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="2" />
    <path d="M12 7a5 5 0 0 1 5 5" />
  </svg>
);

const SubRingsGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="6.5" cy="17.5" r="1.5" />
    <path d="M6.5 12a5.5 5.5 0 0 1 5.5 5.5" />
    <path d="M6.5 7.5a10 10 0 0 1 10 10" />
    <path d="M6.5 3.5a14 14 0 0 1 14 14" />
  </svg>
);

const StereoFieldGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="12" cy="12" r="1.5" />
    <path d="M8 8.5a5 5 0 0 0 0 7" />
    <path d="M16 8.5a5 5 0 0 1 0 7" />
    <path d="M5 6a8.5 8.5 0 0 0 0 12" />
    <path d="M19 6a8.5 8.5 0 0 1 0 12" />
  </svg>
);

const PhaseRingsGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="9.5" cy="12" r="5.5" />
    <circle cx="14.5" cy="12" r="5.5" />
  </svg>
);

const TapeReelGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="7.5" cy="11.5" r="3.5" />
    <circle cx="16.5" cy="11.5" r="3.5" />
    <line x1="7.5" y1="15" x2="16.5" y2="15" />
  </svg>
);

const CrossFaderGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <line x1="3" y1="12" x2="13" y2="12" />
    <line x1="17" y1="12" x2="21" y2="12" />
    <rect x="13" y="8" width="4" height="8" rx="1" />
  </svg>
);

const GlitchCutGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M3 10h6l1.5-4" />
    <path d="M13.5 18l1.5-4h6" />
    <line x1="10.5" y1="6" x2="13.5" y2="18" />
  </svg>
);

const RadarSweepGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="1.2" />
    <line x1="12" y1="12" x2="18" y2="6.5" />
  </svg>
);

const HorizonGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <path d="M5 16a7 7 0 0 1 14 0" />
    <line x1="3" y1="16" x2="21" y2="16" />
    <line x1="7" y1="19.5" x2="17" y2="19.5" />
  </svg>
);

const FocusRingGlyph: GenreGlyphComponent = ({ className = 'w-4 h-4 shrink-0' }) => (
  <svg {...svgBaseProps} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="3.5" />
  </svg>
);

export const GENRE_GLYPHS = {
  sine: SineGlyph,
  doubleSine: DoubleSineGlyph,
  saw: SawGlyph,
  square: SquareGlyph,
  pulseWidth: PulseWidthGlyph,
  triangle: TriangleGlyph,
  fmWave: FmWaveGlyph,
  subDrop: SubDropGlyph,
  noiseWave: NoiseWaveGlyph,
  transient: TransientGlyph,
  dualPeak: DualPeakGlyph,
  clipping: ClippingGlyph,
  harmonicSeries: HarmonicSeriesGlyph,
  waveform: WaveformGlyph,
  eqBars: EqBarsGlyph,
  decayTail: DecayTailGlyph,
  lowPass: LowPassGlyph,
  highPass: HighPassGlyph,
  bandPass: BandPassGlyph,
  resonantPeak: ResonantPeakGlyph,
  adsr: AdsrGlyph,
  rampUp: RampUpGlyph,
  rampDown: RampDownGlyph,
  brokenBeat: BrokenBeatGlyph,
  triplets: TripletsGlyph,
  fourOnFloor: FourOnFloorGlyph,
  offBeat: OffBeatGlyph,
  stepGrid: StepGridGlyph,
  matrixDots: MatrixDotsGlyph,
  arpeggio: ArpeggioGlyph,
  chordStack: ChordStackGlyph,
  strings: StringsGlyph,
  vinyl: VinylGlyph,
  subRings: SubRingsGlyph,
  stereoField: StereoFieldGlyph,
  phaseRings: PhaseRingsGlyph,
  tapeReel: TapeReelGlyph,
  crossFader: CrossFaderGlyph,
  glitchCut: GlitchCutGlyph,
  radarSweep: RadarSweepGlyph,
  horizon: HorizonGlyph,
  focusRing: FocusRingGlyph,
} as const;

export const GENRE_ICON_MAP: Record<string, GenreGlyphComponent> = {
  // Bass & Dubstep (10 unique glyphs)
  dubstep: SineGlyph,
  brostep: SawGlyph,
  riddim: SquareGlyph,
  tearout: ClippingGlyph,
  'colour-bass': SubRingsGlyph,
  'drum-and-bass': BrokenBeatGlyph,
  'liquid-dnb': DoubleSineGlyph,
  neurofunk: FmWaveGlyph,
  trap: EqBarsGlyph,
  'future-bass': AdsrGlyph,

  // Hard & Rave (9 unique glyphs)
  hardtekk: TransientGlyph,
  hardstyle: DualPeakGlyph,
  frenchcore: TripletsGlyph,
  uptempo: NoiseWaveGlyph,
  breakcore: GlitchCutGlyph,
  techno: FourOnFloorGlyph,
  'acid-techno': ResonantPeakGlyph,
  psytrance: RadarSweepGlyph,
  gabber: StepGridGlyph,

  // Electronic & Internet (12 unique glyphs)
  glitchpop: MatrixDotsGlyph,
  hyperpop: WaveformGlyph,
  digicore: ArpeggioGlyph,
  phonk: CrossFaderGlyph,
  'drift-phonk': RampUpGlyph,
  synthwave: TriangleGlyph,
  vaporwave: HorizonGlyph,
  'witch-house': HighPassGlyph,
  'uk-garage': OffBeatGlyph,
  house: VinylGlyph,
  lofi: TapeReelGlyph,
  ambient: DecayTailGlyph,

  // Rock, Metal & Alt (8 unique glyphs)
  shoegaze: StereoFieldGlyph,
  'post-punk': PhaseRingsGlyph,
  'midwest-emo': ArpeggioGlyph,
  metalcore: TransientGlyph,
  'nu-metal': StringsGlyph,
  'math-rock': OffBeatGlyph,
  grunge: ClippingGlyph,
  punk: SawGlyph,

  // Hip-Hop & Rap (6 unique glyphs)
  'cloud-rap': LowPassGlyph,
  pluggnb: ChordStackGlyph,
  'trap-metal': DualPeakGlyph,
  'boom-bap': FourOnFloorGlyph,
  grime: SquareGlyph,
  drill: SubDropGlyph,

  // Native Moods & Moments (11 unique glyphs)
  chill: SineGlyph,
  focus: FocusRingGlyph,
  workout: RampUpGlyph,
  gaming: PulseWidthGlyph,
  party: FourOnFloorGlyph,
  commute: VinylGlyph,
  energize: TransientGlyph,
  'feel good': HarmonicSeriesGlyph,
  romance: DoubleSineGlyph,
  sad: RampDownGlyph,
  sleep: HorizonGlyph,

  // Native Classic Genres (20 unique glyphs, zero overlap with Moods above)
  rock: StringsGlyph,
  'hip-hop': EqBarsGlyph,
  pop: WaveformGlyph,
  metal: ClippingGlyph,
  jazz: BrokenBeatGlyph,
  classical: ChordStackGlyph,
  'dance & electronic': StepGridGlyph,
  'indie & alternative': BandPassGlyph,
  'r&b & soul': StereoFieldGlyph,
  'k-pop': ArpeggioGlyph,
  blues: LowPassGlyph,
  latin: OffBeatGlyph,
  'reggae & caribbean': SubRingsGlyph,
  'soundtracks & musicals': AdsrGlyph,
  african: TripletsGlyph,
  arabic: TriangleGlyph,
  'bollywood & indian': PhaseRingsGlyph,
  'country & americana': TapeReelGlyph,
  decades: CrossFaderGlyph,
  'folk & acoustic': DecayTailGlyph,

  // Fallback keywords
  electronic: WaveformGlyph,
  dance: WaveformGlyph,
  trance: SawGlyph,
  electro: SquareGlyph,
  chiptune: PulseWidthGlyph,
  industrial: StepGridGlyph,
  minimal: MatrixDotsGlyph,
  'deep house': VinylGlyph,
  bassline: SubRingsGlyph,
  jungle: BrokenBeatGlyph,
  'dream pop': HorizonGlyph,
  alternative: StringsGlyph,
  indie: BandPassGlyph,
  study: FocusRingGlyph,
  night: HorizonGlyph,
};

export function getGenreIcon(iconKey?: string): GenreGlyphComponent {
  if (!iconKey) return WaveformGlyph;
  const normalized = iconKey.trim().toLowerCase();
  if (GENRE_ICON_MAP[normalized]) return GENRE_ICON_MAP[normalized];

  for (const [key, glyph] of Object.entries(GENRE_ICON_MAP)) {
    if (normalized.includes(key) || key.includes(normalized)) {
      return glyph;
    }
  }
  return WaveformGlyph;
}
