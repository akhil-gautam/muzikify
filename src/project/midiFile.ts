// Reading and writing Standard MIDI Files.
import { INSTRUMENTS } from '../audio/instruments.ts'
import { GM, programOf } from './gm.ts'
import { barCeil, clipEnd, newClip, newId, newProject, newTrack, MAX_TRACKS, type Note, type Pedal, type Project, type Track } from './model.ts'

const PPQ = 480

const vlq = (n: number): number[] => {
  const out = [n & 127]
  while ((n >>= 7)) out.unshift((n & 127) | 128)
  return out
}
const text = (type: number, value: string) => {
  const bytes = new TextEncoder().encode(value)
  return [255, type, ...vlq(bytes.length), ...bytes]
}
const chunk = (id: string, body: number[]) => [
  ...new TextEncoder().encode(id), ...[24, 16, 8, 0].map((s) => (body.length >>> s) & 255), ...body,
]

export function writeMidi(p: Project): Uint8Array<ArrayBuffer> {
  /** Later events of the same moment come after, by `order`. */
  const track = (events: { at: number; order: number; bytes: number[] }[]) => {
    let last = 0
    const body: number[] = []
    for (const e of events.sort((a, b) => a.at - b.at || a.order - b.order)) {
      body.push(...vlq(e.at - last))
      for (const b of e.bytes) body.push(b)
      last = e.at
    }
    return chunk('MTrk', [...body, 0, 255, 47, 0])
  }
  const tempo = Math.round(60e6 / p.bpm)
  const chunks = [track([
    { at: 0, order: 0, bytes: text(3, p.name) },
    { at: 0, order: 0, bytes: [255, 81, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255] },
    { at: 0, order: 0, bytes: [255, 88, 4, p.beatsPerBar, 2, 24, 8] },
  ])]
  let melodic = 0
  for (const t of p.tracks) {
    const channel = t.instrument === 'Drum kit' ? 9 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15][melodic++ % 15]
    const events = [
      { at: 0, order: 0, bytes: text(3, t.name) },
      { at: 0, order: 0, bytes: [0xc0 | channel, channel === 9 ? 0 : programOf(t.instrument)] },
    ]
    for (const c of t.clips) {
      const tick = (beat: number) => Math.round((c.start - c.offset + beat) * PPQ)
      const [from, to] = [Math.round(c.start * PPQ), Math.round(clipEnd(c) * PPQ)]
      for (const n of c.notes) {
        const on = tick(n.start)
        if (on < from || on >= to) continue
        events.push({ at: on, order: 3, bytes: [0x90 | channel, n.pitch, Math.max(1, Math.round(n.velocity * 127))] })
        events.push({ at: Math.max(on + 1, Math.min(to, tick(n.start + n.length))), order: 1, bytes: [0x80 | channel, n.pitch, 64] })
      }
      for (const d of c.pedals) {
        const [down, up] = [Math.max(from, tick(d.start)), Math.min(to, tick(d.end))]
        if (up <= down) continue
        events.push({ at: down, order: 2, bytes: [0xb0 | channel, 64, 127] }, { at: up, order: 1, bytes: [0xb0 | channel, 64, 0] })
      }
    }
    chunks.push(track(events))
  }
  return new Uint8Array([
    ...chunk('MThd', [0, 1, chunks.length >> 8, chunks.length & 255, PPQ >> 8, PPQ & 255]), ...chunks.flat(),
  ])
}

interface Part { name: string; program: number; drums: boolean; notes: Note[]; pedals: Pedal[] }

