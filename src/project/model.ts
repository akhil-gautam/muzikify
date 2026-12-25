// The song as data. Everything here is immutable: edits return a new project
// that shares what did not change, which makes undo and change detection cheap.
import { INSTRUMENTS, type Instrument } from '../audio/instruments.ts'

export const MAX_TRACKS = 64
/** A fader at 0 dB. */
export const UNITY = 1

/** Times are in beats. Within a clip they count from the clip's own beginning, before any trimming. */
export interface Note { id: string; start: number; length: number; pitch: number; velocity: number }
export interface Pedal { start: number; end: number }

export interface Clip {
  id: string
  name: string
  /** Where the clip begins in the song. */
  start: number
  /** How much is trimmed from its beginning. */
  offset: number
  length: number
  notes: Note[]
  pedals: Pedal[]
}

export interface Track {
  id: string
  /** The track's place in the engine. */
  slot: number
  name: string
  color: string
  instrument: string
  /** Changed controls, by instrument and then by setting, so each instrument keeps its setup. */
  settings: Record<string, Record<string, number>>
  volume: number
  pan: number
  mute: boolean
  solo: boolean
  /** Low, middle and high, in dB. */
  eq: [number, number, number]
  compressor: number
  reverb: number
  echo: number
  clips: Clip[]
}

export interface Project {
  format: 'muzikify'
  version: 1
  id: string
  name: string
  bpm: number
  beatsPerBar: number
  loop: { on: boolean; start: number; end: number }
  volume: number
  tracks: Track[]
}

export const COLORS = ['#e8a33d', '#5fb1a2', '#d9735e', '#7f9fe0', '#b98bd6', '#9dbb58', '#d983a6', '#5aaed0']

export const newId = () => Math.random().toString(36).slice(2, 11)
/** Ids are also file names on the server, so only safe ones are kept. */
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)

export const instrumentOf = (track: Track): Instrument =>
  INSTRUMENTS.find((i) => i.name === track.instrument) ?? INSTRUMENTS[0]

export const settingOf = (track: Track, slot: number): number =>
  track.settings[track.instrument]?.[slot] ?? instrumentOf(track).controls.find((c) => c.slot === slot)?.initial ?? 0

export function newTrack(tracks: Track[], instrument: string): Track {
  const slot = Array.from({ length: MAX_TRACKS }, (_, i) => i).find((i) => tracks.every((t) => t.slot !== i))
  if (slot === undefined) throw new Error(`A song can have up to ${MAX_TRACKS} tracks.`)
  const color = COLORS.reduce((best, c) => {
    const uses = (color: string) => tracks.filter((t) => t.color === color).length
    return uses(c) < uses(best) ? c : best
  })
  return {
    id: newId(), slot, name: instrument, color, instrument, settings: {}, volume: UNITY, pan: 0, mute: false, solo: false,
    eq: [0, 0, 0], compressor: 0, reverb: 0.3, echo: 0, clips: [],
  }
}

export function newProject(): Project {
  return {
    format: 'muzikify', version: 1, id: newId(), name: 'Untitled song', bpm: 120, beatsPerBar: 4,
    loop: { on: false, start: 0, end: 16 }, volume: 0.8, tracks: [newTrack([], 'Grand piano')],
  }
}

export const clipEnd = (c: Clip) => c.start + c.length
export const songEnd = (p: Project) => Math.max(0, ...p.tracks.flatMap((t) => t.clips.map(clipEnd)))
export const trackOfClip = (p: Project, clipId: string) => p.tracks.find((t) => t.clips.some((c) => c.id === clipId))
export const findClip = (p: Project, clipId: string | null) =>
  p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)

export const newClip = (start: number, length: number, name: string, notes: Note[] = [], pedals: Pedal[] = []): Clip =>
  ({ id: newId(), name, start, offset: 0, length, notes, pedals })

const mapTracks = (p: Project, change: (t: Track) => Track): Project => {
  const tracks = p.tracks.map(change)
  return tracks.every((t, i) => t === p.tracks[i]) ? p : { ...p, tracks }
}

export const updateTrack = (p: Project, id: string, patch: Partial<Track>): Project =>
  mapTracks(p, (t) => (t.id === id ? { ...t, ...patch } : t))

export const updateClips = (p: Project, ids: ReadonlySet<string>, change: (c: Clip) => Clip): Project =>
  mapTracks(p, (t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.map((c) => (ids.has(c.id) ? change(c) : c)) } : t))

export const addTrack = (p: Project, track: Track): Project => ({ ...p, tracks: [...p.tracks, track] })
export const addClip = (p: Project, trackId: string, clip: Clip): Project =>
  mapTracks(p, (t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t))

export const removeClips = (p: Project, ids: ReadonlySet<string>): Project =>
  mapTracks(p, (t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) } : t))

