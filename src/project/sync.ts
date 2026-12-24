// Turns project changes into engine calls. The live engine, undo and the
// offline export all go through here, so they cannot sound different.
import { flatten, instrumentOf, settingOf, type Project, type Track } from './model.ts'

export interface EngineHost {
  setTrack(slot: number, instrument: number): void
  removeTrack(slot: number): void
  setSetting(slot: number, setting: number, value: number): void
  setStrip(slot: number, id: number, value: number): void
  setParam(id: number, value: number): void
  setSong(notes: Float32Array<ArrayBuffer>): void
}

/** Song-wide parameters, as in engine/src/lib.rs. */
export const Param = { Volume: 0, Tempo: 1, BeatsPerBar: 2, Metronome: 3, LoopOn: 4, LoopStart: 5, LoopEnd: 6 } as const

/** The channel's values in the order of engine/src/strip.rs. */
const strip = (t: Track) => [t.volume, t.pan, +t.mute, +t.solo, t.reverb, t.echo, ...t.eq, t.compressor]

const params = (p: Project): [number, number][] => [
  [Param.Volume, p.volume], [Param.Tempo, p.bpm], [Param.BeatsPerBar, p.beatsPerBar],
  [Param.LoopStart, p.loop.start], [Param.LoopEnd, p.loop.end], [Param.LoopOn, +p.loop.on],
]

export function syncProject(host: EngineHost, before: Project | null, now: Project) {
  if (before === now) return
  const old = before ? params(before) : []
  params(now).forEach(([id, value], i) => { if (old[i]?.[1] !== value) host.setParam(id, value) })

  const was = (t: Track) => before?.tracks.find((b) => b.id === t.id && b.slot === t.slot)
  for (const b of before?.tracks ?? []) {
    if (!now.tracks.some((t) => t.id === b.id && t.slot === b.slot)) host.removeTrack(b.slot)
  }
  for (const t of now.tracks) {
    const b = was(t)
    if (b === t) continue
    const fresh = b?.instrument !== t.instrument
    if (fresh) host.setTrack(t.slot, instrumentOf(t).id)
    if (fresh || b?.settings !== t.settings) {
      for (const { slot } of instrumentOf(t).controls) {
        const value = settingOf(t, slot)
        if (fresh || settingOf(b!, slot) !== value) host.setSetting(t.slot, slot, value)
      }
    }
    const values = b && strip(b)
    strip(t).forEach((value, id) => { if (values?.[id] !== value) host.setStrip(t.slot, id, value) })
  }

  const clips = (p: Project) => p.tracks.filter((t) => t.clips.length)
  const same = before && clips(before).length === clips(now).length
    && clips(now).every((t) => was(t)?.clips === t.clips)
  if (!same) host.setSong(flatten(now))
}
