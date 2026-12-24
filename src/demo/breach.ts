// "The Breach", an original action score written for Muzikify: something is
// coming, it arrives with a bang, and then the fight is on.
import type { Project } from '../project/model.ts'
import { makeSong, twoHands, type Part, type Played, type Tune } from './compose.ts'
import type { Piece } from './pieces.ts'

const BPM = 152

/** The root as a pitch class, and how far above it the third is. */
type Chord = [root: number, third: 3 | 4]
const minor = (root: number): Chord => [root, 3]
const major = (root: number): Chord => [root, 4]
const [Cm, Fm, Db, Eb, G, Ab, A, Bb] = [minor(0), minor(5), major(1), major(3), major(7), major(8), major(9), major(10)]

const SECTIONS = {
  Omen: [0, 12], Approach: [12, 8], Impact: [20, 4], Battle: [24, 16], Clash: [40, 8], Finale: [48, 12], End: [60, 3],
} satisfies Record<string, [number, number]>
type Section = keyof typeof SECTIONS

/** One chord per bar. */
const HARMONY = {
  Impact: [Cm, Cm, Cm, Cm],
  Battle: [Cm, Cm, Ab, Bb, Cm, Cm, Fm, G, Cm, Cm, Ab, Bb, Eb, Bb, Fm, G],
  Clash: [Ab, Ab, Bb, Bb, Db, Db, G, A],
  // A step higher for the last push.
  Finale: [Cm, Cm, Ab, Bb, Cm, Cm, Fm, G, Ab, Bb, Ab, Bb].map(([root, third]): Chord => [(root + 2) % 12, third]),
}

// Tunes, in beats.
/** A distant call that keeps coming back, each time a little more wrong. */
const CALL: Tune = [
  [], [], [[0, 3, 48], [3, 1, 49]], [[0, 4, 48]], [], [], [[0, 2, 48], [2, 2, 51]], [[0, 4, 49]],
  [], [], [[0, 1.5, 48], [1.5, 1.5, 51], [3, 1, 54]], [[0, 4, 54]],
]
const THEME: Tune = [
  [[0, 1.5, 60], [1.5, 0.5, 62], [2, 2, 63]],
  [[0, 1.5, 67], [1.5, 0.5, 65], [2, 2, 63]],
  [[0, 1.5, 68], [1.5, 0.5, 67], [2, 1, 65], [3, 1, 63]],
  [[0, 3, 62], [3, 1, 65]],
  [[0, 1.5, 67], [1.5, 0.5, 68], [2, 2, 67]],
  [[0, 1.5, 72], [1.5, 0.5, 70], [2, 2, 67]],
  [[0, 1.5, 68], [1.5, 0.5, 67], [2, 1, 65], [3, 1, 68]],
  [[0, 2, 67], [2, 2, 71]],
  [[0, 1.5, 72], [1.5, 0.5, 74], [2, 2, 75]],
  [[0, 1.5, 79], [1.5, 0.5, 77], [2, 2, 75]],
  [[0, 1.5, 80], [1.5, 0.5, 79], [2, 1, 77], [3, 1, 75]],
  [[0, 3, 74], [3, 1, 77]],
  [[0, 1.5, 79], [1.5, 0.5, 77], [2, 2, 75]],
  [[0, 1.5, 77], [1.5, 0.5, 75], [2, 2, 74]],
  [[0, 1, 72], [1, 1, 75], [2, 1, 77], [3, 1, 80]],
  [[0, 2, 79], [2, 2, 83]],
]
const CLIMB: Tune = [[[0, 2, 68], [2, 2, 72]], [[0, 2, 70], [2, 2, 74]], [[0, 2, 72], [2, 2, 75]], [[0, 1, 74], [1, 1, 77], [2, 2, 79]]]
/** As written for the battle's key; the finale plays it two semitones up. */
const LAST_PUSH: Tune = [...THEME.slice(0, 8), ...CLIMB]

