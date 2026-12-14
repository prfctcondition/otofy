import { getCatalogLocaleBundle } from './catalogTranslations/index';
import type { SupportedLanguage } from '../store/settingsStore';

export interface SubgenreFeaturedTile {
  id: string;
  name: string;
  category: string;
  accentColor: string;
  searchQuery: string;
}

export interface SubgenreDef {
  id: string;
  name: string;
  category: string;
  tagline: string;
  description: string;
  accentColor: string;
  cardGradient: string;
  searchQueries: string[];
  tags: string[];
}

export interface SubgenreCategoryGroup {
  id: string;
  title: string;
  subtitle: string;
  accentColor: string;
  items: SubgenreDef[];
}

export const SUBGENRE_CATEGORIES: SubgenreCategoryGroup[] = [
  {
    id: 'bass-dubstep',
    title: 'Bass & Dubstep',
    subtitle: 'Sub-bass pressure, Filthy wobbles, 140–175 BPM rollers and melodic drops',
    accentColor: '#7C3AED',
    items: [
      {
        id: 'dubstep',
        name: 'Dubstep',
        category: 'Bass & Dubstep',
        tagline: 'Deep 140 BPM sub-bass weight & half-time grooves',
        description: 'Classic UK sound-system low end, cavernous reverb, wobble basslines, and heavy half-step percussion.',
        accentColor: '#7C3AED',
        cardGradient: 'from-violet-600 via-purple-700 to-indigo-950',
        searchQueries: ['dubstep mix', 'uk dubstep deep bass'],
        tags: ['140 BPM', 'Sub-Bass', 'Half-Time', 'Sound System'],
      },
      {
        id: 'brostep',
        name: 'Brostep',
        category: 'Bass & Dubstep',
        tagline: 'Aggressive FM growls, festival drops & razor leads',
        description: 'High-impact mid-range bass design, metallic shrieks, and explosive arena-sized dubstep anthems.',
        accentColor: '#9333EA',
        cardGradient: 'from-purple-600 via-fuchsia-700 to-slate-950',
        searchQueries: ['brostep dubstep', 'heavy festival dubstep'],
        tags: ['FM Growls', 'Festival', 'Heavy Drops', '2010s Bass'],
      },
      {
        id: 'riddim',
        name: 'Riddim',
        category: 'Bass & Dubstep',
        tagline: 'Hypnotic swung square-waves & relentless headbanging',
        description: 'Minimal, repetitive, ultra-groovy bass loops built around chopped square-wave stabs and doubles.',
        accentColor: '#6366F1',
        cardGradient: 'from-indigo-600 via-violet-800 to-zinc-950',
        searchQueries: ['riddim dubstep', 'trench riddim bass'],
        tags: ['Square Bass', 'Doubles', 'Chops', 'Underground'],
      },
      {
        id: 'tearout',
        name: 'Tearout',
        category: 'Bass & Dubstep',
        tagline: 'Maximum distortion, machine-gun snares & pure chaos',
        description: 'Relentless wall-of-sound bass music pushing sound design to industrial, aggressive extremes.',
        accentColor: '#DC2626',
        cardGradient: 'from-red-600 via-rose-800 to-neutral-950',
        searchQueries: ['tearout dubstep', 'heavy tearout bass'],
        tags: ['Machine-Gun Snares', 'Industrial', 'Extreme Bass', 'Moshpit'],
      },
      {
        id: 'colour-bass',
        name: 'Colour Bass',
        category: 'Bass & Dubstep',
        tagline: 'Harmonic vocoded growls & kaleidoscopic melodies',
        description: 'Chromatic pitch-mapped bass music fusing heavy dubstep energy with shimmering chord progressions.',
        accentColor: '#06B6D4',
        cardGradient: 'from-cyan-500 via-indigo-600 to-purple-900',
        searchQueries: ['colour bass dubstep', 'melodic riddim colour bass'],
        tags: ['Harmonic', 'Vocoder', 'Chords', 'Melodic Bass'],
      },
      {
        id: 'drum-and-bass',
        name: 'Drum & Bass',
        category: 'Bass & Dubstep',
        tagline: 'Rolling 174 BPM breakbeats & punchy basslines',
        description: 'High-velocity breakbeat science spanning dancefloor anthems, jungle roots, and modern rollers.',
        accentColor: '#2563EB',
        cardGradient: 'from-blue-600 via-indigo-700 to-slate-950',
        searchQueries: ['drum and bass', 'dnb rollers mix'],
        tags: ['174 BPM', 'Breakbeat', 'Rollers', 'Dancefloor'],
      },
      {
        id: 'liquid-dnb',
        name: 'Liquid DnB',
        category: 'Bass & Dubstep',
        tagline: 'Lush pads, soulful vocals & uplifting fast breaks',
        description: 'Smooth atmospheric drum & bass driven by warm sub-bass, Rhodes keys, and emotive vocal hooks.',
        accentColor: '#0EA5E9',
        cardGradient: 'from-sky-500 via-blue-700 to-indigo-950',
        searchQueries: ['liquid drum and bass', 'liquicity liquid dnb'],
        tags: ['Atmospheric', 'Soulful', 'Smooth', 'Late Night'],
      },
      {
        id: 'neurofunk',
        name: 'Neurofunk',
        category: 'Bass & Dubstep',
        tagline: 'Surgical Reese basses & cybernetic tech-step drums',
        description: 'Dark, technical drum & bass engineered with razor-sharp reese modulation and sci-fi tension.',
        accentColor: '#10B981',
        cardGradient: 'from-emerald-600 via-teal-800 to-zinc-950',
        searchQueries: ['neurofunk dnb', 'dark neurofunk mix'],
        tags: ['Reese Bass', 'Techstep', 'Cyberpunk', 'Technical'],
      },
      {
        id: 'trap',
        name: 'Trap',
        category: 'Bass & Dubstep',
        tagline: 'Thundering 808 glides, crisp hi-hat rolls & brass stabs',
        description: 'Festival electronic trap & hybrid bass blending Southern hip-hop drums with massive synth drops.',
        accentColor: '#F59E0B',
        cardGradient: 'from-amber-500 via-orange-700 to-stone-950',
        searchQueries: ['edm trap bass', 'hybrid trap mix'],
        tags: ['808s', 'Hi-Hat Rolls', 'Hybrid', 'Festival'],
      },
      {
        id: 'future-bass',
        name: 'Future Bass',
        category: 'Bass & Dubstep',
        tagline: 'Detuned supersaws, lush vocal chops & euphoric lifts',
        description: 'Emotional electronic anthems overflowing with pitch-bent synth chords, crisp snares, and bright drops.',
        accentColor: '#EC4899',
        cardGradient: 'from-pink-500 via-purple-600 to-indigo-900',
        searchQueries: ['future bass melodic', 'future bass chill mix'],
        tags: ['Supersaws', 'Vocal Chops', 'Euphoric', 'Melodic'],
      },
    ],
  },
  {
    id: 'hard-rave',
    title: 'Hard & Rave',
    subtitle: 'High-BPM warehouse kicks, distorted euphoric leads & relentless underground energy',
    accentColor: '#EF4444',
    items: [
      {
        id: 'hardtekk',
        name: 'Hardtekk',
        category: 'Hard & Rave',
        tagline: 'Punchy German underground kicks & raw rave loops',
        description: 'Driving 160+ BPM tekno-derived club sound built on rubbery kicks, off-beat bass, and dark samples.',
        accentColor: '#EF4444',
        cardGradient: 'from-red-600 via-zinc-800 to-neutral-950',
        searchQueries: ['hardtekk', 'hardtekk rave mix'],
        tags: ['165 BPM', 'Tekk', 'Underground', 'Warehouse'],
      },
      {
        id: 'hardstyle',
        name: 'Hardstyle',
        category: 'Hard & Rave',
        tagline: 'Reverse bass, pitched kicks & soaring rave anthems',
        description: 'Massive stadium melodies colliding with crunching distorted kicks across euphoric and rawstyle.',
        accentColor: '#F97316',
        cardGradient: 'from-orange-500 via-red-700 to-zinc-950',
        searchQueries: ['hardstyle', 'euphoric raw hardstyle'],
        tags: ['150 BPM', 'Reverse Bass', 'Rawstyle', 'Festival'],
      },
      {
        id: 'frenchcore',
        name: 'Frenchcore',
        category: 'Hard & Rave',
        tagline: '200 BPM off-beat bass & classical-meets-rave leads',
        description: 'High-speed hardcore driven by bouncy off-beat kicks, melodic pianos, and relentless rave momentum.',
        accentColor: '#E11D48',
        cardGradient: 'from-rose-600 via-red-800 to-slate-950',
        searchQueries: ['frenchcore', 'frenchcore sefa dr peacock'],
        tags: ['200 BPM', 'Off-Beat Kick', 'Melodic Hardcore', 'Rave'],
      },
      {
        id: 'uptempo',
        name: 'Uptempo',
        category: 'Hard & Rave',
        tagline: 'Piep-kicks, 200+ BPM adrenaline & uncompromising power',
        description: 'Extreme Dutch hardcore featuring screaming high-pitched kicks, rapid edits, and peak-hour chaos.',
        accentColor: '#B91C1C',
        cardGradient: 'from-red-700 via-rose-900 to-black',
        searchQueries: ['uptempo hardcore', 'uptempo kicks mix'],
        tags: ['210 BPM', 'Piep Kicks', 'Extreme', 'Hardcore'],
      },
      {
        id: 'breakcore',
        name: 'Breakcore',
        category: 'Hard & Rave',
        tagline: 'Hyper-chopped Amen breaks, glitches & frantic beauty',
        description: 'Razor-sliced breakbeats colliding with lush pads, anime samples, and unpredictable IDM rhythms.',
        accentColor: '#D946EF',
        cardGradient: 'from-fuchsia-600 via-purple-800 to-slate-950',
        searchQueries: ['breakcore', 'breakcore amen break mix'],
        tags: ['Amen Break', 'Glitch', 'IDM', 'Hyper-Fast'],
      },
      {
        id: 'techno',
        name: 'Techno',
        category: 'Hard & Rave',
        tagline: 'Hypnotic warehouse percussion & relentless 4/4 drive',
        description: 'Deep Berlin-inspired rhythms, industrial clangs, driving sub-bass, and peak-time club energy.',
        accentColor: '#475569',
        cardGradient: 'from-slate-600 via-zinc-800 to-black',
        searchQueries: ['hard techno industrial', 'melodic warehouse techno'],
        tags: ['4/4 Drive', 'Warehouse', 'Hypnotic', 'Club'],
      },
      {
        id: 'acid-techno',
        name: 'Acid Techno',
        category: 'Hard & Rave',
        tagline: 'Squelching TB-303 resonance & raw warehouse sweat',
        description: 'Modulated 303 acid lines twisting over pounding techno kicks and relentless strobe-lit grooves.',
        accentColor: '#84CC16',
        cardGradient: 'from-lime-500 via-emerald-800 to-zinc-950',
        searchQueries: ['acid techno 303', 'acid rave techno'],
        tags: ['TB-303', 'Acid', 'Resonance', 'Oldschool Rave'],
      },
      {
        id: 'psytrance',
        name: 'Psytrance',
        category: 'Hard & Rave',
        tagline: 'Galloping rolling basslines & fractal synth journeys',
        description: 'Hypnotic psychedelic trance filled with triplet grooves, alien squelches, and forest-rave energy.',
        accentColor: '#14B8A6',
        cardGradient: 'from-teal-500 via-cyan-800 to-indigo-950',
        searchQueries: ['psytrance', 'progressive psytrance mix'],
        tags: ['Rolling Bass', 'Triplets', 'Psychedelic', '142 BPM'],
      },
      {
        id: 'gabber',
        name: 'Gabber',
        category: 'Hard & Rave',
        tagline: '90s Rotterdam overdriven 909 kicks & raw rave spirit',
        description: 'Classic and modern hardcore techno rooted in distorted TR-909 kicks, Hoover synths, and pure speed.',
        accentColor: '#EA580C',
        cardGradient: 'from-orange-600 via-stone-800 to-black',
        searchQueries: ['gabber hardcore', 'early gabber 90s hardcore'],
        tags: ['TR-909', 'Rotterdam', 'Oldschool', 'Hardcore'],
      },
    ],
  },
  {
    id: 'electronic-internet',
    title: 'Electronic & Internet',
    subtitle: 'Digital-native aesthetics, neon retro-futurism, phonk drift and nocturnal club cuts',
    accentColor: '#EC4899',
    items: [
      {
        id: 'glitchpop',
        name: 'Glitchpop',
        category: 'Electronic & Internet',
        tagline: 'Bitcrushed hooks, stuttered vocals & bright hyper-melodies',
        description: 'Playful electronic pop packed with granular chops, chiptune textures, and crisp bass drops.',
        accentColor: '#EC4899',
        cardGradient: 'from-pink-500 via-rose-600 to-indigo-900',
        searchQueries: ['glitchpop', 'glitch pop electronic'],
        tags: ['Bitcrush', 'Vocal Chops', 'Vibrant', 'Digital Pop'],
      },
      {
        id: 'hyperpop',
        name: 'Hyperpop',
        category: 'Electronic & Internet',
        tagline: 'Pitch-shifted vocals, blown-out 808s & maximalist pop',
        description: 'Genre-bending internet pop pushing Auto-Tune, bubblegum synths, and chaotic bass to the limit.',
        accentColor: '#E879F9',
        cardGradient: 'from-fuchsia-500 via-pink-600 to-purple-950',
        searchQueries: ['hyperpop', 'hyperpop playlist'],
        tags: ['Maximalist', 'PC Music', 'Distorted 808', 'Autotune'],
      },
      {
        id: 'digicore',
        name: 'Digicore',
        category: 'Electronic & Internet',
        tagline: 'SoundCloud-born cyber-rap melodies & bit-crushed angst',
        description: 'Underground digital wave blending emo trap cadence, pluggnb chords, and hyperpop production.',
        accentColor: '#38BDF8',
        cardGradient: 'from-sky-500 via-indigo-600 to-purple-950',
        searchQueries: ['digicore', 'digicore soundcloud'],
        tags: ['SoundCloud', 'Cyber-Rap', 'Glitch', 'Underground'],
      },
      {
        id: 'phonk',
        name: 'Phonk',
        category: 'Electronic & Internet',
        tagline: 'Memphis cassette grit, dark chops & smoky 808s',
        description: 'Lo-fi Southern underground sampling, eerie jazz loops, and vinyl-crackle trunk bass.',
        accentColor: '#9F1239',
        cardGradient: 'from-rose-700 via-stone-800 to-black',
        searchQueries: ['phonk underground', 'rare phonk memphis'],
        tags: ['Memphis', 'Cassette', 'Dark 808', 'Underground'],
      },
      {
        id: 'drift-phonk',
        name: 'Drift Phonk',
        category: 'Electronic & Internet',
        tagline: 'Distorted cowbells, turbo 808s & midnight street speed',
        description: 'High-octane cowbell melodies, clipped basslines, and relentless adrenaline for night drives.',
        accentColor: '#E11D48',
        cardGradient: 'from-rose-600 via-red-700 to-zinc-950',
        searchQueries: ['drift phonk', 'aggressive drift phonk'],
        tags: ['Cowbell', 'Night Drive', 'Clipped 808', 'High Energy'],
      },
      {
        id: 'synthwave',
        name: 'Synthwave',
        category: 'Electronic & Internet',
        tagline: 'Analog 80s neon skylines, Juno pads & outrun drive',
        description: 'Retro-futuristic synth arpeggios, gated reverb snares, and nostalgic midnight highway soundtracks.',
        accentColor: '#C026D3',
        cardGradient: 'from-fuchsia-600 via-purple-700 to-indigo-950',
        searchQueries: ['synthwave retrowave', 'outrun synthwave'],
        tags: ['80s Analog', 'Outrun', 'Neon', 'Retrowave'],
      },
      {
        id: 'vaporwave',
        name: 'Vaporwave',
        category: 'Electronic & Internet',
        tagline: 'Slowed mallsoft, VHS haze & surreal nostalgic loops',
        description: 'Dreamy pitched-down 80s funk and city-pop samples drenched in tape echo and retro surrealism.',
        accentColor: '#2DD4BF',
        cardGradient: 'from-teal-400 via-pink-500 to-indigo-900',
        searchQueries: ['vaporwave aesthetic', 'vaporwave future funk'],
        tags: ['VHS', 'Slowed', 'City Pop', 'Nostalgia'],
      },
      {
        id: 'witch-house',
        name: 'Witch House',
        category: 'Electronic & Internet',
        tagline: 'Haunted slow synths, chopped screws & occult atmosphere',
        description: 'Dark, reverb-soaked electronic music merging chopped hip-hop tempos with cold industrial pads.',
        accentColor: '#6D28D9',
        cardGradient: 'from-violet-800 via-zinc-900 to-black',
        searchQueries: ['witch house', 'dark witch house electronic'],
        tags: ['Dark Synth', 'Reverb', 'Occult', 'Slowed'],
      },
      {
        id: 'uk-garage',
        name: 'UK Garage',
        category: 'Electronic & Internet',
        tagline: 'Syncopated 2-step skip, warm organ bass & vocal chops',
        description: 'Infectious London club swing featuring shuffled hi-hats, sub-bass warmth, and soulful R&B flips.',
        accentColor: '#3B82F6',
        cardGradient: 'from-blue-500 via-cyan-700 to-slate-950',
        searchQueries: ['uk garage 2 step', 'ukg club mix'],
        tags: ['2-Step', 'Shuffle', 'London', 'Organ Bass'],
      },
      {
        id: 'house',
        name: 'House',
        category: 'Electronic & Internet',
        tagline: 'Warm 4/4 grooves, piano stabs & timeless club soul',
        description: 'From deep sunset grooves and French touch to punchy tech house built for endless dancefloors.',
        accentColor: '#0284C7',
        cardGradient: 'from-sky-500 via-blue-700 to-indigo-950',
        searchQueries: ['deep house club', 'house music mix'],
        tags: ['4/4 Groove', 'Deep House', 'Tech House', 'Club'],
      },
      {
        id: 'lofi',
        name: 'Lo-Fi',
        category: 'Electronic & Internet',
        tagline: 'Warm vinyl crackle, dusty jazz chords & study calm',
        description: 'Gentle boom-bap drum swing and tape-saturated Rhodes keys crafted for late-night focus and rest.',
        accentColor: '#F59E0B',
        cardGradient: 'from-amber-500 via-orange-700 to-stone-900',
        searchQueries: ['lofi hip hop chill beats', 'lofi study beats'],
        tags: ['Study', 'Vinyl', 'Chillhop', 'Tape'],
      },
      {
        id: 'ambient',
        name: 'Ambient',
        category: 'Electronic & Internet',
        tagline: 'Weightless textures, harmonic drift & deep space calm',
        description: 'Beatless soundscapes, granular drones, and restorative acoustic-electronic atmospheres.',
        accentColor: '#14B8A6',
        cardGradient: 'from-teal-600 via-cyan-800 to-slate-950',
        searchQueries: ['ambient soundscapes', 'dark space ambient'],
        tags: ['Focus', 'Drone', 'Soundscape', 'Meditation'],
      },
    ],
  },
  {
    id: 'rock-metal-alt',
    title: 'Rock, Metal & Alt',
    subtitle: 'Walls of fuzz, jagged math riffs, heavy breakdowns & raw garage spirit',
    accentColor: '#64748B',
    items: [
      {
        id: 'shoegaze',
        name: 'Shoegaze',
        category: 'Rock, Metal & Alt',
        tagline: 'Dreamy walls of guitar fuzz & buried ethereal vocals',
        description: 'Lush chorus-drenched distortion, glide guitars, and hazy melancholic beauty.',
        accentColor: '#8B5CF6',
        cardGradient: 'from-violet-500 via-slate-700 to-zinc-950',
        searchQueries: ['shoegaze dream pop', 'modern shoegaze'],
        tags: ['Dream Pop', 'Fuzz', 'Reverb', 'Atmospheric'],
      },
      {
        id: 'post-punk',
        name: 'Post-Punk',
        category: 'Rock, Metal & Alt',
        tagline: 'Chorus basslines, cold drum machines & nocturnal edge',
        description: 'Driving bass-led grooves, angular guitars, and moody baritone vocals from bleak city nights.',
        accentColor: '#475569',
        cardGradient: 'from-slate-700 via-zinc-800 to-black',
        searchQueries: ['post punk darkwave', 'russian post punk'],
        tags: ['Darkwave', 'Coldwave', 'Chorus Bass', 'Moody'],
      },
      {
        id: 'midwest-emo',
        name: 'Midwest Emo',
        category: 'Rock, Metal & Alt',
        tagline: 'Twinkly tapped guitars, odd rhythms & heartfelt shouts',
        description: 'Open-tuned fingerpicking, dynamic quiet-loud surges, and deeply nostalgic indie confessionals.',
        accentColor: '#D97706',
        cardGradient: 'from-amber-600 via-stone-700 to-zinc-950',
        searchQueries: ['midwest emo', 'midwest emo twinkly riffs'],
        tags: ['Open Tuning', 'Mathy', 'Indie Emo', 'Nostalgic'],
      },
      {
        id: 'metalcore',
        name: 'Metalcore',
        category: 'Rock, Metal & Alt',
        tagline: 'Crushing breakdowns, soaring choruses & razor riffs',
        description: 'Modern heavy guitars, screamed verses, melodic hooks, and earth-shaking drop-tuned breakdowns.',
        accentColor: '#DC2626',
        cardGradient: 'from-red-700 via-stone-800 to-black',
        searchQueries: ['modern metalcore', 'metalcore bangers'],
        tags: ['Breakdowns', 'Drop Tuned', 'Heavy', 'Melodic'],
      },
      {
        id: 'nu-metal',
        name: 'Nu-Metal',
        category: 'Rock, Metal & Alt',
        tagline: 'Bouncy groove riffs, turntable scratches & raw rage',
        description: 'Downtuned groove metal colliding with hip-hop cadence, industrial synths, and 2000s adrenaline.',
        accentColor: '#78716C',
        cardGradient: 'from-stone-600 via-zinc-800 to-black',
        searchQueries: ['nu metal classics', 'nu metal revival'],
        tags: ['Groove', 'Rap-Metal', '2000s', 'Downtuned'],
      },
      {
        id: 'math-rock',
        name: 'Math Rock',
        category: 'Rock, Metal & Alt',
        tagline: 'Polyrhythmic guitar tapping & crystalline precision',
        description: 'Complex time signatures, interlocking clean guitars, and energetic instrumental storytelling.',
        accentColor: '#10B981',
        cardGradient: 'from-emerald-600 via-teal-800 to-slate-950',
        searchQueries: ['math rock', 'instrumental math rock'],
        tags: ['Odd Time', 'Guitar Tapping', 'Technical', 'Indie'],
      },
      {
        id: 'grunge',
        name: 'Grunge',
        category: 'Rock, Metal & Alt',
        tagline: 'Sludgy distortion, flannel angst & Seattle raw power',
        description: 'Heavy Sabbath-meets-punk riffs, raspy melodies, and gritty 90s alternative catharsis.',
        accentColor: '#65A30D',
        cardGradient: 'from-lime-700 via-stone-800 to-zinc-950',
        searchQueries: ['grunge rock', '90s grunge alternative'],
        tags: ['90s Alt', 'Sludge', 'Seattle', 'Raw'],
      },
      {
        id: 'punk',
        name: 'Punk',
        category: 'Rock, Metal & Alt',
        tagline: 'Fast power chords, shouted anthems & pure rebellion',
        description: 'Unfiltered three-chord velocity spanning classic street punk, skate punk, and modern post-hardcore.',
        accentColor: '#E11D48',
        cardGradient: 'from-rose-600 via-red-800 to-neutral-950',
        searchQueries: ['punk rock', 'skate punk hardcore'],
        tags: ['Fast', 'Power Chords', 'DIY', 'High Energy'],
      },
    ],
  },
  {
    id: 'hiphop-rap',
    title: 'Hip-Hop & Rap',
    subtitle: 'Hazy cloud beats, soulful pluggnb keys, gritty boom bap & razor UK/US street flows',
    accentColor: '#EA580C',
    items: [
      {
        id: 'cloud-rap',
        name: 'Cloud Rap',
        category: 'Hip-Hop & Rap',
        tagline: 'Ethereal reverb synths, dreamy 808s & floaty flows',
        description: 'Atmospheric, misty hip-hop built on ambient pads, hazy vocals, and hypnotic late-night bounce.',
        accentColor: '#8B5CF6',
        cardGradient: 'from-indigo-500 via-purple-700 to-slate-950',
        searchQueries: ['cloud rap', 'atmospheric cloud rap'],
        tags: ['Atmospheric', 'Hazy', 'Ambient Rap', 'Late Night'],
      },
      {
        id: 'pluggnb',
        name: 'Pluggnb',
        category: 'Hip-Hop & Rap',
        tagline: 'Silky R&B electric pianos, crisp plugg snares & bounce',
        description: 'Melodic underground rap blending lush 90s R&B chord progressions with breezy 808 patterns.',
        accentColor: '#F472B6',
        cardGradient: 'from-pink-500 via-purple-700 to-indigo-950',
        searchQueries: ['pluggnb', 'pluggnb melodics'],
        tags: ['R&B Chords', 'Melodic', 'Underground', 'Smooth'],
      },
      {
        id: 'trap-metal',
        name: 'Trap Metal',
        category: 'Hip-Hop & Rap',
        tagline: 'Blown-out 808s, screamed vocals & metal-punk fury',
        description: 'Pure distortion-soaked aggression fusing SoundCloud trap drums with hardcore screams.',
        accentColor: '#DC2626',
        cardGradient: 'from-red-600 via-zinc-900 to-black',
        searchQueries: ['trap metal', 'screamo trap metal'],
        tags: ['Distorted', 'Screamed', 'Aggressive', 'Mosh'],
      },
      {
        id: 'boom-bap',
        name: 'Boom Bap',
        category: 'Hip-Hop & Rap',
        tagline: 'Dusty MPC drum breaks, jazz chops & sharp lyricism',
        description: 'Golden-era and modern underground hip-hop anchored by punchy kicks, crisp snares, and bars.',
        accentColor: '#EA580C',
        cardGradient: 'from-orange-600 via-amber-800 to-stone-950',
        searchQueries: ['boom bap hip hop', 'underground boom bap'],
        tags: ['MPC', 'Jazz Samples', 'Lyrical', 'Classic'],
      },
      {
        id: 'grime',
        name: 'Grime',
        category: 'Hip-Hop & Rap',
        tagline: '140 BPM London skippy basslines & rapid-fire MCs',
        description: 'Cold square-wave eskibeat instrumentals, sharp brass hits, and relentless East London mic energy.',
        accentColor: '#0EA5E9',
        cardGradient: 'from-sky-600 via-slate-800 to-zinc-950',
        searchQueries: ['uk grime', 'grime instrumental mc'],
        tags: ['140 BPM', 'UK Rap', 'Eskibeat', 'Fast Flow'],
      },
      {
        id: 'drill',
        name: 'Drill',
        category: 'Hip-Hop & Rap',
        tagline: 'Sliding 808s, eerie pianos & tense street percussion',
        description: 'Dark minor-key melodies paired with gliding sub-bass and syncopated UK & NY drill hi-hats.',
        accentColor: '#475569',
        cardGradient: 'from-slate-600 via-zinc-800 to-black',
        searchQueries: ['uk drill', 'ny drill beats'],
        tags: ['808 Glides', 'Dark Piano', 'Syncopated', 'Street'],
      },
    ],
  },
];

