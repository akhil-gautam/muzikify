// "Last Light", an original slow soul duet written for Muzikify, to hear how
// instruments sound alone and together. Every beat divides in three.
import type { Project, Track } from '../project/model.ts'
import { makeSong, twoHands, type Part, type Played, type Tune } from './compose.ts'
import type { Piece } from './pieces.ts'

const BPM = 56
const BAR = 12 // thirds of a beat

/** Notes of each chord from the bottom up, and the bass note under it. */
const CHORDS = {
  G: { bass: 31, notes: [43, 50, 55, 59, 62] },
  Bm7: { bass: 35, notes: [47, 54, 57, 62, 66] },
  B7: { bass: 35, notes: [47, 54, 57, 63, 66] },
  C: { bass: 36, notes: [48, 55, 60, 64, 67] },
  D: { bass: 38, notes: [50, 57, 62, 66, 69] },
  D7: { bass: 38, notes: [50, 57, 60, 66, 69] },
  Em: { bass: 40, notes: [52, 59, 64, 67, 71] },
  Am7: { bass: 33, notes: [45, 52, 55, 60, 64] },
}
type Chord = keyof typeof CHORDS
/** One entry per bar. Two chords share a bar equally. */
type Harmony = Chord[][]

// Tunes, in thirds of a beat.

const INTRO: Harmony = [['G'], ['C', 'D7']]
const VERSE: Harmony = [['G'], ['Bm7'], ['C'], ['D'], ['G'], ['B7'], ['C'], ['Am7', 'D7']]
const CHORUS: Harmony = [['C'], ['D'], ['Bm7'], ['Em'], ['Am7'], ['D7'], ['G'], ['G']]
const ENDING: Harmony = [['C', 'D7'], ['G']]

const VERSE_TUNE: Tune = [
  [[2, 1, 59], [3, 2, 62], [5, 1, 64], [6, 5, 62]],
  [[2, 1, 59], [3, 2, 62], [5, 1, 66], [6, 3, 64], [9, 3, 62]],
  [[1, 2, 64], [3, 3, 67], [6, 2, 64], [8, 1, 62], [9, 3, 64]],
  [[0, 2, 66], [2, 1, 64], [3, 7, 62]],
  [[2, 1, 62], [3, 2, 67], [5, 1, 69], [6, 5, 67]],
  [[2, 1, 66], [3, 2, 69], [5, 1, 71], [6, 3, 69], [9, 3, 66]],
  [[0, 3, 67], [3, 3, 64], [6, 3, 67], [9, 2, 71], [11, 1, 69]],
  [[0, 5, 67], [6, 2, 69], [8, 1, 66], [9, 3, 69]],
]
const CHORUS_TUNE: Tune = [
  [[0, 4, 76], [4, 1, 74], [5, 1, 72], [6, 3, 74], [9, 3, 71]],
  [[0, 4, 74], [4, 1, 72], [5, 1, 71], [6, 6, 69]],
  [[1, 2, 71], [3, 3, 74], [6, 3, 78], [9, 3, 74]],
  [[0, 5, 76], [5, 1, 74], [6, 6, 71]],
  [[0, 4, 72], [4, 1, 74], [5, 1, 76], [6, 3, 79], [9, 3, 76]],
  [[0, 3, 78], [3, 2, 76], [5, 1, 74], [6, 5, 72], [11, 1, 71]],
  [[0, 8, 71], [9, 3, 74]],
  [[0, 10, 67]],
]
const ENDING_TUNE: Tune = [[[0, 3, 72], [3, 3, 76], [6, 5, 74], [11, 1, 72]], [[0, 11, 71]]]

const chordAt = (bar: Chord[], third: number) => CHORDS[bar[Math.floor((third * bar.length) / BAR)]]

/** A phrase swells towards its middle, and notes on the beat lean a little. */
const shape = (bar: number, bars: number, third: number) =>
  0.9 + 0.14 * Math.sin((Math.PI * (bar + third / BAR)) / bars) + (third % 6 === 0 ? 0.05 : third % 3 === 0 ? 0.02 : 0)

/** The chorus for one instrument. */
export const LAST_LIGHT: Piece = {
  name: 'Last Light (soul ballad)',
  score: twoHands(BPM, CHORUS_TUNE, (bar, third) => { const { notes } = chordAt(CHORUS[bar], third); return [notes[0], notes[1], notes[3]][third % 3] },
    (bar, third) => shape(bar, 8, third)),
  toBeat: (ms) => (ms * BPM) / 60_000, grid: 1 / 3, bpm: BPM, beatsPerBar: 4, length: 32,
  band: { label: 'Open with full band', open: bandSong },
}

const sing = (tune: Tune, level: number, change = (pitch: number) => pitch): Played[] =>
  tune.flatMap((bar, b) => bar.map(([start, length, pitch]): Played =>
    [b * BAR + start, length * 0.96, change(pitch), level * shape(b, tune.length, start)]))

/** The second singer: a third below, in G major. */
const SCALE = [67, 69, 71, 72, 74, 76, 78, 79, 81]
const below = (pitch: number) => {
  const at = SCALE.indexOf(pitch) - 2
  return at >= 0 ? SCALE[at] : SCALE[at + 7] - 12
}

const eachBar = (chords: Harmony, play: (bar: Chord[], index: number) => Played[]) =>
  chords.flatMap((bar, i) => play(bar, i).map(([start, ...rest]): Played => [i * BAR + start, ...rest]))
const eachChord = (chords: Harmony, play: (chord: (typeof CHORDS)[Chord], length: number, index: number) => Played[]) =>
  eachBar(chords, (bar, i) => bar.flatMap((name, half) => {
    const length = BAR / bar.length
    return play(CHORDS[name], length, i).map(([start, ...rest]): Played => [half * length + start, ...rest])
  }))