const rootAt = ([root]: Chord, low: number) => low + ((((root - low) % 12) + 12) % 12)
/** The chord upwards from its root, over two octaves. */
const tones = (chord: Chord, low: number) => [0, chord[1], 7, 12, 12 + chord[1], 19, 24, 24 + chord[1]].map((up) => rootAt(chord, low) + up)
type Voicing = (chord: Chord) => number[]
const root = (low: number): Voicing => (chord) => [rootAt(chord, low)]
const fifth = (low: number): Voicing => (chord) => [rootAt(chord, low), rootAt(chord, low) + 7]
const triad = (low: number): Voicing => (chord) => tones(chord, low).slice(0, 3)
const octaves = (low: number): Voicing => (chord) => [rootAt(chord, low), rootAt(chord, low) + 12]
const upper = (low: number): Voicing => (chord) => tones(chord, low).slice(1, 3)

type Swell = [from: number, to: number]
const ramp = ([from, to]: Swell, at: number, of: number) => from + ((to - from) * at) / Math.max(1, of - 1)
const eachBar = (chords: Chord[], play: (chord: Chord, bar: number) => Played[]): Played[] =>
  chords.flatMap((chord, b) => play(chord, b).map(([start, ...rest]): Played => [b * 4 + start, ...rest]))
const later = (notes: Played[], beats: number) => notes.map(([start, ...rest]): Played => [start + beats, ...rest])

/** Three, three and two: the accents everything in the fight leans on. */
const ACCENTS = [0, 1.5, 3]

/** Eighth notes round the chord. Each step is one of its `tones`. */
const ostinato = (chords: Chord[], low: number, steps: number[], loud: number, up = 0) => eachBar(chords, (chord) =>
  steps.map((step, i): Played => [i / 2, 0.42, tones(chord, low)[step] + up, loud * (ACCENTS.includes(i / 2) ? 1.2 : 0.85)]))
const stabs = (chords: Chord[], notes: Voicing, loud: number, length = 0.7) => eachBar(chords, (chord) =>
  ACCENTS.flatMap((beat) => notes(chord).map((pitch): Played => [beat, length, pitch, loud * (beat ? 0.88 : 1)])))
const held = (chords: Chord[], notes: Voicing, loud: Swell) => eachBar(chords, (chord, b) =>
  notes(chord).map((pitch): Played => [0, 3.95, pitch, ramp(loud, b, chords.length)]))
const sing = (tune: Tune, loud: Swell, up = 0): Played[] => tune.flatMap((bar, b) =>
  bar.map(([start, length, pitch]): Played => [b * 4 + start, length * 0.97, pitch + up, ramp(loud, b, tune.length)]))
/** The same notes struck at each of the times. The first is the hardest. */
const hits = (times: number[], pitches: number[], length: number, loud: number): Played[] =>
  times.flatMap((time) => pitches.map((pitch): Played => [time, length, pitch, loud * (time ? 0.85 : 1)]))
/** Grows bar by bar, and breaks off two beats before the end of the build. */
const swell = (bars: number[], pitches: (bar: number) => number[], loud: Swell): Played[] => bars.flatMap((b, i) =>
  pitches(b).map((pitch): Played => [b * 4, b === 7 ? 2 : 3.95, pitch, ramp(loud, i, bars.length)]))
const roll = (from: number, beats: number, pitch: number, [quiet, full]: Swell) =>
  Array.from({ length: beats * 6 }, (_, i): Played => [from + i / 6, 0.16, pitch, quiet + ((full - quiet) * i) / (beats * 6)])

const [DEEP, RIM, SNARE, CLAP, TIGHT, FLOOR, HAT, LOW_TOM, MID_TOM, CRASH, HIGH_TOM, CHINA] = [35, 37, 38, 39, 40, 41, 42, 43, 47, 49, 50, 52]