export const ALL_SUBGENRES: SubgenreDef[] = SUBGENRE_CATEGORIES.flatMap((group) => group.items);

export function getSubgenreById(id: string): SubgenreDef | undefined {
  return ALL_SUBGENRES.find((item) => item.id === id);
}

export function getLocalizedSubgenre(
  idOrDef: string | SubgenreDef,
  language: SupportedLanguage
): SubgenreDef {
  const def = typeof idOrDef === 'string' ? getSubgenreById(idOrDef) : idOrDef;
  if (!def) {
    const fallbackId = typeof idOrDef === 'string' ? idOrDef : 'unknown';
    return {
      id: fallbackId,
      name: fallbackId,
      category: '',
      tagline: '',
      description: '',
      accentColor: '#6366F1',
      cardGradient: 'from-slate-600 via-zinc-800 to-black',
      searchQueries: [fallbackId],
      tags: [],
    };
  }
  if (language === 'en') {
    return def;
  }
  const bundle = getCatalogLocaleBundle(language);
  const tr = bundle?.subgenres[def.id];
  if (!tr) {
    return def;
  }
  return {
    ...def,
    category: tr.category || def.category,
    tagline: tr.tagline || def.tagline,
    description: tr.description || def.description,
    tags: Array.isArray(tr.tags) && tr.tags.length > 0 ? tr.tags : def.tags,
  };
}