const picking = (chords: Harmony, level: number) => eachBar(chords, (bar) =>
  [0, 1, 2, 3, 4, 3, 2, 1, 2, 3, 4, 3].map((string, i): Played =>
    [i, 2.6, chordAt(bar, i).notes[bar.length > 1 ? [0, 2, 3, 4, 3, 2][i % 6] : string], level * (i % 6 === 0 ? 1.15 : i % 3 === 0 ? 1.05 : 0.9)]))

const keys = (chords: Harmony, level: number) => eachBar(chords, (bar) => [0, 6].flatMap((start) =>
  chordAt(bar, start).notes.slice(1).map((pitch, i): Played => [start + i * 0.04, 5.5, pitch, level * (start ? 0.85 : 1)])))

const bassLine = (chords: Harmony, busy: boolean) => eachBar(chords, (bar) => {
  const [first, second] = [chordAt(bar, 0).bass, chordAt(bar, 6).bass]
  return busy
    ? [[0, 4.5, first, 0.72], [5, 0.8, second, 0.5], [6, 3, second, 0.68], [9, 1.8, second + 7, 0.52], [11, 0.8, second, 0.5]]
    : [[0, 5.6, first, 0.64], [6, 5.4, second, 0.55]]
})

const [KICK, RIM, SNARE, HAT, OPEN_HAT, CRASH, RIDE] = [36, 37, 38, 42, 46, 49, 51]
const drums = (bars: number, full: boolean): Played[] => Array.from({ length: bars }, (_, b): Played[] => {
  const fill = b === bars - 1
  const hits: Played[] = [[0, 1, KICK, 0.8], [6, 1, KICK, 0.7], [3, 1, full ? SNARE : RIM, full ? 0.75 : 0.5]]
  if (full) hits.push([5, 1, KICK, 0.5])
  if (full && b === 0) hits.push([0, 1, CRASH, 0.6])
  for (let i = 0; i < (fill ? 9 : BAR); i++) hits.push([i, 1, full ? RIDE : HAT, i % 3 === 0 ? 0.48 : 0.28])
  if (fill) hits.push([9, 1, 50, 0.6], [10, 1, 47, 0.65], [11, 1, 43, 0.72])
  else hits.push([9, 1, full ? SNARE : RIM, full ? 0.8 : 0.52])
  if (!full && b % 4 === 3 && !fill) hits.push([11, 1, OPEN_HAT, 0.35])
  return hits.map(([start, ...rest]) => [b * BAR + start, ...rest])
}).flat()

const pad = (chords: Harmony, level: number, up: number) => eachChord(chords, ({ notes }, length) =>
  [notes[1], notes[3], notes[4]].map((pitch): Played => [0, length * 0.98, pitch + up, level]))

/** The whole song for a band of nine, with a clip for each section. */
export function bandSong(): Project {
  const sections = { Intro: [0, 2], Verse: [2, 8], Chorus: [10, 8], Ending: [18, 2] } satisfies Record<string, [number, number]>
  const parts: Part<keyof typeof sections>[] = []
  const add = (instrument: string, mix: Partial<Track>, played: Part<keyof typeof sections>['played']) => parts.push({ instrument, mix, played })
  const crash: Played[] = [[0, 1, KICK, 0.7], [0, 1, CRASH, 0.5], [BAR, 1, KICK, 0.65], [BAR, 1, CRASH, 0.4]]

  add('Tenor saxophone', { name: 'First voice (sax)', pan: -0.15, reverb: 0.35, echo: 0.08, volume: 0.95 }, {
    Verse: sing(VERSE_TUNE, 0.66), Chorus: sing(CHORUS_TUNE, 0.55, (p) => below(p)), Ending: sing(ENDING_TUNE, 0.5, (p) => below(p)),
  })
  add('Violin', { name: 'Second voice (violin)', pan: 0.15, reverb: 0.4, echo: 0.08 }, {
    Chorus: sing(CHORUS_TUNE, 0.72), Ending: sing(ENDING_TUNE, 0.6),
  })
  add('Electric guitar', { pan: -0.35, volume: 0.75, reverb: 0.35 }, {
    Intro: picking(INTRO, 0.55), Verse: picking(VERSE, 0.48), Chorus: picking(CHORUS, 0.5), Ending: picking(ENDING, 0.42),
  })
  add('Electric piano', { pan: 0.3, volume: 1.05 }, {
    Verse: keys(VERSE, 0.4), Chorus: keys(CHORUS, 0.46), Ending: keys(ENDING, 0.38),
  })
  add('Grand piano', { pan: 0.1, volume: 0.8 }, { Chorus: keys(CHORUS, 0.5), Ending: keys(ENDING, 0.42) })
  add('Electric bass', { reverb: 0.05, compressor: 0.35 }, {
    Verse: bassLine(VERSE, false), Chorus: bassLine(CHORUS, true), Ending: bassLine(ENDING, false),
  })
  add('Drum kit', { reverb: 0.2, compressor: 0.25, volume: 1.1 }, {
    Verse: drums(8, false), Chorus: drums(8, true), Ending: crash,
  })
  add('String ensemble', { volume: 0.42, reverb: 0.5 }, { Chorus: pad(CHORUS, 0.5, 12), Ending: pad(ENDING, 0.42, 12) })
  add('Choir', { volume: 0.5, reverb: 0.55 }, { Ending: pad(ENDING, 0.45, 0) })
  return makeSong('Last Light', BPM, 1 / 3, sections, parts)
}