/** A heartbeat. */
const pulse = (at: number, loud: number): Played[] => [[at, 0.5, DEEP, loud], [at + 0.75, 0.5, DEEP, loud * 0.7]]
/** It quickens until it is a drum roll, then stops dead. */
const QUICKENING: Played[] = [
  ...[0, 4, 8, 10, 12, 14].flatMap((at, i) => pulse(at, 0.6 + 0.04 * i)),
  ...Array.from({ length: 8 }, (_, i): Played => [16 + i, 0.5, DEEP, 0.8 + 0.015 * i]),
  ...Array.from({ length: 8 }, (_, i): Played => [24 + i / 2, 0.4, DEEP, 0.88 + 0.01 * i]),
  ...Array.from({ length: 8 }, (_, i): Played => [28 + i / 4, 0.2, DEEP, 0.94 + 0.008 * i]),
]
/** When the whole orchestra strikes after the bang. */
const BLOWS = [0, 4, 6.5, 8, 9.5, 11, 12, 13.5, 15, 15.5]

function warDrums(bars: number, loud: number): Played[] {
  const out: Played[] = []
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < 16; i++) {
      const accent = [0, 3, 6, 8, 11, 14].indexOf(i)
      out.push([b * 4 + i / 4, 0.25, accent < 0 ? FLOOR : [FLOOR, LOW_TOM, MID_TOM][accent % 3], loud * (accent < 0 ? 0.4 : 1)])
    }
    out.push([b * 4, 0.5, DEEP, loud], [b * 4 + 2.5, 0.5, DEEP, loud * 0.85])
  }
  return out
}

function snares(bars: number, loud: number): Played[] {
  const out: Played[] = []
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < 16; i++) {
      const at = b * 4 + i / 4
      // The last bar is a roll into whatever comes next.
      if (b === bars - 1 && i >= 8) { out.push([at, 0.25, SNARE, loud * (0.5 + 0.07 * (i - 8))]); continue }
      out.push(i % 2 ? [at, 0.25, TIGHT, loud * 0.3] : [at, 0.25, HAT, loud * (i % 4 ? 0.3 : 0.45)])
      if (i === 4 || i === 12 || i === 15) out.push([at, 0.25, SNARE, loud * (i === 15 ? 0.6 : 1)])
    }
    if (b % 4 === 0) out.push([b * 4, 2, b % 8 ? CHINA : CRASH, loud * 0.7])
  }
  return out
}

const timpani = (chords: Chord[], loud: number) => eachBar(chords, (chord) => {
  const p = rootAt(chord, 36)
  return [[0, 0.9, p, loud], [1.5, 0.9, p, loud * 0.8], [3, 0.5, p, loud * 0.85], [3.5, 0.25, p, loud * 0.6], [3.75, 0.25, p, loud * 0.7]]
})

const chug = (chords: Chord[], loud: number) => eachBar(chords, (chord) => Array.from({ length: 8 }, (_, i) => {
  const low = rootAt(chord, 40)
  const accent = ACCENTS.includes(i / 2)
  return [low, low + 7, ...(accent ? [low + 12] : [])].map((pitch): Played => [i / 2, 0.4, pitch, loud * (accent ? 1.15 : 0.8)])
}).flat())

// The clash: low brass strikes, and the high instruments answer with a run.
const strike = (notes: Voicing, loud: number) => eachBar(HARMONY.Clash, (chord, b) => (b % 2 ? [] :
  [[0, 1.4], [2, 0.45], [2.5, 0.45], [3, 0.9]].flatMap(([at, length]) => notes(chord).map((pitch): Played => [at, length, pitch, loud]))))
const answer = (loud: number) => eachBar(HARMONY.Clash, (chord, b) => (b % 2 ?
  [0, 1, 2, 3, 4, 5, 6, 7, 7, 6, 5, 4, 3, 2, 1, 0].map((step, i): Played => [i / 4, 0.24, tones(chord, 65)[step], loud * (i % 4 ? 0.85 : 1.1)]) : []))

