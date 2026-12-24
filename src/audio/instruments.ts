/** A control found on, or used to play, the real instrument. */
export type Control = {
  label: string
  /** Which of the instrument's settings in the engine this moves. */
  slot: number
  initial: number
} & (
  | { kind: 'slider'; ends: [string, string] }
  | { kind: 'choice'; options: { label: string; value: number }[] }
)

export const FAMILIES = [
  'Keyboards', 'Guitars', 'Bowed strings', 'Plucked strings', 'Woodwind', 'Brass',
  'Tuned percussion', 'Drums', 'Voice & electronic',
] as const

export interface Instrument {
  /** Position in PRESETS in engine/src/presets.rs. */
  id: number
  name: string
  family: (typeof FAMILIES)[number]
  /** Lowest and highest notes of the real instrument, as MIDI numbers. */
  range: [number, number]
  /** Notes last as long as they are held, instead of dying away. */
  sustains?: boolean
  /** Unpitched: sounds that stand in for a rising tune and for three bass notes, and what each key is. */
  drums?: { melody: number[]; bass: number[]; names: Record<number, string> }
  controls: Control[]
}

const slider = (slot: number, label: string, low: string, high: string, initial = 0.5): Control =>
  ({ slot, label, kind: 'slider', initial, ends: [low, high] })

/** Options take the values 0, 1, 2… unless given. */
const choice = (slot: number, label: string, options: string[], values = options.map((_, i) => i), initial = values[0]): Control =>
  ({ slot, label, kind: 'choice', initial, options: options.map((label, i) => ({ label, value: values[i] })) })

const toggle = (slot: number, label: string, initial = 0): Control => choice(slot, label, ['Off', 'On'], [0, 1], initial)

// Techniques of plucked strings, by their value in the engine.
const [MUTED, HARMONICS, TREMOLO, SLAP] = [1, 2, 3, 4]

const bow = (vibrato = 0.5): Control[] => [
  choice(0, 'Technique', ['Bowed', 'Plucked', 'Tremolo']),
  slider(1, 'Bow position', 'Fingerboard', 'Bridge'),
  slider(2, 'Vibrato', 'None', 'Wide', vibrato),
  slider(3, 'Vibrato speed', 'Slow', 'Fast'),
  toggle(4, 'Mute'),
]

const wind = ({ vibrato = 0.4, speed = 0.5, slide = 0, growl = false, mutes }: {
  vibrato?: number; speed?: number; slide?: number; growl?: boolean; mutes?: [string[], number[]]
} = {}): Control[] => [
  growl ? choice(0, 'Technique', ['Normal', 'Flutter-tongue', 'Growl']) : choice(0, 'Technique', ['Normal', 'Flutter-tongue']),
  ...(mutes ? [choice(5, 'Mute', mutes[0], mutes[1])] : []),
  slider(1, 'Breath noise', 'Clean', 'Airy'),
  slider(4, 'Tone', 'Dark', 'Bright'),
  slider(7, 'Tonguing', 'Soft', 'Hard'),
  slider(2, 'Vibrato', 'None', 'Wide', vibrato),
  slider(3, 'Vibrato speed', 'Slow', 'Fast', speed),
  slider(6, 'Slide into notes', 'None', 'Deep', slide),
]
const BRASS_MUTES: [string[], number[]] = [['Open', 'Straight', 'Cup', 'Harmon'], [0, 1, 2, 3]]

const bars = (technique: [string[], number[]] = [['Normal', 'Roll', 'Dead stroke'], [0, 1, 2]]): Control[] => [
  slider(0, 'Mallets', 'Soft', 'Hard'),
  choice(1, 'Technique', ...technique),
  slider(4, 'Strike point', 'Centre', 'Edge'),
]

const pluckPoint = (near = 'Bridge', far = 'Soundhole') => slider(0, 'Pluck position', far, near)

const named = (first: number, names: string[]) => Object.fromEntries(names.map((name, i) => [first + i, name]))
const KIT_NAMES = named(35, ['Deep kick', 'Kick', 'Rim', 'Snare', 'Clap', 'Tight snare', 'Floor tom', 'Closed hi-hat', 'Low tom',
  'Pedal hi-hat', 'Low-mid tom', 'Open hi-hat', 'Mid tom', 'High-mid tom', 'Crash', 'High tom', 'Ride', 'China', 'Ride bell',
  'Tambourine', 'Splash', 'Cowbell', 'Crash 2', 'Stick click', 'Ride 2'])