export function getLocalizedSubgenreGroup(
  groupIdOrDef: string | SubgenreCategoryGroup,
  language: SupportedLanguage
): SubgenreCategoryGroup {
  const group =
    typeof groupIdOrDef === 'string'
      ? SUBGENRE_CATEGORIES.find((g) => g.id === groupIdOrDef)
      : groupIdOrDef;
  if (!group) {
    const fallbackId = typeof groupIdOrDef === 'string' ? groupIdOrDef : 'unknown';
    return {
      id: fallbackId,
      title: fallbackId,
      subtitle: '',
      accentColor: '#6366F1',
      items: [],
    };
  }
  const bundle = language === 'en' ? undefined : getCatalogLocaleBundle(language);
  const tr = bundle?.groups[group.id];
  return {
    ...group,
    title: tr?.title || group.title,
    subtitle: tr?.subtitle || group.subtitle,
    items: group.items.map((item) => getLocalizedSubgenre(item, language)),
  };
}

export function getLocalizedSubgenreCategories(
  language: SupportedLanguage
): SubgenreCategoryGroup[] {
  return SUBGENRE_CATEGORIES.map((group) => getLocalizedSubgenreGroup(group, language));
}

const FEATURED_SUBGENRE_IDS = [
  'dubstep',
  'drum-and-bass',
  'hyperpop',
  'drift-phonk',
  'hardstyle',
  'hardtekk',
  'shoegaze',
  'cloud-rap',
  'uk-garage',
  'synthwave',
  'breakcore',
  'metalcore',
  'lofi',
  'future-bass',
  'techno',
  'post-punk',
] as const;