/** Reads a MIDI file into a new project. `warnings` says what could not be kept. */
export function readMidi(data: ArrayBuffer, name: string): { project: Project; warnings: string[] } {
  const view = new DataView(data)
  const bad = () => new Error('This is not a valid MIDI file.')
  const id = (at: number) => (at + 4 <= view.byteLength ? String.fromCharCode(...new Uint8Array(data, at, 4)) : '')
  if (id(0) !== 'MThd' || view.byteLength < 14) throw bad()
  const division = view.getUint16(12)
  if (division & 0x8000) throw new Error('This MIDI file uses film timecode instead of beats, which is not supported.')
  if (!division) throw bad()

  const tempos: [number, number][] = []
  const parts = new Map<string, Part>()
  let beatsPerBar = 4
  let at = 8 + view.getUint32(4)
  for (let index = 0; at + 8 <= view.byteLength; index++) {
    const end = Math.min(view.byteLength, at + 8 + view.getUint32(at + 4))
    const isTrack = id(at) === 'MTrk'
    let i = at + 8
    at = end
    if (!isTrack) continue
    const byte = () => { if (i >= end) throw bad(); return view.getUint8(i++) }
    const number = () => { let n = 0, b; do { b = byte(); n = (n << 7) | (b & 127) } while (b & 128); return n }
    let tick = 0, status = 0, title = ''
    const programs = new Array<number>(16).fill(0)
    const open = new Map<string, Note>()
    const down = new Map<number, Pedal>()
    const mine: Part[] = []
    while (i < end) {
      tick += number()
      const beat = tick / division
      const first = byte()
      if (first === 255) {
        const type = byte(), length = number()
        if (i + length > end) throw bad()
        if (type === 3 && !title) title = new TextDecoder().decode(new Uint8Array(data, i, length)).trim()
        if (type === 81 && length === 3) tempos.push([tick, 60e6 / ((view.getUint8(i) << 16) | view.getUint16(i + 1))])
        if (type === 88 && length >= 2 && !tick) beatsPerBar = Math.round((view.getUint8(i) * 4) / 2 ** view.getUint8(i + 1)) || 4
        i += length
        continue
      }
      if (first === 240 || first === 247) { const length = number(); i += length; continue }
      if (first & 128) status = first
      else i-- // running status: the previous kind of event again
      if (!status) throw bad()
      const kind = status >> 4, channel = status & 15
      const a = byte(), b = kind === 12 || kind === 13 ? 0 : byte()
      if (kind === 12) { programs[channel] = a; continue }
      const part = () => {
        const key = `${index} ${channel}`
        let p = parts.get(key)
        if (!p) parts.set(key, p = { name: '', program: programs[channel], drums: channel === 9, notes: [], pedals: [] }), mine.push(p)
        return p
      }
      const key = `${channel} ${a}`
      const close = () => {
        const n = open.get(key)
        if (n) n.length = Math.max(0.01, beat - n.start)
        open.delete(key)
      }
      if (kind === 9 && b) {
        close()
        const note = { id: newId(), start: beat, length: 0.25, pitch: a, velocity: b / 127 }
        open.set(key, note)
        part().notes.push(note)
      } else if (kind === 8 || kind === 9) close()
      else if (kind === 11 && a === 64) {
        const held = down.get(channel)
        if (b >= 64 && !held) {
          const pedal = { start: beat, end: beat }
          down.set(channel, pedal)
          part().pedals.push(pedal)
        } else if (b < 64 && held) { held.end = beat; down.delete(channel) }
      }
    }
    down.forEach((p) => { p.end = tick / division })
    mine.forEach((p) => { p.name = title })
  }

  const warnings: string[] = []
  const used = [...parts.values()].filter((p) => p.notes.length)
  if (!used.length) throw new Error('This MIDI file has no notes in it.')
  if (used.length > MAX_TRACKS) warnings.push(`Only the first ${MAX_TRACKS} of ${used.length} parts were imported.`)
  tempos.sort((a, b) => a[0] - b[0])
  if (new Set(tempos.map((t) => Math.round(t[1]))).size > 1) warnings.push('Tempo changes are not supported yet, so the song uses its first tempo.')

  const tracks: Track[] = []
  for (const part of used.slice(0, MAX_TRACKS)) {
    const instrument = part.drums ? 'Drum kit' : GM[part.program]
    const track = newTrack(tracks, INSTRUMENTS.some((i) => i.name === instrument) ? instrument : 'Grand piano')
    if (part.name) track.name = part.name
    const ends = Math.max(...part.notes.map((n) => n.start + n.length))
    const from = Math.floor(Math.min(...part.notes.map((n) => n.start)) / beatsPerBar) * beatsPerBar
    const shift = <T extends { start: number }>(list: T[]) => list.map((n) => ({ ...n, start: n.start - from }))
    track.clips = [newClip(from, barCeil(ends, beatsPerBar) - from, track.name, shift(part.notes),
      part.pedals.filter((d) => d.end > from).map((d) => ({ start: Math.max(0, d.start - from), end: d.end - from })))]
    tracks.push(track)
  }
  const bpm = Math.round((tempos[0]?.[1] ?? 120) * 100) / 100
  return { project: { ...newProject(), name, bpm: Math.min(400, Math.max(20, bpm)), beatsPerBar, tracks }, warnings }
}