const TABLA_NAMES = [...['Ge', 'Ka', 'Na', 'Tin', 'Tun', 'Te', 'Ti', 'Ta', 'Dha', 'Dhin', 'Ghe (rising)', 'Re'],
  ...['Ge', 'Ka', 'Na', 'Tin', 'Tun', 'Te', 'Ti', 'Ta', 'Dha', 'Dhin', 'Ghe (rising)', 'Re']]
const HAND_NAMES = ['Low conga', 'High conga', 'Conga slap', 'Low bongo', 'High bongo', 'Djembe bass', 'Djembe tone', 'Djembe slap',
  'Cajón bass', 'Cajón slap', 'Claves', 'Wood block', 'Shaker', 'Triangle', 'Castanets', 'Güiro', 'Agogô', 'Tambourine', 'Tambourine',
  'Tambourine', 'Tambourine', 'Tambourine', 'Tambourine', 'Tambourine']

/** In engine order, so an instrument's id is its place in the list. */
const LIST: Omit<Instrument, 'id'>[] = [
  { name: 'Grand piano', family: 'Keyboards', range: [21, 108], controls: [
    slider(0, 'Hammers', 'Soft', 'Hard'),
    choice(1, 'Lid', ['Closed', 'Half', 'Open'], [0, 0.5, 1], 1),
    toggle(2, 'Soft pedal'),
    slider(3, 'String resonance', 'None', 'Rich'),
  ] },
  { name: 'Classical guitar', family: 'Guitars', range: [40, 83], controls: [
    pluckPoint(),
    choice(1, 'Pluck with', ['Fingertip', 'Nail']),
    choice(2, 'Technique', ['Normal', 'Palm mute', 'Harmonics', 'Tremolo'], [0, MUTED, HARMONICS, TREMOLO]),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
  ] },
  { name: 'Violin', family: 'Bowed strings', range: [55, 103], sustains: true, controls: bow() },
  { name: 'Viola', family: 'Bowed strings', range: [48, 91], sustains: true, controls: bow() },
  { name: 'Cello', family: 'Bowed strings', range: [36, 81], sustains: true, controls: bow() },
  { name: 'Double bass', family: 'Bowed strings', range: [28, 67], sustains: true, controls: bow() },
  { name: 'String ensemble', family: 'Bowed strings', range: [28, 103], sustains: true, controls: [
    choice(0, 'Technique', ['Bowed', 'Plucked', 'Tremolo']),
    slider(6, 'Players', 'Chamber', 'Orchestra', 1),
    slider(1, 'Bow position', 'Fingerboard', 'Bridge'),
    slider(2, 'Vibrato', 'None', 'Wide'),
    toggle(4, 'Mutes'),
  ] },
  { name: 'Erhu', family: 'Bowed strings', range: [62, 98], sustains: true, controls: [
    ...bow(0.6),
    slider(5, 'Slide into notes', 'None', 'Deep', 0.35),
  ] },
  { name: 'Steel-string guitar', family: 'Guitars', range: [40, 84], controls: [
    pluckPoint(),
    choice(1, 'Pluck with', ['Fingers', 'Plectrum'], [0, 1], 1),
    choice(2, 'Technique', ['Normal', 'Palm mute', 'Harmonics'], [0, MUTED, HARMONICS]),
    choice(3, 'Strings', ['Six', 'Twelve']),
    slider(6, 'Bend into notes', 'None', 'Deep', 0),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
  ] },
  { name: 'Electric guitar', family: 'Guitars', range: [40, 88], controls: [
    choice(4, 'Pickup', ['Neck', 'Middle', 'Bridge'], [0, 0.5, 1], 0.5),
    slider(8, 'Drive', 'Clean', 'Distorted', 0.15),
    slider(9, 'Amp tone', 'Dark', 'Bright'),
    slider(10, 'Chorus', 'Off', 'Deep', 0.2),
    pluckPoint('Bridge', 'Neck'),
    choice(1, 'Pluck with', ['Fingers', 'Plectrum'], [0, 1], 1),
    choice(2, 'Technique', ['Normal', 'Palm mute', 'Harmonics', 'Tremolo'], [0, MUTED, HARMONICS, TREMOLO]),
    slider(6, 'Bend into notes', 'None', 'Deep', 0),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
  ] },
  { name: 'Electric bass', family: 'Guitars', range: [28, 67], controls: [
    choice(4, 'Pickup', ['Neck', 'Both', 'Bridge'], [0, 0.5, 1], 0.5),
    choice(2, 'Technique', ['Normal', 'Palm mute', 'Slap'], [0, MUTED, SLAP]),
    choice(1, 'Pluck with', ['Fingers', 'Plectrum']),
    slider(8, 'Drive', 'Clean', 'Distorted', 0.05),
    slider(9, 'Amp tone', 'Dark', 'Bright'),
    slider(6, 'Slide into notes', 'None', 'Deep', 0),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
  ] },
  { name: 'Harp', family: 'Plucked strings', range: [24, 103], controls: [
    pluckPoint('Soundboard', 'Middle'),
    choice(1, 'Pluck with', ['Fingertip', 'Nail']),
    choice(2, 'Technique', ['Normal', 'Damped', 'Harmonics'], [0, MUTED, HARMONICS]),
  ] },
  { name: 'Harpsichord', family: 'Keyboards', range: [29, 89], controls: [
    choice(3, 'Registers', ['8′', '8′ + 4′'], [0, 1], 1),
    choice(2, 'Lute stop', ['Off', 'On'], [0, MUTED]),
    choice(1, 'Plectra', ['Leather', 'Quill'], [0, 1], 1),
    slider(0, 'Plucking point', 'Round', 'Nasal'),
  ] },
  { name: 'Banjo', family: 'Guitars', range: [48, 86], controls: [
    pluckPoint('Bridge', 'Neck'),
    choice(1, 'Pluck with', ['Fingers', 'Finger picks'], [0, 1], 1),
    choice(2, 'Technique', ['Normal', 'Palm mute', 'Harmonics', 'Tremolo'], [0, MUTED, HARMONICS, TREMOLO]),
    slider(6, 'Slide into notes', 'None', 'Deep', 0),
  ] },
  { name: 'Ukulele', family: 'Guitars', range: [60, 88], controls: [
    pluckPoint(),
    choice(1, 'Pluck with', ['Fingertip', 'Nail']),
    choice(2, 'Technique', ['Normal', 'Palm mute', 'Harmonics'], [0, MUTED, HARMONICS]),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
  ] },
  { name: 'Mandolin', family: 'Guitars', range: [55, 93], controls: [
    choice(2, 'Technique', ['Normal', 'Tremolo', 'Palm mute'], [0, TREMOLO, MUTED]),
    pluckPoint(),
    choice(1, 'Pluck with', ['Fingers', 'Plectrum'], [0, 1], 1),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
  ] },
  { name: 'Sitar', family: 'Plucked strings', range: [36, 84], controls: [
    slider(5, 'Bridge buzz (jawari)', 'Closed', 'Open', 0.6),
    slider(11, 'Sympathetic strings', 'None', 'Rich', 0.6),
    slider(6, 'Pull into notes (meend)', 'None', 'Deep', 0.12),
    slider(7, 'Vibrato (gamak)', 'None', 'Wide', 0.2),
    choice(2, 'Technique', ['Normal', 'Fast strokes', 'Damped'], [0, TREMOLO, MUTED]),
    pluckPoint('Bridge', 'Neck'),
  ] },
  { name: 'Koto', family: 'Plucked strings', range: [38, 86], controls: [
    choice(2, 'Technique', ['Normal', 'Tremolo', 'Damped', 'Harmonics'], [0, TREMOLO, MUTED, HARMONICS]),
    slider(6, 'Press into notes', 'None', 'Deep', 0),
    slider(7, 'Vibrato', 'None', 'Wide', 0),
    pluckPoint('Bridge', 'Middle'),
    choice(1, 'Pluck with', ['Fingertip', 'Ivory pick'], [0, 1], 1),
  ] },
  { name: 'Oud', family: 'Plucked strings', range: [36, 77], controls: [
    choice(2, 'Technique', ['Normal', 'Tremolo', 'Palm mute'], [0, TREMOLO, MUTED]),
    slider(6, 'Slide into notes', 'None', 'Deep', 0.15),
    slider(7, 'Vibrato', 'None', 'Wide', 0.2),
    pluckPoint(),
    choice(1, 'Pluck with', ['Fingers', 'Quill (risha)'], [0, 1], 1),
  ] },
  { name: 'Pipa', family: 'Plucked strings', range: [45, 91], controls: [
    choice(2, 'Technique', ['Normal', 'Finger roll', 'Damped', 'Harmonics'], [0, TREMOLO, MUTED, HARMONICS]),
    slider(6, 'Bend into notes', 'None', 'Deep', 0),
    slider(7, 'Vibrato', 'None', 'Wide', 0.15),
    pluckPoint('Bridge', 'Frets'),
  ] },
  { name: 'Shamisen', family: 'Plucked strings', range: [48, 84], controls: [
    slider(5, 'Buzz (sawari)', 'None', 'Strong', 0.35),
    choice(2, 'Technique', ['Normal', 'Fast strokes', 'Damped'], [0, TREMOLO, MUTED]),
    slider(6, 'Slide into notes', 'None', 'Deep', 0),
    pluckPoint('Bridge', 'Neck'),
    choice(1, 'Pluck with', ['Fingers', 'Plectrum (bachi)'], [0, 1], 1),
  ] },
  { name: 'Hammered dulcimer', family: 'Plucked strings', range: [48, 91], controls: [
    choice(1, 'Hammers', ['Leather', 'Bare wood']),
    choice(2, 'Technique', ['Normal', 'Roll', 'Damped'], [0, TREMOLO, MUTED]),
    slider(0, 'Strike position', 'Middle', 'Bridge'),
  ] },
  { name: 'Flute', family: 'Woodwind', range: [60, 98], sustains: true, controls: wind() },
  { name: 'Piccolo', family: 'Woodwind', range: [74, 108], sustains: true, controls: wind() },
  { name: 'Recorder', family: 'Woodwind', range: [65, 91], sustains: true, controls: wind() },
  { name: 'Pan flute', family: 'Woodwind', range: [55, 91], sustains: true, controls: wind() },
  { name: 'Clarinet', family: 'Woodwind', range: [50, 94], sustains: true, controls: wind({ vibrato: 0.1 }) },
  { name: 'Oboe', family: 'Woodwind', range: [58, 91], sustains: true, controls: wind() },
  { name: 'English horn', family: 'Woodwind', range: [52, 81], sustains: true, controls: wind() },
  { name: 'Bassoon', family: 'Woodwind', range: [34, 75], sustains: true, controls: wind() },
  { name: 'Alto saxophone', family: 'Woodwind', range: [49, 81], sustains: true, controls: wind({ growl: true }) },
  { name: 'Tenor saxophone', family: 'Woodwind', range: [44, 76], sustains: true, controls: wind({ growl: true }) },
  { name: 'Bansuri', family: 'Woodwind', range: [59, 91], sustains: true, controls: wind({ vibrato: 0.5, speed: 0.45, slide: 0.3 }) },
  { name: 'Shakuhachi', family: 'Woodwind', range: [62, 98], sustains: true, controls: wind({ vibrato: 0.5, speed: 0.35, slide: 0.3 }) },
  { name: 'Duduk', family: 'Woodwind', range: [55, 76], sustains: true, controls: wind({ vibrato: 0.6, speed: 0.4, slide: 0.2 }) },
  { name: 'Harmonica', family: 'Woodwind', range: [60, 96], sustains: true, controls: wind({ growl: true }) },
  { name: 'Trumpet', family: 'Brass', range: [54, 86], sustains: true, controls: wind({ vibrato: 0.25, growl: true, mutes: BRASS_MUTES }) },
  { name: 'Trombone', family: 'Brass', range: [40, 77], sustains: true, controls: wind({ vibrato: 0.2, growl: true, mutes: BRASS_MUTES }) },
  { name: 'French horn', family: 'Brass', range: [34, 77], sustains: true, controls: wind({ vibrato: 0.1, mutes: [['Open', 'Straight', 'Hand-stopped'], [0, 1, 4]] }) },
  { name: 'Tuba', family: 'Brass', range: [28, 65], sustains: true, controls: wind({ vibrato: 0.1, mutes: [['Open', 'Straight'], [0, 1]] }) },
  { name: 'Pipe organ', family: 'Keyboards', range: [36, 96], sustains: true, controls: [
    toggle(0, 'Bourdon 16′'), toggle(1, 'Principal 8′', 1), toggle(2, 'Flute 8′', 1), toggle(3, 'Octave 4′', 1),
    toggle(4, 'Fifteenth 2′'), toggle(5, 'Mixture'), toggle(6, 'Trumpet 8′'), toggle(7, 'Tremulant'),
  ] },
  { name: 'Tonewheel organ', family: 'Keyboards', range: [36, 96], sustains: true, controls: [
    ...['16′', '5⅓′', '8′', '4′', '2⅔′', '2′', '1⅗′', '1⅓′', '1′'].map((foot, i) =>
      slider(i, `Drawbar ${foot}`, 'In', 'Out', i < 3 ? 1 : 0)),
    toggle(9, 'Percussion', 1),
    choice(10, 'Rotating speaker', ['Off', 'Slow', 'Fast'], [0, 1, 2], 1),
    slider(11, 'Drive', 'Clean', 'Gritty', 0.1),
  ] },
  { name: 'Accordion', family: 'Keyboards', range: [41, 93], sustains: true, controls: [
    choice(0, 'Register', ['Clarinet', 'Musette', 'Bassoon', 'Master'], [0, 1, 2, 3], 1),
    slider(1, 'Musette detuning', 'Dry', 'Wet', 0.4),
    slider(4, 'Tone', 'Dark', 'Bright'),
    toggle(2, 'Bellows shake'),
  ] },
  { name: 'Electric piano', family: 'Keyboards', range: [28, 100], controls: [
    slider(0, 'Hammers', 'Soft', 'Hard'),
    slider(6, 'Bark', 'Clean', 'Growling', 0.35),
    slider(7, 'Tine bell', 'Less', 'More'),
    slider(2, 'Stereo tremolo', 'Off', 'Deep', 0.3),
    slider(9, 'Tremolo speed', 'Slow', 'Fast'),
    slider(8, 'Chorus', 'Off', 'Deep', 0.2),
  ] },
  { name: 'Celesta', family: 'Keyboards', range: [60, 108], controls: [
    slider(0, 'Hammers', 'Soft', 'Hard'),
    slider(3, 'Wooden resonators', 'Small', 'Large'),
  ] },
  { name: 'Marimba', family: 'Tuned percussion', range: [36, 96], controls: [...bars(), slider(3, 'Resonator tubes', 'Closed', 'Open')] },
  { name: 'Xylophone', family: 'Tuned percussion', range: [65, 108], controls: [...bars(), slider(3, 'Resonator tubes', 'Closed', 'Open')] },
  { name: 'Vibraphone', family: 'Tuned percussion', range: [53, 89], controls: [
    ...bars([['Normal', 'Roll', 'Dead stroke', 'Bowed'], [0, 1, 2, 3]]),
    slider(2, 'Motor vibrato', 'Off', 'Deep'),
    slider(9, 'Motor speed', 'Slow', 'Fast'),
  ] },
  { name: 'Glockenspiel', family: 'Tuned percussion', range: [79, 108], controls: bars() },
  { name: 'Tubular bells', family: 'Tuned percussion', range: [60, 77], controls: [
    slider(0, 'Hammer', 'Soft', 'Hard'),
    choice(1, 'Technique', ['Normal', 'Dead stroke'], [0, 2]),
    slider(4, 'Strike point', 'Low', 'Cap'),
  ] },
  { name: 'Kalimba', family: 'Tuned percussion', range: [60, 88], controls: [
    slider(0, 'Pluck with', 'Thumb', 'Nail'),
    slider(3, 'Sound box', 'Open', 'Covered'),
    slider(4, 'Overtones', 'Few', 'Many'),
  ] },
  { name: 'Steelpan', family: 'Tuned percussion', range: [60, 89], controls: bars([['Normal', 'Roll'], [0, 1]]) },
  { name: 'Handpan', family: 'Tuned percussion', range: [50, 77], controls: [
    slider(0, 'Touch', 'Fingertip', 'Knuckle'),
    slider(4, 'Strike point', 'Centre', 'Edge'),
    choice(1, 'Technique', ['Normal', 'Roll', 'Muted'], [0, 1, 2]),
  ] },
  { name: 'Music box', family: 'Tuned percussion', range: [60, 100], controls: [
    slider(0, 'Comb', 'Soft', 'Bright'),
    slider(3, 'Wooden case', 'None', 'Large'),
  ] },
  { name: 'Timpani', family: 'Tuned percussion', range: [36, 60], controls: [
    slider(0, 'Mallets', 'Felt', 'Wood'),
    choice(1, 'Technique', ['Normal', 'Roll', 'Muffled'], [0, 1, 2]),
    slider(5, 'Pedal glide', 'None', 'Deep', 0),
    slider(4, 'Strike point', 'Centre', 'Edge'),
  ] },
  { name: 'Drum kit', family: 'Drums', range: [35, 59],
    drums: { melody: [41, 43, 45, 47, 48, 50, 38, 40, 46, 49], bass: [36, 42, 44], names: KIT_NAMES }, controls: [
      choice(4, 'Kit', ['Acoustic', 'Electronic']),
      choice(3, 'Play with', ['Sticks', 'Brushes']),
      toggle(2, 'Snare wires', 1),
      slider(0, 'Tuning', 'Low', 'High'),
      slider(1, 'Damping', 'Dry', 'Ringing'),
    ] },
  { name: 'Tabla', family: 'Drums', range: [48, 71],
    drums: { melody: [49, 53, 54, 59, 51, 50, 55, 52, 57, 56], bass: [48, 49, 53], names: named(48, TABLA_NAMES) }, controls: [
      slider(5, 'Bass bend (heel)', 'None', 'Deep', 0.4),
      slider(0, 'Tuning', 'Low', 'High'),
      slider(1, 'Ring', 'Closed', 'Open'),
    ] },
  { name: 'Hand percussion', family: 'Drums', range: [48, 71],
    drums: { melody: [48, 49, 50, 51, 52, 54, 55, 57, 59, 58], bass: [53, 60, 56], names: named(48, HAND_NAMES) }, controls: [
      slider(0, 'Tuning', 'Low', 'High'),
      slider(1, 'Ring', 'Muffled', 'Open'),
    ] },
  { name: 'Choir', family: 'Voice & electronic', range: [40, 84], sustains: true, controls: [
    choice(0, 'Vowel', ['Ah', 'Eh', 'Ee', 'Oh', 'Oo']),
    choice(4, 'Singers', ['Women', 'Men']),
    slider(3, 'Size', 'Solo', 'Full choir', 1),
    slider(2, 'Vibrato', 'None', 'Wide'),
    slider(1, 'Breath', 'Clear', 'Airy'),
    slider(7, 'Attack', 'Gentle', 'Firm'),
  ] },
  ...synth('Synth lead', [36, 96], { cutoff: 0.55, resonance: 0.25, sweep: 0.35, attack: 0.1, release: 0.35, detune: 0.35, sub: 0, vibrato: 0.3, chorus: 0.2, drive: 0 }),
  ...synth('Synth pad', [36, 96], { cutoff: 0.48, resonance: 0.1, sweep: 0, attack: 0.6, release: 0.7, detune: 0.6, sub: 0.2, vibrato: 0.1, chorus: 0.7, drive: 0 }),
  ...synth('Synth bass', [24, 60], { cutoff: 0.3, resonance: 0.45, sweep: 0.55, attack: 0.05, release: 0.25, detune: 0, sub: 0.6, vibrato: 0, chorus: 0, drive: 0.15 }),
  { name: 'Theremin', family: 'Voice & electronic', range: [48, 96], sustains: true, controls: [
    slider(6, 'Glide into notes', 'None', 'Long', 0.15),
    slider(2, 'Vibrato', 'None', 'Wide'),
    slider(3, 'Vibrato speed', 'Slow', 'Fast', 0.6),
    slider(4, 'Tone', 'Pure', 'Bright'),
    slider(7, 'Volume hand', 'Gentle', 'Quick', 0.6),
  ] },
]