export const HOME_FEATURED_GENRES: SubgenreFeaturedTile[] = FEATURED_SUBGENRE_IDS.map((id) => {
  const def = getSubgenreById(id)!;
  return {
    id: def.id,
    name: def.name,
    category: def.category,
    accentColor: def.accentColor,
    searchQuery: def.searchQueries[0] || def.name,
  };
});

let pendingSubgenreId: string | null = null;

export function setPendingSubgenreId(id: string | null): void {
  pendingSubgenreId = id;
}

export function consumePendingSubgenreId(): string | null {
  const id = pendingSubgenreId;
  pendingSubgenreId = null;
  return id;
}

export interface NativeCategoryMeta {
  title?: string;
  description: string;
  tags: string[];
  accentColor: string;
  iconKey?: string;
}

interface BilingualCategoryEntry {
  accentColor: string;
  en: { description: string; tags: string[] };
  ru: { description: string; tags: string[] };
}

const NATIVE_CATEGORY_ENTRIES: Record<string, BilingualCategoryEntry> = {
  chill: {
    accentColor: '#3B82F6',
    en: {
      description: 'Laid-back grooves, warm downtempo beats, and effortless late-night calm.',
      tags: ['Downtempo', 'Relaxed', 'Warm'],
    },
    ru: {
      description: 'Расслабленные грувы, мягкий даунтемпо и спокойная атмосфера для отдыха.',
      tags: ['Даунтемпо', 'Релакс', 'Спокойствие'],
    },
  },
  focus: {
    accentColor: '#6366F1',
    en: {
      description: 'Steady instrumentals, minimal electronics, and distraction-free flow states.',
      tags: ['Deep Work', 'Instrumental', 'Study'],
    },
    ru: {
      description: 'Ровные инструменталы, минималистичная электроника и музыка для глубокой работы.',
      tags: ['Учёба', 'Инструментал', 'Поток'],
    },
  },
  workout: {
    accentColor: '#F97316',
    en: {
      description: 'High-BPM adrenaline, driving basslines, and relentless gym momentum.',
      tags: ['High BPM', 'Cardio', 'Power'],
    },
    ru: {
      description: 'Высокий темп, мощный бас и заряженные ритмы для зала и пробежек.',
      tags: ['Кардио', 'Энергия', 'Спорт'],
    },
  },
  gaming: {
    accentColor: '#8B5CF6',
    en: {
      description: 'Bass-heavy drops, synthwave drives, and high-focus soundtracks for long sessions.',
      tags: ['Bass', 'Synth', 'Session'],
    },
    ru: {
      description: 'Мощные басовые дропы, синтвейв и динамичные саундтреки для игровых сессий.',
      tags: ['Бас', 'Синты', 'Драйв'],
    },
  },
  party: {
    accentColor: '#EC4899',
    en: {
      description: 'Club anthems, infectious dancefloor bangers, and non-stop weekend energy.',
      tags: ['Club', 'Dancefloor', 'Anthems'],
    },
    ru: {
      description: 'Клубные хиты, танцевальные бэнгеры и безостановочный драйв до утра.',
      tags: ['Клуб', 'Танцпол', 'Хиты'],
    },
  },
  commute: {
    accentColor: '#F59E0B',
    en: {
      description: 'Upbeat road companions, smooth hooks, and crisp rhythms for every mile.',
      tags: ['Road Trip', 'Upbeat', 'Drive'],
    },
    ru: {
      description: 'Бодрые треки, лёгкие мелодии и ровный ритм для поездок по городу и трассе.',
      tags: ['В путь', 'Ритм', 'Драйв'],
    },
  },
  energize: {
    accentColor: '#EAB308',
    en: {
      description: 'Instant lift-off with punchy hooks, bright synths, and uplifting momentum.',
      tags: ['Upbeat', 'Morning Boost', 'Bright'],
    },
    ru: {
      description: 'Мгновенный заряд бодрости: яркие синты, цепкие хуки и позитивный темп.',
      tags: ['Бодрость', 'Утро', 'Позитив'],
    },
  },
  'feel good': {
    accentColor: '#10B981',
    en: {
      description: 'Sunlit melodies, feel-good grooves, and timeless mood-lifting classics.',
      tags: ['Uplifting', 'Sunny', 'Positive'],
    },
    ru: {
      description: 'Солнечные мелодии, тёплый грув и любимые треки для отличного настроения.',
      tags: ['Позитив', 'Тепло', 'Лёгкость'],
    },
  },
  romance: {
    accentColor: '#E11D48',
    en: {
      description: 'Velvet R&B ballads, intimate acoustic songs, and slow-burning chemistry.',
      tags: ['Intimate', 'Slow Jam', 'Acoustic'],
    },
    ru: {
      description: 'Чувственный R&B, нежные баллады и тёплая акустика для особых вечеров.',
      tags: ['Лирика', 'Медляки', 'Нежность'],
    },
  },
  sad: {
    accentColor: '#64748B',
    en: {
      description: 'Melancholic piano, raw confessions, and rainy-window late-night comfort.',
      tags: ['Melancholy', 'Emotional', 'Rainy Day'],
    },
    ru: {
      description: 'Меланхоличное пианино, искренние тексты и атмосферная грусть поздней ночи.',
      tags: ['Меланхолия', 'Эмоции', 'Лирика'],
    },
  },
  sleep: {
    accentColor: '#6D28D9',
    en: {
      description: 'Weightless ambient drones, soft piano nocturnes, and deep restorative rest.',
      tags: ['Ambient', 'Soft Piano', 'Night'],
    },
    ru: {
      description: 'Невесомый эмбиент, тихое фортепиано и мягкие звуки для глубокого сна.',
      tags: ['Эмбиент', 'Ночь', 'Тишина'],
    },
  },
  rock: {
    accentColor: '#DC2626',
    en: {
      description: 'Overdriven guitars, arena anthems, and classic-to-modern riff power.',
      tags: ['Guitars', 'Anthems', 'Alternative'],
    },
    ru: {
      description: 'Драйвовые гитары, стадионные гимны и классика рока на все времена.',
      tags: ['Гитары', 'Драйв', 'Классика'],
    },
  },
  'hip-hop': {
    accentColor: '#EA580C',
    en: {
      description: 'Punchy 808s, razor-sharp lyricism, and modern street-to-chart production.',
      tags: ['808s', 'Bars', 'Beats'],
    },
    ru: {
      description: 'Качающие 808-е, острые куплеты и актуальное звучание мирового хип-хопа.',
      tags: ['808', 'Флоу', 'Биты'],
    },
  },
  pop: {
    accentColor: '#EC4899',
    en: {
      description: 'Chart-topping hooks, glossy production, and irresistible chorus melodies.',
      tags: ['Charts', 'Hooks', 'Dance-Pop'],
    },
    ru: {
      description: 'Главные хиты чартов, цепляющие припевы и блестящий современный продакшн.',
      tags: ['Чарты', 'Хиты', 'Вокал'],
    },
  },
  metal: {
    accentColor: '#991B1B',
    en: {
      description: 'Crushing riffs, double-kick thunder, and pure heavy intensity across eras.',
      tags: ['Heavy Riffs', 'Thrash', 'Modern Metal'],
    },
    ru: {
      description: 'Тяжёлые риффы, мощные ударные и бескомпромиссный метал всех направлений.',
      tags: ['Риффы', 'Хэви', 'Тяжесть'],
    },
  },
  jazz: {
    accentColor: '#2563EB',
    en: {
      description: 'Smoky brass improvisations, walking basslines, and timeless blue-note swing.',
      tags: ['Improvisation', 'Brass', 'Swing'],
    },
    ru: {
      description: 'Живая импровизация, бархатный саксофон, контрабас и классический свинг.',
      tags: ['Саксофон', 'Свинг', 'Классика'],
    },
  },
  classical: {
    accentColor: '#7C3AED',
    en: {
      description: 'Orchestral masterpieces, solo piano works, and sweeping cinematic scores.',
      tags: ['Orchestra', 'Piano', 'Timeless'],
    },
    ru: {
      description: 'Симфонические шедевры, сольное фортепиано и бессмертная академическая музыка.',
      tags: ['Оркестр', 'Фортепиано', 'Вечность'],
    },
  },
  'dance & electronic': {
    accentColor: '#06B6D4',
    en: {
      description: 'Four-on-the-floor house, festival EDM drops, and hypnotic club synths.',
      tags: ['House', 'EDM', 'Club Synths'],
    },
    ru: {
      description: 'Клубный хаус, фестивальные дропы, техно и энергичная танцевальная электроника.',
      tags: ['Хаус', 'EDM', 'Синты'],
    },
  },
  'indie & alternative': {
    accentColor: '#0D9488',
    en: {
      description: 'Jangly guitars, lo-fi confessionals, and left-of-center alt gems.',
      tags: ['Indie Rock', 'Alt', 'Dreamy'],
    },
    ru: {
      description: 'Независимая сцена, атмосферные гитары, инди-поп и свежая альтернатива.',
      tags: ['Инди', 'Альтернатива', 'Свежесть'],
    },
  },
  'r&b & soul': {
    accentColor: '#9333EA',
    en: {
      description: 'Silky vocal runs, neo-soul chords, and deeply expressive groove.',
      tags: ['Neo-Soul', 'Vocals', 'Groove'],
    },
    ru: {
      description: 'Бархатный вокал, нео-соул гармонии и чувственный ритмический грув.',
      tags: ['Нео-соул', 'Вокал', 'Грув'],
    },
  },
  'k-pop': {
    accentColor: '#D946EF',
    en: {
      description: 'Razor-tight choreography anthems, genre-blending hooks, and Seoul pop polish.',
      tags: ['Seoul', 'Idol Pop', 'Choreo'],
    },
    ru: {
      description: 'Громкие камбэки, яркие перформанс-хиты и энергия корейской поп-сцены.',
      tags: ['Сеул', 'Айдолы', 'Хиты'],
    },
  },
  blues: {
    accentColor: '#1D4ED8',
    en: {
      description: 'Soulful bent strings, 12-bar grit, and smoky Delta-to-Chicago heritage.',
      tags: ['12-Bar', 'Guitar Soul', 'Heritage'],
    },
    ru: {
      description: 'Проникновенная блюзовая гитара, 12-тактовый грув и дух старого Чикаго.',
      tags: ['Гитара', 'Классика', 'Душа'],
    },
  },
  latin: {
    accentColor: '#F59E0B',
    en: {
      description: 'Reggaeton dembow heat, salsa brass, and sun-soaked Latin rhythms.',
      tags: ['Reggaeton', 'Salsa', 'Urbano'],
    },
    ru: {
      description: 'Горячий реггетон, сальса, бачата и зажигательные латиноамериканские ритмы.',
      tags: ['Реггетон', 'Сальса', 'Танцы'],
    },
  },
  'reggae & caribbean': {
    accentColor: '#16A34A',
    en: {
      description: 'Warm off-beat skanks, deep dub echo, dancehall heat, and island soul.',
      tags: ['Roots', 'Dub', 'Dancehall'],
    },
    ru: {
      description: 'Тёплый офф-бит, глубокий даб, дэнсхолл и солнечная энергия Карибских островов.',
      tags: ['Рутс', 'Даб', 'Острова'],
    },
  },
  'soundtracks & musicals': {
    accentColor: '#0284C7',
    en: {
      description: 'Epic film scores, Broadway showstoppers, and unforgettable anime & game themes.',
      tags: ['Cinema', 'Scores', 'Stage'],
    },
    ru: {
      description: 'Эпические темы кино, бродвейские мюзиклы и культовые саундтреки игр и аниме.',
      tags: ['Кино', 'Мюзиклы', 'Игры'],
    },
  },
  african: {
    accentColor: '#15803D',
    en: {
      description: 'Afrobeats bounce, amapiano log drums, and vibrant rhythms across the continent.',
      tags: ['Afrobeats', 'Amapiano', 'Percussion'],
    },
    ru: {
      description: 'Качающий афробитс, амапиано и яркие ритмы современной африканской сцены.',
      tags: ['Афробитс', 'Амапиано', 'Ритм'],
    },
  },
  arabic: {
    accentColor: '#C2410C',
    en: {
      description: 'Middle Eastern pop hooks, oud textures, and rhythmic Levantine & Gulf grooves.',
      tags: ['Tarab', 'Arabic Pop', 'Oud'],
    },
    ru: {
      description: 'Восточный колорит, современный арабский поп и завораживающие мелодии уда.',
      tags: ['Восток', 'Арабский поп', 'Традиции'],
    },
  },
  'bollywood & indian': {
    accentColor: '#A855F7',
    en: {
      description: 'Cinematic Bollywood bangers, Punjabi beats, and lush South Asian melodies.',
      tags: ['Bollywood', 'Punjabi', 'Filmi'],
    },
    ru: {
      description: 'Яркие хиты Болливуда, панджаби-биты и мелодичная музыка Индии.',
      tags: ['Болливуд', 'Панджаби', 'Кино'],
    },
  },
  'country & americana': {
    accentColor: '#B45309',
    en: {
      description: 'Storytelling acoustics, pedal steel twang, and wide-open highway heartland.',
      tags: ['Acoustic', 'Storytelling', 'Heartland'],
    },
    ru: {
      description: 'Искренние истории под акустическую гитару, американа и дух открытых дорог.',
      tags: ['Акустика', 'Истории', 'Фолк'],
    },
  },
  decades: {
    accentColor: '#059669',
    en: {
      description: 'Iconic hits from the 60s, 70s, 80s, 90s, and 2000s that defined generations.',
      tags: ['80s & 90s', '2000s', 'Throwbacks'],
    },
    ru: {
      description: 'Культовые хиты 70-х, 80-х, 90-х и 2000-х, определившие звучание эпох.',
      tags: ['80-е и 90-е', '2000-е', 'Ретро'],
    },
  },
  'folk & acoustic': {
    accentColor: '#16A34A',
    en: {
      description: 'Warm fingerpicked guitars, stripped-back vocals, and organic storytelling.',
      tags: ['Unplugged', 'Fingerstyle', 'Indie Folk'],
    },
    ru: {
      description: 'Живая акустическая гитара, камерный вокал и тёплый инди-фолк.',
      tags: ['Акустика', 'Камерно', 'Инди-фолк'],
    },
  },
};