const CELLO = [0, 0, 3, 0, 2, 0, 3, 2]
const VIOLA = [1, 1, 3, 1, 2, 1, 4, 2]
const VIOLIN = [3, 2, 3, 4, 3, 2, 3, 5]
const BASS = [0, 0, 0, 3, 0, 0, 3, 0]
const { Impact, Battle, Clash, Finale } = HARMONY

const orchestra = (): Part<Section>[] => [
  { instrument: 'Synth bass', mix: { name: 'Deep drone', volume: 0.7, reverb: 0.25 }, settings: { 0: 3, 1: 0.22, 2: 0.1, 3: 0, 4: 0.6, 5: 0.7, 8: 0.5, 11: 0.05 }, played: {
    Omen: [[0, 48, 24, 0.55]], Approach: [[0, 30, 24, 0.7], [0, 30, 36, 0.5]], Clash: held(Clash, root(24), [0.6, 0.8]), End: [[0, 8, 26, 0.7]],
  } },
  { instrument: 'Drum kit', mix: { name: 'Heartbeat & impacts', volume: 1.15, reverb: 0.6 }, played: {
    Omen: [0, 8, 16, 24, 32, 36, 40, 44].flatMap((at, i) => pulse(at, 0.65 + 0.05 * i)),
    Approach: QUICKENING,
    Impact: [...hits(BLOWS, [DEEP, FLOOR], 0.5, 1), [0, 2, CRASH, 0.95], [0, 2, CHINA, 0.8], [8, 2, CRASH, 0.7]],
    Battle: hits([0, 32], [DEEP, LOW_TOM], 1, 1),
    Clash: eachBar(Clash, (_, b) => [[0, 0.5, DEEP, 0.9], ...(b % 2 ? [[3.25, 0.25, CLAP, 0.6], [3.5, 0.25, CLAP, 0.7]] : [[1.5, 0.5, CHINA, 0.55], [2.25, 0.25, RIM, 0.5]]) as Played[]]),
    Finale: [...hits([0, 16, 32], [DEEP, CRASH], 1.5, 0.8), ...hits([46, 46.5, 47, 47.5], [DEEP], 0.4, 1.1)],
    End: [[0, 1, DEEP, 0.9], [0, 1, FLOOR, 0.8], [0, 3, CRASH, 0.85], [0, 3, CHINA, 0.7]],
  } },
  { instrument: 'String ensemble', mix: { name: 'Shivers (tremolo strings)', volume: 0.6, reverb: 0.5 }, settings: { 0: 2 }, played: {
    Omen: [[0, 16, 48, 0.3], [0, 16, 55, 0.3], [16, 16, 48, 0.38], [16, 16, 56, 0.38], [32, 16, 48, 0.46], [32, 16, 51, 0.46], [32, 16, 54, 0.46]],
    // Creeping upwards a semitone a bar.
    Approach: swell([0, 1, 2, 3, 4, 5, 6, 7], (b) => [48 + b, 54 + b, 57 + b], [0.4, 0.9]),
    Impact: [[0, 16, 79, 0.5], [0, 16, 84, 0.5]],
    Battle: held(Battle, upper(72), [0.4, 0.55]), Clash: held(Clash, upper(60), [0.4, 0.7]), Finale: held(Finale, upper(72), [0.55, 0.7]),
    End: [[0, 6, 81, 0.6], [0, 6, 86, 0.6]],
  } },
  { instrument: 'Double bass', mix: { name: 'Basses', volume: 0.9, reverb: 0.3 }, played: {
    Omen: [[0, 16, 36, 0.5], [16, 16, 36, 0.55], [32, 16, 36, 0.6]], Approach: [[0, 16, 36, 0.6], [16, 14, 36, 0.8]],
    Impact: hits(BLOWS, [36], 0.8, 0.9), Battle: ostinato(Battle, 28, BASS, 0.7), Clash: ostinato(Clash, 28, BASS, 0.7),
    Finale: ostinato(Finale, 28, BASS, 0.78), End: [[0, 6, 38, 0.9]],
  } },
  { instrument: 'French horn', mix: { name: 'Horns', volume: 0.8, reverb: 0.5, pan: -0.25 }, played: {
    Omen: sing(CALL, [0.4, 0.6]), Approach: swell([4, 5, 6, 7], () => [55, 61], [0.4, 0.9]), Impact: hits(BLOWS, [55, 60], 0.8, 0.85),
    Battle: sing(THEME, [0.75, 0.88], -12), Clash: held(Clash, fifth(48), [0.5, 0.8]), Finale: sing(LAST_PUSH, [0.85, 0.95], -10),
    End: [[0, 6, 57, 0.9], [0, 6, 62, 0.9]],
  } },
  { instrument: 'Tubular bells', mix: { volume: 1.2, reverb: 0.7 }, played: {
    Omen: [[0, 8, 60, 0.5], [16, 8, 60, 0.55], [32, 8, 60, 0.6], [40, 4, 60, 0.6], [44, 4, 60, 0.65]],
    Approach: [0, 8, 16, 20, 24].map((at, i): Played => [at, 4, 60, 0.6 + 0.05 * i]), Impact: [[0, 8, 60, 0.9]],
    Battle: [[0, 8, 60, 0.7], [32, 8, 60, 0.7]], Finale: [0, 4, 8].map((b): Played => [b * 4, 8, rootAt(Finale[b], 60), 0.8]), End: [[0, 8, 62, 0.9]],
  } },
  { instrument: 'Grand piano', mix: { name: 'Low piano', volume: 0.45, reverb: 0.5 }, settings: { 0: 0.8 }, played: {
    Omen: hits([16, 32, 40], [24, 36], 4, 0.75), Approach: hits([0, 8, 16, 20, 24], [24, 36], 3.5, 0.85), Impact: hits(BLOWS, [24, 36, 48], 1, 0.8),
    Battle: stabs(Battle, octaves(24), 0.75, 0.6), Finale: stabs(Finale, octaves(24), 0.85, 0.6), End: [[0, 8, 26, 1], [0, 8, 38, 1], [0, 8, 50, 0.9]],
  } },
  { instrument: 'Cello', mix: { name: 'Cellos', volume: 1, reverb: 0.3, pan: -0.15 }, settings: { 2: 0.1 }, played: {
    Impact: ostinato(Impact, 36, CELLO, 0.6).filter(([start]) => start >= 4), Battle: ostinato(Battle, 36, CELLO, 0.7),
    Clash: ostinato(Clash, 36, CELLO, 0.65), Finale: ostinato(Finale, 36, CELLO, 0.78), End: [[0, 6, 38, 0.9], [0, 6, 45, 0.9]],
  } },
  { instrument: 'Viola', mix: { name: 'Violas', volume: 1.2, reverb: 0.3, pan: 0.2 }, settings: { 2: 0.1 }, played: {
    Impact: ostinato(Impact, 48, VIOLA, 0.6).filter(([start]) => start >= 8), Battle: ostinato(Battle, 48, VIOLA, 0.65),
    Clash: ostinato(Clash, 48, VIOLA, 0.6), Finale: ostinato(Finale, 48, VIOLA, 0.72), End: [[0, 6, 50, 0.9], [0, 6, 57, 0.9]],
  } },
  { instrument: 'Violin', mix: { name: 'Violins', volume: 0.8, reverb: 0.45, pan: -0.25 }, played: {
    // A scramble upwards into the silence.
    Approach: Array.from({ length: 8 }, (_, i): Played => [28 + i / 4, 0.24, 79 + i, 0.5 + 0.05 * i]),
    Battle: [...ostinato(Battle.slice(0, 8), 60, VIOLIN, 0.6), ...later(ostinato(Battle.slice(8), 60, VIOLIN, 0.66, 12), 32)],
    Clash: answer(0.7), Finale: sing(LAST_PUSH, [0.8, 0.92], 14), End: [[0, 6, 74, 0.85], [0, 6, 86, 0.8]],
  } },
  { instrument: 'Xylophone', mix: { volume: 1.6, reverb: 0.35, pan: 0.3 }, played: {
    Battle: later(ostinato(Battle.slice(8), 72, VIOLIN, 0.5), 32), Clash: answer(0.6), Finale: ostinato(Finale, 72, VIOLIN, 0.55),
  } },
  { instrument: 'Trombone', mix: { name: 'Trombones', volume: 0.7, reverb: 0.4, pan: 0.2 }, played: {
    Approach: swell([4, 5, 6, 7], () => [48, 54], [0.45, 0.95]), Impact: hits(BLOWS, [48, 55], 0.8, 0.9), Battle: stabs(Battle, triad(43), 0.75),
    Clash: strike(fifth(43), 0.85), Finale: stabs(Finale, triad(43), 0.85), End: [[0, 6, 50, 0.95], [0, 6, 57, 0.95]],
  } },
  { instrument: 'Tuba', mix: { volume: 0.9, reverb: 0.35 }, played: {
    Approach: swell([4, 5, 6, 7], () => [36], [0.5, 0.95]), Impact: hits(BLOWS, [36], 0.8, 0.95), Battle: stabs(Battle, root(28), 0.8),
    Clash: strike(root(28), 0.9), Finale: stabs(Finale, root(28), 0.9), End: [[0, 6, 38, 1]],
  } },
  { instrument: 'Trumpet', mix: { name: 'Trumpets', volume: 0.8, reverb: 0.5, pan: 0.1 }, played: {
    Impact: hits(BLOWS, [67, 72], 0.6, 0.85),
    Battle: [...stabs(Battle.slice(0, 8), (chord) => [rootAt(chord, 60) + 7, rootAt(chord, 60) + 12], 0.75, 0.5).filter(([start]) => [3, 7].includes(Math.floor(start / 4))),
      ...later(sing(THEME.slice(8), [0.75, 0.9]), 32)],
    Clash: later(sing([[[0, 0.5, 67], [0.5, 0.5, 67], [1, 1, 71], [2, 0.5, 71], [2.5, 0.5, 71], [3, 1, 74]], [[0, 0.5, 69], [0.5, 0.5, 69], [1, 1, 73], [2, 2, 76]]], [0.8, 0.9]), 24),
    Finale: sing(LAST_PUSH, [0.85, 0.95], 2), End: [[0, 6, 69, 0.9], [0, 6, 74, 0.9]],
  } },
  { instrument: 'Choir', mix: { volume: 0.55, reverb: 0.6 }, played: {
    Approach: swell([4, 5, 6, 7], (b) => [51 + b, 56 + b], [0.4, 0.85]), Impact: [[0, 8, 60, 0.7], [0, 8, 67, 0.7], [0, 8, 72, 0.7]],
    Battle: later(held(Battle.slice(8), triad(55), [0.55, 0.7]), 32), Clash: later(held(Clash.slice(6), triad(55), [0.6, 0.8]), 24),
    Finale: held(Finale, triad(55), [0.7, 0.85]), End: [[0, 6, 62, 0.8], [0, 6, 69, 0.8], [0, 6, 74, 0.8]],
  } },
  { instrument: 'Timpani', mix: { volume: 1.15, reverb: 0.4 }, played: {
    Omen: [[0, 2, 36, 0.4], [16, 2, 36, 0.45], [32, 2, 36, 0.5]], Approach: [...hits([0, 8, 16], [36], 2, 0.65), ...roll(24, 6, 36, [0.3, 0.95])],
    Impact: [...hits(BLOWS, [36], 1, 0.95), [0, 1, 48, 0.9]], Battle: timpani(Battle, 0.78),
    Clash: [...eachBar(Clash.slice(0, 7), (chord): Played[] => [[0, 0.9, rootAt(chord, 36), 0.8], [2.5, 0.9, rootAt(chord, 36), 0.7]]), ...roll(28, 4, 45, [0.35, 0.85])],
    Finale: timpani(Finale, 0.86), End: [[0, 1, 38, 1], [0, 1, 50, 0.9]],
  } },
  { instrument: 'Drum kit', mix: { name: 'War drums', volume: 1.0, reverb: 0.35, compressor: 0.3 }, played: {
    Impact: [...hits(BLOWS.slice(1, 6), [LOW_TOM], 0.5, 1), ...[HIGH_TOM, HIGH_TOM, MID_TOM, MID_TOM, 45, LOW_TOM, FLOOR, FLOOR].map((drum, i): Played => [14 + i / 4, 0.25, drum, 0.6 + 0.05 * i])],
    Battle: warDrums(16, 0.85),
    Clash: eachBar(Clash, (): Played[] => [[0, 0.5, DEEP, 1], [0, 0.5, FLOOR, 0.9], [0.75, 0.5, FLOOR, 0.6], [1.5, 0.5, FLOOR, 0.85], [2.5, 0.5, LOW_TOM, 0.9], [3, 0.5, LOW_TOM, 0.7], [3.5, 0.5, 45, 0.8]]),
    Finale: warDrums(12, 0.95),
  } },
  { instrument: 'Drum kit', mix: { name: 'Snare & cymbals', volume: 1.8, reverb: 0.3 }, played: {
    Approach: [...Array.from({ length: 8 }, (_, i): Played => [24 + i / 2, 0.25, SNARE, 0.3 + 0.04 * i]), ...Array.from({ length: 8 }, (_, i): Played => [28 + i / 4, 0.25, SNARE, 0.6 + 0.05 * i])],
    Battle: snares(16, 0.8),
    Clash: eachBar(Clash, (): Played[] => [[1, 0.25, SNARE, 0.85], [3, 0.25, SNARE, 0.9], [2.75, 0.25, TIGHT, 0.35], [0.5, 0.25, HAT, 0.35], [1.5, 0.25, HAT, 0.35], [2.5, 0.25, HAT, 0.35]]),
    Finale: snares(12, 0.9),
  } },
  { instrument: 'Electric guitar', mix: { name: 'Guitar (driven)', volume: 1.1, reverb: 0.25, pan: 0.35 }, settings: { 8: 0.65, 4: 1 }, played: {
    Impact: hits(BLOWS, [48, 55, 60], 4, 0.9), Battle: chug(Battle, 0.7), Clash: held(Clash, (chord) => [...fifth(40)(chord), rootAt(chord, 40) + 12], [0.7, 0.85]),
    Finale: chug(Finale, 0.78), End: [[0, 8, 50, 0.9], [0, 8, 57, 0.9], [0, 8, 62, 0.9]],
  } },
]

export const breachOrchestra = (): Project => ({ ...makeSong('The Breach', BPM, 1, SECTIONS, orchestra()), volume: 0.39 })

/** For one instrument: four bars of the call over a low rumble, then the battle theme at a gallop. */
export const BREACH: Piece = {
  name: 'The Breach (battle)',
  score: twoHands(BPM, [CALL[2], CALL[3], CALL[10], CALL[11], ...THEME].map((bar) => bar.map(([start, length, pitch]) => [start * 3, length * 3, pitch])),
    (bar, third) => (bar < 4 ? [36, 43, 36] : [0, 7, 12].map((up) => rootAt(Battle[bar - 4], 36) + up))[third % 3],
    (bar, third) => (bar < 4 ? 0.55 + 0.1 * bar : 1.2 + (third % 6 ? 0 : 0.1))),
  toBeat: (ms) => (ms * BPM) / 60_000, grid: 1 / 6, bpm: BPM, beatsPerBar: 4, length: 80,
  band: { label: 'Open with full orchestra', open: breachOrchestra },
}
