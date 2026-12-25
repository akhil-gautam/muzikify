// Notes inside a clip.
import { z } from 'zod'
import { barCeil, newId, quantize, updateClips, type Clip, type Note } from '../project/model.ts'
import { command, CommandError, input, noteInput, theClip, theNotes, type Context } from './command.ts'

const { beat, clipId, noteIds } = input
const grid = z.number().min(0.01).max(16).describe('In beats: 0.25 is a sixteenth note')

/** Changes a clip's notes. Notes placed past its end make it longer. */
const change = (ctx: Context, { id }: Clip, edit: (notes: Note[]) => Note[]) =>
  ctx.edit((p) => updateClips(p, new Set([id]), (c) => {
    const notes = edit(c.notes)
    const before = new Set(c.notes)
    const end = Math.max(0, ...notes.filter((n) => !before.has(n)).map((n) => n.start - c.offset + 0.001))
    return { ...c, notes, length: end > c.length ? barCeil(c.start + end, p.beatsPerBar) - c.start : c.length }
  }))

function add(ctx: Context, clip: Clip, notes: Omit<Note, 'id'>[]) {
  const made = notes.map((n) => ({ ...n, id: newId() }))
  const noteIds = made.map((n) => n.id)
  change(ctx, clip, (all) => [...all, ...made])
  if (clip.id === ctx.store.ui.openClip) ctx.store.select({ noteIds: new Set(noteIds) })
  return { noteIds }
}
/** Puts notes in with the first of them at `at`, keeping their rhythm. */
function place(ctx: Context, clip: Clip, notes: Note[], at: number) {
  const first = Math.min(...notes.map((n) => n.start))
  return add(ctx, clip, notes.map((n) => ({ ...n, start: n.start - first + at })))
}
function copy(ctx: Context, clip: Clip, ids?: string[]) {
  const chosen = theNotes(ctx, clip, ids)
  ctx.store.clipboard.notes = clip.notes.filter((n) => chosen.has(n.id))
  return chosen
}

export const notes = {
  add_notes: command({
    description: 'Adds notes to a clip and selects them. The clip grows if they go past its end.',
    input: z.strictObject({ clipId, notes: z.array(noteInput).min(1) }),
    run: (ctx, { clipId, notes }) => add(ctx, theClip(ctx, clipId), notes),
  }),
  update_notes: command({
    description: 'Changes the start, length, pitch or velocity of notes, each to its own values.',
    input: z.strictObject({
      clipId,
      notes: z.array(z.strictObject({
        id: z.string(), start: noteInput.shape.start.optional(), length: noteInput.shape.length.optional(),
        pitch: input.pitch.optional(), velocity: input.velocity.optional(),
      })).min(1),
    }),
    run(ctx, { clipId, notes }) {
      const clip = theClip(ctx, clipId)
      theNotes(ctx, clip, notes.map((n) => n.id))
      const patches = new Map(notes.map((n) => [n.id, n]))
      change(ctx, clip, (all) => all.map((n) => (patches.has(n.id) ? { ...n, ...patches.get(n.id) } : n)))
    },
  }),
  move_notes: command({
    description: 'Moves notes together in time and pitch. They stop at the beginning of the clip.',
    input: z.strictObject({ clipId, noteIds, beats: z.number().default(0), semitones: z.number().int().default(0) }),
    run(ctx, { clipId, noteIds, beats, semitones }) {
      const clip = theClip(ctx, clipId)
      const ids = theNotes(ctx, clip, noteIds)
      const moved = clip.notes.filter((n) => ids.has(n.id))
      if (moved.some((n) => n.pitch + semitones < 0 || n.pitch + semitones > 127)) throw new CommandError('That would move notes beyond the lowest or highest pitch.')
      const by = Math.max(beats, Math.min(0, clip.offset - Math.min(...moved.map((n) => n.start))))
      change(ctx, clip, (all) => all.map((n) => (ids.has(n.id) ? { ...n, start: Math.max(0, n.start + by), pitch: n.pitch + semitones } : n)))
    },
  }),
  quantize_notes: command({
    description: 'Moves the beginnings of notes onto the grid: the given notes, or the selected ones, or else all in the clip.',
    input: z.strictObject({ clipId, noteIds: noteIds.describe('Note ids from get_clip'), grid: grid.default(0.25) }),
    run(ctx, { clipId, noteIds, grid }) {
      const clip = theClip(ctx, clipId)
      const some = noteIds || (clip.id === ctx.store.ui.openClip && ctx.store.ui.noteIds.size)
      const ids = some ? theNotes(ctx, clip, noteIds) : undefined
      change(ctx, clip, (all) => quantize(all, grid, ids))
    },
  }),
  duplicate_notes: command({
    description: 'Repeats notes straight after themselves, and selects the copies.',
    input: z.strictObject({ clipId, noteIds, grid: grid.default(0.25) }),
    run(ctx, { clipId, noteIds, grid }) {
      const clip = theClip(ctx, clipId)
      const ids = theNotes(ctx, clip, noteIds)
      const notes = clip.notes.filter((n) => ids.has(n.id))
      const from = Math.min(...notes.map((n) => n.start)), to = Math.max(...notes.map((n) => n.start + n.length))
      return place(ctx, clip, notes, from + Math.max(grid, Math.ceil((to - from) / grid - 1e-3) * grid))
    },
  }),
  copy_notes: command({
    description: 'Copies notes, for paste_notes.',
    input: z.strictObject({ clipId, noteIds }),
    run: (ctx, { clipId, noteIds }) => void copy(ctx, theClip(ctx, clipId), noteIds),
  }),
  cut_notes: command({
    description: 'Copies notes for paste_notes, and deletes them.',
    input: z.strictObject({ clipId, noteIds }),
    run(ctx, { clipId, noteIds }) {
      const clip = theClip(ctx, clipId)
      const ids = copy(ctx, clip, noteIds)
      change(ctx, clip, (all) => all.filter((n) => !ids.has(n.id)))
    },
  }),
  paste_notes: command({
    description: 'Puts the copied notes into a clip.',
    input: z.strictObject({ clipId, at: beat.describe('In song beats. Leave out for the playhead.').optional() }),
    run(ctx, { clipId, at = ctx.transport.position }) {
      const { notes } = ctx.store.clipboard
      if (!notes.length) throw new CommandError('No notes have been copied yet.')
      const clip = theClip(ctx, clipId)
      return place(ctx, clip, notes, clip.offset + Math.max(0, at - clip.start))
    },
  }),
  delete_notes: command({
    description: 'Deletes notes from a clip.',
    input: z.strictObject({ clipId, noteIds }),
    run(ctx, { clipId, noteIds }) {
      const clip = theClip(ctx, clipId)
      const ids = theNotes(ctx, clip, noteIds)
      change(ctx, clip, (all) => all.filter((n) => !ids.has(n.id)))
    },
  }),
}