const NATIVE_CATEGORY_ALIASES: Record<string, string> = {
  // Moods & Moments (EN + RU)
  chill: 'chill',
  отдых: 'chill',
  focus: 'focus',
  концентрация: 'focus',
  фокус: 'focus',
  workout: 'workout',
  тренировка: 'workout',
  спорт: 'workout',
  gaming: 'gaming',
  гейминг: 'gaming',
  игры: 'gaming',
  party: 'party',
  вечеринка: 'party',
  commute: 'commute',
  'в дороге': 'commute',
  energize: 'energize',
  'заряд энергии': 'energize',
  энергия: 'energize',
  'feel good': 'feel good',
  'хорошее настроение': 'feel good',
  romance: 'romance',
  романтика: 'romance',
  sad: 'sad',
  грустная: 'sad',
  грустное: 'sad',
  грусть: 'sad',
  sleep: 'sleep',
  сон: 'sleep',

  // Classic Genres (EN + RU)
  rock: 'rock',
  рок: 'rock',
  'hip-hop': 'hip-hop',
  'hip hop': 'hip-hop',
  'хип-хоп': 'hip-hop',
  'хип хоп': 'hip-hop',
  pop: 'pop',
  поп: 'pop',
  metal: 'metal',
  метал: 'metal',
  jazz: 'jazz',
  джаз: 'jazz',
  classical: 'classical',
  классика: 'classical',
  'dance & electronic': 'dance & electronic',
  'танцы и электроника': 'dance & electronic',
  'indie & alternative': 'indie & alternative',
  'инди и альтернатива': 'indie & alternative',
  'r&b & soul': 'r&b & soul',
  'r&b и соул': 'r&b & soul',
  'k-pop': 'k-pop',
  kpop: 'k-pop',
  blues: 'blues',
  блюз: 'blues',
  latin: 'latin',
  'латиноамериканская музыка': 'latin',
  латина: 'latin',
  'reggae & caribbean': 'reggae & caribbean',
  'регги и карибская музыка': 'reggae & caribbean',
  'soundtracks & musicals': 'soundtracks & musicals',
  'саундтреки и мюзиклы': 'soundtracks & musicals',
  african: 'african',
  африканская: 'african',
  arabic: 'arabic',
  арабская: 'arabic',
  'bollywood & indian': 'bollywood & indian',
  болливуд: 'bollywood & indian',
  'болливуд и индия': 'bollywood & indian',
  индийская: 'bollywood & indian',
  'country & americana': 'country & americana',
  'кантри и американа': 'country & americana',
  decades: 'decades',
  десятилетия: 'decades',
  'folk & acoustic': 'folk & acoustic',
  'фолк и акустика': 'folk & acoustic',
};

