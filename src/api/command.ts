// What a command is. Everything Muzikify can do is a command, and the
// interface, the HTTP API and MCP all run the same ones.
import { z } from 'zod'
import { clipEnd, findClip, type Clip, type Project, type Track } from '../project/model.ts'
import type { Store } from '../project/store.ts'
import type { TransportState } from '../project/transport.ts'

export interface OutFile { name: string; type: string; bytes: Uint8Array<ArrayBuffer> }
export interface SongInfo { id: string; name: string; savedAt: number }

/** Playing and recording. */
export interface Player {
  readonly state: TransportState
  readonly position: number
  play(): Promise<void>
  record(): Promise<void>
  stop(): void
  seek(beat: number): void
  noteOn(note: number, velocity: number): void
  noteOff(note: number): void
  sustain(down: boolean): void
}

/** Where commands run: a browser tab, or the server when no tab is open. */
export interface Host {
  store: Store
  transport: Player
  piece: { play(name: string): Promise<void>; stop(): void }
  songs: { list(): Promise<SongInfo[]>; load(id: string): Promise<Project>; save(p: Project): Promise<unknown> }
  /** Makes sure sound can come out. Fails if the browser or the lack of one prevents it. */
  wake(): Promise<void>
  renderWav(p: Project, sampleRate: number, progress: (done: number) => void): Promise<Uint8Array<ArrayBuffer>>
  connectMidi(): Promise<string[]>
  /** What the sound engine reports, or null without one. */
  meters(): { audio: string; voices: number; latencyMs: number; left: number; right: number; track(slot: number): number } | null
}

export interface Context extends Host {
  /** Changes the song, as one undo step. */
  edit(change: (p: Project) => Project): void
}

/** Something that cannot be done as asked, in words for whoever asked. */
export class CommandError extends Error {}

export interface Command<I extends z.ZodObject = z.ZodObject, R = unknown> {
  /** Written for API and MCP users: this is all the documentation they see. */
  description: string
  input: I
  /** Takes `name` and `data` of a file, or gives back an OutFile. */
  file?: 'in' | 'out'
  /** Changes nothing. */
  reads?: boolean
  run(ctx: Context, input: z.output<I>): R
}
export const command = <I extends z.ZodObject, R>(c: Command<I, R>) => c

// Inputs that many commands share.
const id = (what: string) => z.string().describe(what)
export const input = {
  beat: z.number().min(0).max(1e6),
  trackId: id('A track id from get_song. Leave out for the selected track.').optional(),
  clipId: id('A clip id from get_song. Leave out for the clip open in the piano roll.').optional(),
  clipIds: z.array(z.string()).min(1).describe('Clip ids from get_song. Leave out for the selected clips.').optional(),
  noteIds: z.array(z.string()).min(1).describe('Note ids from get_clip. Leave out for the selected notes.').optional(),
  pitch: z.number().int().min(0).max(127).describe('MIDI note number. 60 is middle C'),
  velocity: z.number().min(0.01).max(1).describe('Loudness, 0.01 to 1'),
}
export const noteInput = z.strictObject({
  start: input.beat.describe("Beats from the clip's own beginning"),
  length: z.number().min(0.001).max(1e6).describe('Beats'),
  pitch: input.pitch,
  velocity: input.velocity.default(0.7),
})

// Finding what an input points at.
export function theTrack({ store }: Context, id = store.ui.trackId): Track {
  const track = store.project.tracks.find((t) => t.id === id)
  if (!track) throw new CommandError(id ? `There is no track "${id}". get_song lists them.` : 'The song has no tracks yet. Add one first.')
  return track
}
export function theClip({ store }: Context, id = store.ui.openClip): Clip {
  const clip = findClip(store.project, id)
  if (!clip) throw new CommandError(id ? `There is no clip "${id}". get_song lists them.` : 'No clip is open. Say which one with clipId.')
  return clip
}
export function theClips(ctx: Context, ids: Iterable<string> = ctx.store.ui.clipIds): Set<string> {
  const chosen = new Set(ids)
  if (!chosen.size) throw new CommandError('No clips are selected. Say which ones with clipIds.')
  const known = new Set(ctx.store.project.tracks.flatMap((t) => t.clips.map((c) => c.id)))
  for (const id of chosen) if (!known.has(id)) throw new CommandError(`There is no clip "${id}". get_song lists them.`)
  return chosen
}
/** The chosen notes' ids. Selected notes only count for the clip they are in. */
export function theNotes({ store }: Context, clip: Clip, ids?: Iterable<string>): Set<string> {
  const chosen = new Set(ids ?? (clip.id === store.ui.openClip ? store.ui.noteIds : []))
  if (!chosen.size) throw new CommandError('No notes are selected. Say which ones with noteIds.')
  const known = new Set(clip.notes.map((n) => n.id))
  for (const id of chosen) if (!known.has(id)) throw new CommandError(`There is no note "${id}" in the clip "${clip.name}". get_clip lists them.`)
  return chosen
}

export const lastEnd = (t: Track) => Math.max(0, ...t.clips.map(clipEnd))
