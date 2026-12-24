// Helpers for writing demo songs as data.
import { newClip, newId, newProject, newTrack, type Note, type Project, type Track } from '../project/model.ts'
import type { DemoEvent } from './pieces.ts'

/** Bars of notes: start within the bar, length, pitch. */
export type Tune = [start: number, length: number, pitch: number][][]
export type Played = [start: number, length: number, pitch: number, velocity: number]

/** A tune over a left hand moving in threes, for one instrument. Bars last four beats, and times are thirds of a beat. */
export function twoHands(bpm: number, tune: Tune, left: (bar: number, third: number) => number, loud: (bar: number, third: number) => number): DemoEvent[] {
  const ms = (third: number) => (third * 60_000) / bpm / 3
  const events: DemoEvent[] = []
  tune.forEach((notes, bar) => {
    const at = bar * 12
    const last = bar === tune.length - 1
    for (const [start, length, note] of notes) {
      events.push({ at: ms(at + start), type: 'on', note, velocity: 0.52 * loud(bar, start) })
      events.push({ at: ms(at + start + length * 0.97), type: 'off', note })
    }
    for (let i = 0; i < (last ? 3 : 12); i++) {
      const note = left(bar, i)
      events.push({ at: ms(at + i) + 8, type: 'on', note, velocity: [0.34, 0.26, 0.29][i % 3] * loud(bar, i), bass: true })
      events.push({ at: ms(last ? at + 10 : at + i + 0.95), type: 'off', note, bass: true })
    }
    events.push({ at: ms(at + 0.4), type: 'pedal', down: true }, { at: ms(at + (last ? 11 : 12.1)), type: 'pedal', down: false })
  })
  return events.sort((a, b) => a.at - b.at)
}

export interface Part<S extends string> {
  instrument: string
  mix: Partial<Track>
  /** Instrument controls that differ from their usual setting, by slot. */
  settings?: Record<string, number>
  played: Partial<Record<S, Played[]>>
}

/** A song in 4/4 with one clip per section on each track. `unit` is the length of 1 in the parts, in beats. */
export function makeSong<S extends string>(name: string, bpm: number, unit: number, sections: Record<S, [bar: number, bars: number]>, parts: Part<S>[]): Project {
  const tracks: Track[] = []
  for (const { instrument, mix, settings, played } of parts) {
    const track: Track = { ...newTrack(tracks, instrument), ...mix, settings: settings ? { [instrument]: settings } : {} }
    track.clips = (Object.entries(played) as [S, Played[]][]).map(([section, notes]) => {
      const [bar, bars] = sections[section]
      // Picked notes ring on until their string is played again.
      const until = (start: number, end: number, pitch: number) =>
        Math.min(end, ...notes.filter((n) => n[2] === pitch && n[0] > start).map((n) => n[0]))
      return newClip(bar * 4, bars * 4, section, notes.map(([start, length, pitch, velocity]): Note => ({
        id: newId(), start: start * unit, length: (until(start, start + length, pitch) - start) * unit, pitch, velocity: Math.min(1, velocity),
      })))
    })
    tracks.push(track)
  }
  return { ...newProject(), name, bpm, beatsPerBar: 4, tracks }
}