const FALLBACK_ACCENT_PALETTE = [
  '#6366F1',
  '#EC4899',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#EF4444',
  '#14B8A6',
];

function pickFallbackAccent(title: string, fallbackColor?: string): string {
  const clean = (fallbackColor || '').trim();
  if (clean && clean.toLowerCase() !== '#8c8c8c') {
    return clean;
  }
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_ACCENT_PALETTE[hash % FALLBACK_ACCENT_PALETTE.length];
}

export function getNativeCategoryMeta(
  title: string,
  languageOrIsRu: SupportedLanguage | boolean,
  fallbackColor?: string
): NativeCategoryMeta {
  const language: SupportedLanguage =
    typeof languageOrIsRu === 'boolean' ? (languageOrIsRu ? 'ru' : 'en') : languageOrIsRu;

  const normalized = title
    .trim()
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

  const bundle = language === 'en' ? undefined : getCatalogLocaleBundle(language);

  let canonicalKey =
    NATIVE_CATEGORY_ALIASES[normalized] ||
    (NATIVE_CATEGORY_ENTRIES[normalized] ? normalized : undefined);

  if (!canonicalKey && bundle?.nativeCategories) {
    for (const [key, nat] of Object.entries(bundle.nativeCategories)) {
      if (nat.title && nat.title.trim().toLowerCase() === normalized) {
        canonicalKey = key;
        break;
      }
    }
  }

  const entry = canonicalKey ? NATIVE_CATEGORY_ENTRIES[canonicalKey] : undefined;
  const accentColor = entry ? entry.accentColor : pickFallbackAccent(title, fallbackColor);
  const iconKey = canonicalKey || normalized;

  if (language !== 'en') {
    const nat = canonicalKey ? bundle?.nativeCategories[canonicalKey] : undefined;
    if (nat) {
      return {
        title: nat.title || title,
        description: nat.description,
        tags: nat.tags,
        accentColor,
        iconKey,
      };
    }

    if (entry) {
      if (language === 'ru') {
        return {
          title,
          description: entry.ru.description,
          tags: entry.ru.tags,
          accentColor: entry.accentColor,
          iconKey,
        };
      }
      return {
        title,
        description: entry.en.description,
        tags: entry.en.tags,
        accentColor: entry.accentColor,
        iconKey,
      };
    }

    if (bundle) {
      return {
        title,
        description: bundle.nativeFallbackDescription.replace('{title}', title),
        tags: bundle.nativeFallbackTags,
        accentColor,
        iconKey,
      };
    }

    if (language === 'ru') {
      return {
        title,
        description: `Кураторские подборки, миксы и бесконечная радиостанция YouTube Music в категории «${title}».`,
        tags: ['YouTube Music', 'Подборка', 'Радио'],
        accentColor,
        iconKey,
      };
    }
  }

  if (entry) {
    return {
      title,
      description: entry.en.description,
      tags: entry.en.tags,
      accentColor: entry.accentColor,
      iconKey,
    };
  }

  return {
    title,
    description: `Curated mixes, playlists, and endless YouTube Music radio for ${title}.`,
    tags: ['YouTube Music', 'Curated', 'Radio'],
    accentColor,
    iconKey,
  };
}
