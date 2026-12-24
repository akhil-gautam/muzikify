// "Beyond the Last Star", an original orchestral score written for Muzikify:
// leaving home, crossing between galaxies, and what is found there.
import type { Project } from '../project/model.ts'
import { makeSong, twoHands, type Part, type Played, type Tune } from './compose.ts'
import type { Piece } from './pieces.ts'

const BPM = 60

/** The lowest bass note, and the notes of the chord within an octave. */
const CHORDS = {
  Dm: [26, [2, 5, 9]], 'Dm/C': [24, [2, 5, 9]], Bb: [34, [10, 2, 5]], Gm: [31, [7, 10, 2]], F: [29, [5, 9, 0]], 'F/A': [33, [5, 9, 0]],
  C: [24, [0, 4, 7]], Asus: [33, [9, 2, 4]], A: [33, [9, 1, 4]], Eb: [27, [3, 7, 10]], D: [26, [2, 6, 9]], Dsus: [26, [2, 7, 9]],
} satisfies Record<string, [number, number[]]>
type Chord = keyof typeof CHORDS

const SECTIONS = { Void: [0, 8], Departure: [8, 8], Crossing: [16, 8], Horizon: [24, 8], Arrival: [32, 6] } satisfies Record<string, [number, number]>
type Section = keyof typeof SECTIONS
/** One chord per bar. The last chord of a build waits before it resolves. */
const HARMONY: Record<Section, Chord[]> = {
  Void: ['Dm', 'Dm', 'Dm', 'Dm', 'Bb', 'Bb', 'Dm', 'Dm'],
  Departure: ['Dm', 'Dm/C', 'Bb', 'Gm', 'F', 'C', 'Bb', 'A'],
  Crossing: ['Dm', 'Dm/C', 'Bb', 'Gm', 'F', 'C', 'Bb', 'Asus'],
  Horizon: ['Dm', 'F', 'C', 'Gm', 'Bb', 'F/A', 'Eb', 'A'],
  Arrival: ['Bb', 'F/A', 'Gm', 'Asus', 'Dsus', 'D'],
}

// Tunes, in beats.
const THEME: Tune = [
  [[0, 3, 50], [3, 1, 57]],
  [[0, 3, 60], [3, 1, 57]],
  [[0, 2.5, 58], [2.5, 0.5, 57], [3, 1, 53]],
  [[0, 4, 55]],
  [[0, 3, 57], [3, 1, 60]],
  [[0, 2, 64], [2, 2, 60]],
  [[0, 3, 62], [3, 1, 58]],
  [[0, 2, 62], [2, 2, 61]],
]
const SUMMIT: Tune = [
  [[0, 3, 62], [3, 1, 69]],
  [[0, 3, 72], [3, 1, 69]],
  [[0, 2, 76], [2, 1, 74], [3, 1, 72]],
  [[0, 3, 74], [3, 1, 70]],
  [[0, 2, 77], [2, 2, 74]],
  [[0, 3, 72], [3, 1, 77]],
  [[0, 3, 79], [3, 1, 75]],
  [[0, 2, 74], [2, 2, 73]],
]
const HOME: Tune = [
  [[0, 3, 74], [3, 1, 81]], [[0, 3, 84], [3, 1, 81]], [[0, 2, 82], [2, 2, 79]], [[0, 2, 74], [2, 2, 76]], [[0, 4, 79]], [[0, 4, 78]],
]
/** Lonely signals in the dark. */
const SIGNALS: Tune = [[[2, 2, 81]], [], [[0, 2, 86], [3, 1, 84]], [], [[1, 3, 81]], [], [[0, 2, 77], [2, 2, 76]], []]

/** `count` notes of the chord upwards from `low`. */
const voicing = (chord: Chord, low: number, count: number) => {
  const notes: number[] = []
  for (let p = low; notes.length < count; p++) if ((CHORDS[chord][1] as readonly number[]).includes(p % 12)) notes.push(p)
  return notes
}
const bass = (chord: Chord) => CHORDS[chord][0]

type Swell = [from: number, to: number]
const swell = ([from, to]: Swell, at: number, bars: number) => from + (to - from) * Math.min(1, at / bars)

const sing = (tune: Tune, loud: Swell, up = 0): Played[] => tune.flatMap((bar, b) =>
  bar.map(([start, length, pitch]): Played => [b * 4 + start, length * 0.98, pitch + up, swell(loud, b + start / 4, tune.length)]))

/** Held notes. One that stays through a change of chord is held on, for up to `hold` bars. */
function sustain(section: Section, notes: (chord: Chord) => number[], loud: Swell, hold = 2): Played[] {
  const chords = HARMONY[section]
  const out: Played[] = []
  const held = new Map<number, Played>()
  chords.forEach((chord, b) => {
    const now = notes(chord)
    for (const p of now) {
      const before = held.get(p)
      if (before && before[0] + before[1] > b * 4 - 0.2 && before[1] < hold * 4 - 0.2) { before[1] += 4; continue }
      const note: Played = [b * 4, 3.96, p, swell(loud, b, chords.length)]
      held.set(p, note)
      out.push(note)
    }
  })
  return out
}