type SynthKnob = 'cutoff' | 'resonance' | 'sweep' | 'attack' | 'release' | 'detune' | 'sub' | 'vibrato' | 'chorus' | 'drive'

function synth(name: string, range: [number, number], k: Record<SynthKnob, number>): Omit<Instrument, 'id'>[] {
  return [{ name, family: 'Voice & electronic', range, sustains: true, controls: [
    choice(0, 'Wave', ['Saw', 'Square', 'Triangle', 'Sine']),
    slider(1, 'Filter cutoff', 'Closed', 'Open', k.cutoff),
    slider(2, 'Resonance', 'Flat', 'Peaky', k.resonance),
    slider(3, 'Filter sweep', 'None', 'Deep', k.sweep),
    slider(4, 'Attack', 'Instant', 'Slow', k.attack),
    slider(5, 'Release', 'Short', 'Long', k.release),
    slider(6, 'Detune', 'One voice', 'Wide', k.detune),
    slider(7, 'Glide', 'None', 'Octave', 0),
    slider(8, 'Sub-oscillator', 'Off', 'Loud', k.sub),
    slider(9, 'Vibrato', 'None', 'Wide', k.vibrato),
    slider(10, 'Chorus', 'Off', 'Deep', k.chorus),
    slider(11, 'Drive', 'Clean', 'Dirty', k.drive),
  ] }]
}

export const INSTRUMENTS: Instrument[] = LIST.map((instrument, id) => ({ id, ...instrument }))