/** Moves clips in time and up or down the tracks, stopping at the edges together. */
export function moveClips(p: Project, ids: ReadonlySet<string>, beats: number, rows: number): Project {
  const moved = p.tracks.flatMap((t, row) => t.clips.filter((c) => ids.has(c.id)).map((clip) => ({ clip, row })))
  if (!moved.length) return p
  beats = Math.max(beats, -Math.min(...moved.map((m) => m.clip.start)))
  rows = Math.max(rows, -Math.min(...moved.map((m) => m.row)))
  rows = Math.min(rows, p.tracks.length - 1 - Math.max(...moved.map((m) => m.row)))
  if (!beats && !rows) return p
  return mapTracks(p, (t) => {
    const row = p.tracks.indexOf(t)
    const stays = t.clips.filter((c) => !ids.has(c.id))
    const comes = moved.filter((m) => m.row + rows === row).map(({ clip }) => ({ ...clip, start: clip.start + beats }))
    return comes.length || stays.length < t.clips.length ? { ...t, clips: [...stays, ...comes] } : t
  })
}

export const MIN_CLIP = 0.25

/** Hides part of the beginning (or reveals it again). Nothing is lost. */
export function trimStart(c: Clip, to: number): Clip {
  const start = Math.min(Math.max(to, 0, c.start - c.offset), clipEnd(c) - MIN_CLIP)
  const by = start - c.start
  return { ...c, start, offset: c.offset + by, length: c.length - by }
}
export const trimEnd = (c: Clip, to: number): Clip => ({ ...c, length: Math.max(MIN_CLIP, to - c.start) })

export function splitClips(p: Project, ids: ReadonlySet<string>, at: number): Project {
  return mapTracks(p, (t) => {
    const cut = (c: Clip) => ids.has(c.id) && at > c.start + 1e-6 && at < clipEnd(c) - 1e-6
    if (!t.clips.some(cut)) return t
    return {
      ...t,
      clips: t.clips.flatMap((c) => {
        if (!cut(c)) return [c]
        const inside = c.offset + at - c.start
        // A note across the cut is divided too, as if the tape were cut.
        const held = c.notes.filter((n) => n.start >= c.offset && n.start < inside - 1e-6 && n.start + n.length > inside + 1e-6)
        const right: Clip = {
          ...c, id: newId(), start: at, offset: inside, length: clipEnd(c) - at,
          notes: [...c.notes.filter((n) => !held.includes(n)),
            ...held.map((n) => ({ ...n, id: newId(), start: inside, length: n.start + n.length - inside }))],
        }
        return [{ ...c, length: at - c.start }, right]
      }),
    }
  })
}

export const copyClip = (c: Clip, by = 0): Clip => ({ ...c, id: newId(), start: c.start + by })

/** Repeats the clips straight after themselves. Returns the copies' ids. */
export function duplicateClips(p: Project, ids: ReadonlySet<string>): [Project, Set<string>] {
  const chosen = p.tracks.flatMap((t) => t.clips.filter((c) => ids.has(c.id)))
  if (!chosen.length) return [p, new Set()]
  const from = Math.min(...chosen.map((c) => c.start))
  const by = Math.max(...chosen.map(clipEnd)) - from
  const made = new Set<string>()
  const next = mapTracks(p, (t) => {
    const copies = t.clips.filter((c) => ids.has(c.id)).map((c) => copyClip(c, by))
    copies.forEach((c) => made.add(c.id))
    return copies.length ? { ...t, clips: [...t.clips, ...copies] } : t
  })
  return [next, made]
}

export const barCeil = (beat: number, bar: number) => Math.max(bar, Math.ceil(beat / bar - 1e-6) * bar)

/** Adds something just played, in song time. Goes into the clip being recorded or one already there, or a new one. */
export function recordInto(
  p: Project, trackId: string, recording: string | null, played: { note?: Omit<Note, 'id'>; pedal?: Pedal },
): [Project, string] {
  const track = p.tracks.find((t) => t.id === trackId)
  const from = played.note?.start ?? played.pedal!.start
  const until = played.note ? played.note.start + played.note.length : played.pedal!.end
  if (!track) return [p, recording ?? '']
  const bar = p.beatsPerBar
  let clip = track.clips.find((c) => c.id === recording && c.start <= from)
    ?? track.clips.find((c) => c.start <= from && from < clipEnd(c))
  const fresh = !clip
  clip ??= newClip(Math.floor(from / bar + 1e-6) * bar, bar, track.name)
  const inside = clip.offset - clip.start
  const next: Clip = {
    ...clip,
    length: Math.max(clip.length, barCeil(until, bar) - clip.start),
    notes: played.note ? [...clip.notes, { ...played.note, id: newId(), start: from + inside }] : clip.notes,
    pedals: played.pedal ? [...clip.pedals, { start: from + inside, end: until + inside }] : clip.pedals,
  }
  return [fresh ? addClip(p, trackId, next) : updateClips(p, new Set([next.id]), () => next), next.id]
}

/** Moves note starts onto the grid. */
export const quantize = (notes: Note[], grid: number, only?: ReadonlySet<string>): Note[] =>
  notes.map((n) => (only?.size && !only.has(n.id) ? n : { ...n, start: Math.round(n.start / grid) * grid }))