/** Repeats a pattern through the section. Each step is a note of the chord's voicing. */
const pattern = (section: Section, steps: number[], step: number, low: number, loud: Swell, length = step * 0.95): Played[] =>
  HARMONY[section].flatMap((chord, b) => {
    const notes = voicing(chord, low, Math.max(...steps) + 1)
    return Array.from({ length: 4 / step }, (_, i): Played => {
      const beat = i * step
      // Accents in threes against the beat keep it restless.
      const accent = [0, 1.5, 3].includes(beat) ? 1.15 : 0.9
      return [b * 4 + beat, length, notes[steps[i % steps.length]], swell(loud, b + beat / 4, HARMONY[section].length) * accent]
    })
  })

const drumPitch = (chord: Chord) => bass(chord) + (bass(chord) < 36 - 12 + 2 ? 24 : 12)
function timpani(section: Section, beats: number[], loud: Swell): Played[] {
  const chords = HARMONY[section]
  const hits = chords.flatMap((chord, b) => beats.map((beat): Played =>
    [b * 4 + beat, 0.9, drumPitch(chord), swell(loud, b, chords.length) * (beat ? 0.8 : 1)]))
  // A roll through the last bar carries into what comes next.
  const from = (chords.length - 1) * 4
  const last = drumPitch(chords.at(-1)!)
  return [...hits.filter((h) => h[0] < from), ...Array.from({ length: 24 }, (_, i): Played => [from + i / 6, 0.16, last, 0.3 + (0.6 * i) / 24])]
}

const RISING = [0, 2, 1, 3, 2, 4, 3, 1]
const CASCADE = [0, 1, 2, 3, 4, 5, 4, 3, 5, 4, 3, 2, 4, 3, 2, 1]
const [DEEP, TOM, CRASH] = [35, 43, 49]

