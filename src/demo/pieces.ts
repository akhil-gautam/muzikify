// Pieces for trying out instruments, and how each instrument would play them.
import type { Instrument } from '../audio/instruments.ts'
import { FUR_ELISE } from './furElise.ts'
import type { Project } from '../project/model.ts'
import { BEYOND } from './beyond.ts'
import { BREACH } from './breach.ts'
import { LAST_LIGHT } from './lastLight.ts'

export type DemoEvent =
  | { at: number; type: 'on'; note: number; velocity: number; bass?: boolean }
  | { at: number; type: 'off'; note: number; bass?: boolean }
  | { at: number; type: 'pedal'; down: boolean }

export interface Piece {
  name: string
  /** As a pianist plays it, in milliseconds. The left hand moves in threes. */
  score: DemoEvent[]
  toBeat(ms: number): number
  /** Shortest step of the written notes, in beats. */
  grid: number
  bpm: number
  beatsPerBar: number
  /** In beats. */
  length: number
  /** The same music arranged for many instruments, as a song of its own. */
  band?: { label: string; open(): Project }
}

export const PIECES: Piece[] = [FUR_ELISE, LAST_LIGHT, BEYOND, BREACH]

type Player = Pick<Instrument, 'range' | 'sustains' | 'drums'>

/** The piece as this instrument would play it. Timing is the same for all. */
export function arrangeFor({ range: [low, high], sustains, drums }: Player, { score }: Piece = FUR_ELISE): DemoEvent[] {
  if (drums) return drumArrangement(drums, score)
  // Notes below the instrument move up by octaves until it can reach them.
  const fit = (note: number) => {
    while (note < low) note += 12
    while (note > high) note -= 12
    return note
  }
  interface Played { on: number; off: number; note: number; velocity: number; bass: boolean }
  const played: Played[] = []
  for (const e of score) {
    if (e.type === 'on') {
      const bass = e.bass ?? false
      // A sustained accompaniment covers the tune far more than a fading one.
      played.push({ on: e.at, off: Infinity, note: e.note, velocity: e.velocity * (bass && sustains ? 0.6 : 1), bass })
    } else if (e.type === 'off') {
      const start = played.findLast((p) => p.note === e.note && p.bass === (e.bass ?? false) && p.off === Infinity)
      if (start) start.off = e.at
    }
  }
  const kept: Played[] = []
  for (const p of played) {
    p.note = fit(p.note)
    const previous = kept.findLast((k) => k.note === p.note)
    if (previous && previous.off > p.on) {
      // Octave shifts can land on a note that is still sounding.
      if (p.bass) {
        previous.off = Math.max(previous.off, p.off)
        continue
      }
      previous.off = p.on - 5
    }
    kept.push(p)
  }
  const events: DemoEvent[] = kept.flatMap(({ on, off, note, velocity }) => [
    { at: on, type: 'on' as const, note, velocity },
    { at: off, type: 'off' as const, note },
  ])
  // A held pedal would pile up notes that never fade.
  if (!sustains) events.push(...score.filter((e) => e.type === 'pedal'))
  return events.sort((a, b) => a.at - b.at)
}

/** The same arrangement as a clip on the beat grid. */
export function clipFor(instrument: Player, piece: Piece = FUR_ELISE) {
  const { toBeat } = piece
  const grid = (beat: number) => Math.round(beat / piece.grid) * piece.grid
  const notes: { start: number; length: number; pitch: number; velocity: number }[] = []
  const pedals: { start: number; end: number }[] = []
  for (const e of arrangeFor(instrument, piece)) {
    if (e.type === 'on') notes.push({ start: grid(toBeat(e.at)), length: 0, pitch: e.note, velocity: e.velocity })
    else if (e.type === 'pedal') {
      if (e.down) pedals.push({ start: toBeat(e.at), end: 0 })
      else pedals.at(-1)!.end = toBeat(e.at)
    } else {
      const note = notes.findLast((n) => n.pitch === e.note && !n.length)
      if (note) note.length = Math.max(0.2, toBeat(e.at) - note.start)
    }
  }
  return { notes, pedals, bpm: piece.bpm, beatsPerBar: piece.beatsPerBar, length: piece.length }
}

/** Drums play the rhythm: the tune's rise and fall becomes a line across the drums. */
function drumArrangement({ melody, bass }: NonNullable<Instrument['drums']>, score: DemoEvent[]): DemoEvent[] {
  const hits = score.filter((e) => e.type === 'on')
  const pitches = [...new Set(hits.filter((e) => !e.bass).map((e) => e.note))].sort((a, b) => a - b)
  let beat = 0
  return hits.flatMap((e) => {
    // The left hand always comes in threes: a low beat and two light ones.
    const note = e.bass ? bass[beat++ % 3] : melody[pitches.indexOf(e.note) % melody.length]
    const velocity = Math.min(1, e.velocity * 1.35)
    return [
      { at: e.at, type: 'on' as const, note, velocity },
      { at: e.at + 90, type: 'off' as const, note },
    ]
  }).sort((a, b) => a.at - b.at)
}