/** What sounds, in the engine's format: start, end, track, pitch (255 for the pedal), velocity. */
export function flatten(p: Project): Float32Array<ArrayBuffer> {
  const rows: number[][] = []
  for (const t of p.tracks) {
    for (const c of t.clips) {
      const shift = c.start - c.offset
      const end = clipEnd(c)
      for (const n of c.notes) {
        const at = shift + n.start
        if (at >= c.start - 1e-6 && at < end - 1e-6) rows.push([at, Math.min(at + n.length, end), t.slot, n.pitch, n.velocity])
      }
      for (const pedal of c.pedals) {
        const at = Math.max(shift + pedal.start, c.start)
        const until = Math.min(shift + pedal.end, end)
        if (until > at) rows.push([at, until, t.slot, 255, 1])
      }
    }
  }
  rows.sort((a, b) => a[0] - b[0])
  // A key struck again ends its earlier note, whose own ending would otherwise
  // cut the new one short.
  const sounding = new Map<number, number[]>()
  for (const row of rows) {
    const key = row[2] * 256 + row[3]
    const before = sounding.get(key)
    if (before && before[1] > row[0]) {
      if (row[3] === 255) row[1] = Math.max(row[1], before[1])
      before[1] = row[0]
    }
    sounding.set(key, row)
  }
  return new Float32Array(rows.flat())
}

export const fileName = (p: Project, extension: string) =>
  `${p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled song'}.${extension}`

/** Checks a project read from a file. Throws if it is not one; repairs odd values. */
export function readProject(data: unknown): Project {
  const fail = () => { throw new Error('This is not a Muzikify project.') }
  const p = data as Project
  if (!p || p.format !== 'muzikify' || !Array.isArray(p.tracks)) fail()
  if (p.version !== 1) throw new Error('This project was made with a newer version of Muzikify.')
  const num = (v: unknown, low: number, high: number, otherwise: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : otherwise
  const text = (v: unknown, otherwise: string) => (typeof v === 'string' && v ? v.slice(0, 200) : otherwise)
  const FOREVER = 1e6
  /** Keeps ids, so that what API clients know a clip by still works after a reload. */
  const keepIds = () => {
    const seen = new Set<string>()
    return (v: unknown) => {
      const id = isId(v) && !seen.has(v) ? v : newId()
      seen.add(id)
      return id
    }
  }
  const [trackId, clipId] = [keepIds(), keepIds()]
  const tracks: Track[] = []
  for (const t of p.tracks.slice(0, MAX_TRACKS)) {
    const known = INSTRUMENTS.some((i) => i.name === t.instrument)
    const base = newTrack(tracks, known ? t.instrument : INSTRUMENTS[0].name)
    tracks.push({
      ...base,
      id: trackId(t.id),
      name: text(t.name, base.name),
      color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : base.color,
      settings: Object.fromEntries(Object.entries(t.settings ?? {}).map(([name, values]) =>
        [name, Object.fromEntries(Object.entries(values ?? {}).map(([slot, v]) => [slot, num(v, 0, 9, 0)]))])),
      volume: num(t.volume, 0, 4, base.volume), pan: num(t.pan, -1, 1, 0), mute: !!t.mute, solo: !!t.solo,
      eq: [0, 1, 2].map((i) => num(t.eq?.[i], -24, 24, 0)) as Track['eq'],
      compressor: num(t.compressor, 0, 1, 0), reverb: num(t.reverb, 0, 1, 0.3), echo: num(t.echo, 0, 1, 0),
      clips: (Array.isArray(t.clips) ? t.clips : []).map((c, _, __, noteId = keepIds()) => ({
        id: clipId(c.id), name: text(c.name, base.name), start: num(c.start, 0, FOREVER, 0), offset: num(c.offset, 0, FOREVER, 0),
        length: num(c.length, MIN_CLIP, FOREVER, 4),
        notes: (Array.isArray(c.notes) ? c.notes : []).map((n) => ({
          id: noteId(n.id), start: num(n.start, 0, FOREVER, 0), length: num(n.length, 0.001, FOREVER, 1),
          pitch: Math.round(num(n.pitch, 0, 127, 60)), velocity: num(n.velocity, 0.01, 1, 0.7),
        })),
        pedals: (Array.isArray(c.pedals) ? c.pedals : []).map((d) => ({ start: num(d.start, 0, FOREVER, 0), end: num(d.end, 0, FOREVER, 0) })),
      })),
    })
  }
  return {
    format: 'muzikify', version: 1, id: isId(p.id) ? p.id : newId(), name: text(p.name, 'Untitled song'), bpm: num(p.bpm, 20, 400, 120),
    beatsPerBar: Math.round(num(p.beatsPerBar, 1, 16, 4)),
    loop: { on: !!p.loop?.on, start: num(p.loop?.start, 0, FOREVER, 0), end: num(p.loop?.end, 0, FOREVER, 16) },
    volume: num(p.volume, 0, 4, 0.8), tracks,
  }
}