const orchestra = (): Part<Section>[] => [
  { instrument: 'Synth bass', mix: { name: 'Deep drone', volume: 0.6, reverb: 0.25 }, settings: { 0: 3, 1: 0.22, 2: 0.1, 3: 0, 4: 0.6, 5: 0.7, 8: 0.5, 11: 0.05 }, played: {
    Void: sustain('Void', (c) => [bass(c)], [0.5, 0.6], 8), Departure: sustain('Departure', (c) => [bass(c)], [0.5, 0.6]),
    Crossing: sustain('Crossing', (c) => [bass(c)], [0.6, 0.75]), Horizon: sustain('Horizon', (c) => [bass(c)], [0.8, 0.9]),
    Arrival: sustain('Arrival', (c) => [bass(c)], [0.4, 0.4]),
  } },
  { instrument: 'Synth pad', mix: { name: 'Starlight', volume: 0.45, reverb: 0.7, echo: 0.15 }, played: {
    Void: sustain('Void', (c) => voicing(c, 57, 3), [0.3, 0.5], 4), Departure: sustain('Departure', (c) => voicing(c, 57, 3), [0.4, 0.45]),
    Arrival: sustain('Arrival', (c) => voicing(c, 57, 4), [0.45, 0.4]),
  } },
  { instrument: 'Grand piano', mix: { name: 'Signals (piano)', volume: 1.6, reverb: 0.75, echo: 0.45, pan: 0.1 }, settings: { 0: 0.2 }, played: {
    Void: sing(SIGNALS, [0.4, 0.45]), Arrival: sing(HOME, [0.42, 0.34]),
  } },
  { instrument: 'Cello', mix: { name: 'Theme (cello)', volume: 1.15, reverb: 0.5, pan: -0.1 }, played: {
    Departure: sing(THEME, [0.5, 0.7]), Crossing: sing(THEME, [0.65, 0.8]),
  } },
  { instrument: 'Pipe organ', mix: { name: 'Organ, flutes', volume: 1.3, reverb: 0.6, pan: 0.15 }, settings: { 1: 1, 2: 1, 3: 1 }, played: {
    Departure: pattern('Departure', RISING, 0.5, 62, [0.35, 0.55]), Crossing: pattern('Crossing', CASCADE, 0.25, 62, [0.5, 0.65]),
    Horizon: pattern('Horizon', CASCADE, 0.25, 67, [0.65, 0.75]),
  } },
  { instrument: 'Pipe organ', mix: { name: 'Organ, full', volume: 0.95, reverb: 0.6 }, settings: { 0: 1, 4: 1, 5: 1 }, played: {
    Horizon: sustain('Horizon', (c) => [bass(c) + 12, ...voicing(c, 50, 4)], [0.7, 0.85], 1), Arrival: [[16, 7.9, 38, 0.4], [16, 7.9, 45, 0.3]],
  } },
  { instrument: 'String ensemble', mix: { name: 'Strings', volume: 0.45, reverb: 0.5 }, played: {
    Departure: sustain('Departure', (c) => voicing(c, 50, 3), [0.3, 0.5]), Crossing: sustain('Crossing', (c) => voicing(c, 55, 4), [0.5, 0.65]),
    Horizon: sustain('Horizon', (c) => voicing(c, 60, 4), [0.7, 0.85], 1), Arrival: sustain('Arrival', (c) => voicing(c, 62, 3), [0.35, 0.25]),
  } },
  { instrument: 'Viola', mix: { name: 'Pulse (violas)', volume: 1.1, reverb: 0.35, pan: 0.25 }, settings: { 2: 0.1 }, played: {
    Crossing: pattern('Crossing', [0, 0, 1, 0, 0, 1, 2, 1], 0.5, 50, [0.45, 0.65], 0.3), Horizon: pattern('Horizon', [0, 0, 1, 0, 0, 1, 2, 1], 0.5, 50, [0.7, 0.8], 0.3),
  } },
  { instrument: 'Double bass', mix: { name: 'Basses', volume: 0.75, reverb: 0.35 }, played: {
    Departure: sustain('Departure', (c) => [bass(c) + 12], [0.4, 0.55]), Crossing: sustain('Crossing', (c) => [bass(c) + 12], [0.55, 0.7], 1),
    Horizon: sustain('Horizon', (c) => [bass(c) + 12], [0.75, 0.85], 1),
  } },
  { instrument: 'French horn', mix: { name: 'Horns', volume: 0.75, reverb: 0.55, pan: -0.25 }, played: {
    Crossing: sustain('Crossing', (c) => voicing(c, 50, 2), [0.35, 0.65]), Horizon: sing(SUMMIT, [0.75, 0.9], -12),
  } },
  { instrument: 'Trombone', mix: { name: 'Trombones', volume: 0.55, reverb: 0.45, pan: 0.2 }, played: {
    Horizon: sustain('Horizon', (c) => voicing(c, 45, 3), [0.65, 0.85], 1),
  } },
  { instrument: 'Trumpet', mix: { name: 'Trumpets', volume: 0.6, reverb: 0.55, pan: 0.1 }, played: { Horizon: sing(SUMMIT, [0.65, 0.85]) } },
  { instrument: 'Violin', mix: { name: 'High violins', volume: 0.55, reverb: 0.6, pan: -0.2 }, played: {
    Horizon: sing(SUMMIT, [0.7, 0.85], 12), Arrival: [[8, 7.9, 86, 0.3], [16, 3.95, 86, 0.28], [20, 3.9, 90, 0.24]],
  } },
  { instrument: 'Choir', mix: { volume: 0.42, reverb: 0.7 }, played: {
    Crossing: sustain('Crossing', (c) => voicing(c, 57, 3), [0.25, 0.55]), Horizon: sustain('Horizon', (c) => voicing(c, 60, 4), [0.7, 0.85], 1),
    Arrival: sustain('Arrival', (c) => voicing(c, 57, 3), [0.35, 0.2]),
  } },
  { instrument: 'Timpani', mix: { volume: 1.5, reverb: 0.45 }, played: {
    Crossing: timpani('Crossing', [0, 1.5], [0.35, 0.6]), Horizon: timpani('Horizon', [0, 1.5, 3], [0.75, 0.9]),
  } },
  { instrument: 'Tubular bells', mix: { volume: 1.3, reverb: 0.7 }, played: { Horizon: [0, 2, 4, 6].map((b): Played => [b * 4, 4, b % 4 ? 69 : 62, 0.6]) } },
  { instrument: 'Drum kit', mix: { name: 'Impacts', volume: 1.5, reverb: 0.8 }, played: {
    Horizon: [0, 2, 4, 6].flatMap((b): Played[] => [[b * 4, 1, DEEP, 0.95], [b * 4, 1, TOM, 0.6], ...(b % 4 ? [] : [[b * 4, 2, CRASH, 0.6] satisfies Played])]),
    Arrival: [[0, 1, DEEP, 0.9]],
  } },
  { instrument: 'Harp', mix: { volume: 1.0, reverb: 0.6, pan: -0.3 }, played: { Arrival: pattern('Arrival', [0, 1, 2, 3, 4, 3, 2, 1], 0.5, 50, [0.4, 0.28], 1.5) } },
]

export const beyondOrchestra = (): Project =>
  // Room above the quiet parts for the climax.
  ({ ...makeSong('Beyond the Last Star', BPM, 1, SECTIONS, orchestra()), volume: 0.5 })

/** The cello's theme, an octave up, over slow waves. */
export const BEYOND: Piece = {
  name: 'Beyond the Last Star (space)',
  score: twoHands(BPM, THEME.map((bar) => bar.map(([start, length, pitch]) => [start * 3, length * 3, pitch + 12])),
    (bar, third) => { const c = HARMONY.Departure[bar], low = bass(c) + 12; return [low, ...voicing(c, low + 5, 2)][third % 3] },
    (bar, third) => 0.85 + (0.25 * (bar + third / 12)) / 8),
  toBeat: (ms) => (ms * BPM) / 60_000, grid: 1 / 6, bpm: BPM, beatsPerBar: 4, length: 32,
  band: { label: 'Open with full orchestra', open: beyondOrchestra },
}
