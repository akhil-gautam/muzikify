// Clips on the timeline.
import { z } from 'zod'
import {
  addClip, clipEnd, copyClip, duplicateClips, MIN_CLIP, moveClips, newClip, newId, removeClips, splitClips, trackOfClip, trimEnd, trimStart, updateClips,
} from '../project/model.ts'
import { command, CommandError, input, lastEnd, noteInput, theClip, theClips, theTrack, type Context } from './command.ts'

const { beat, trackId, clipId, clipIds } = input

function copy(ctx: Context, ids?: string[]) {
  const chosen = theClips(ctx, ids)
  const found = ctx.store.project.tracks.flatMap((t, row) => t.clips.filter((c) => chosen.has(c.id)).map((clip) => ({ clip, row })))
  const first = Math.min(...found.map((f) => f.row)), start = Math.min(...found.map((f) => f.clip.start))
  ctx.store.clipboard.clips = found.map((f) => ({ clip: { ...f.clip, start: f.clip.start - start }, row: f.row - first }))
  return chosen
}

export const clips = {
  get_clip: command({
    description: "A clip with all its notes and sustain-pedal presses. Note times count from the clip's own beginning, before trimming: a note sounds at clip.start - clip.offset + note.start.",
    input: z.strictObject({ clipId }), reads: true,
    run(ctx, { clipId }) {
      const clip = theClip(ctx, clipId)
      return { trackId: trackOfClip(ctx.store.project, clip.id)!.id, ...clip }
    },
  }),
  add_clip: command({
    description: 'Adds a clip to a track, with notes if given, and opens it. This is the quickest way to write music: one call can hold a whole part.',
    input: z.strictObject({
      trackId,
      start: beat.describe('Where it begins in the song, in beats. Leave out for the next bar after the last clip on the track.').optional(),
      length: z.number().min(MIN_CLIP).max(1e6).describe('In beats. Leave out to fit the notes, in whole bars.').optional(),
      name: z.string().min(1).max(200).optional(),
      notes: z.array(noteInput).default([]),
      pedals: z.array(z.strictObject({ start: beat, end: beat })).describe('When the sustain pedal is down').default([]),
    }),
    run(ctx, { trackId, notes, pedals, ...given }) {
      const track = theTrack(ctx, trackId)
      const bar = ctx.store.project.beatsPerBar
      const bars = (beats: number) => Math.ceil(beats / bar - 1e-6) * bar
      const start = given.start ?? bars(lastEnd(track))
      const length = given.length ?? Math.max(bar, bars(Math.max(0, ...notes.map((n) => n.start + n.length))))
      const clip = newClip(start, length, given.name ?? track.name, notes.map((n) => ({ ...n, id: newId() })), pedals)
      ctx.edit((p) => addClip(p, track.id, clip))
      ctx.store.select({ trackId: track.id, clipIds: new Set([clip.id]), openClip: clip.id })
      return { clipId: clip.id, start, length, notes: notes.length }
    },
  }),
  move_clips: command({
    description: 'Moves clips in time and between tracks. They stay together and stop at the edges of the song.',
    input: z.strictObject({
      clipIds, beats: z.number().default(0).describe('Negative is earlier'), tracks: z.number().int().default(0).describe('Tracks to move down. Negative is up'),
    }),
    run(ctx, { clipIds, beats, tracks }) {
      const ids = theClips(ctx, clipIds)
      ctx.edit((p) => moveClips(p, ids, beats, tracks))
    },
  }),
  trim_clip: command({
    description: 'Moves the beginning or end of a clip. Notes that are trimmed away are hidden, not lost.',
    input: z.strictObject({ clipId, start: beat.describe('New beginning, in song beats').optional(), end: beat.describe('New end, in song beats').optional() }),
    run(ctx, { clipId, start, end }) {
      const { id } = theClip(ctx, clipId)
      ctx.edit((p) => updateClips(p, new Set([id]), (c) => {
        if (start !== undefined) c = trimStart(c, start)
        return end === undefined ? c : trimEnd(c, end)
      }))
      const clip = theClip(ctx, id)
      return { start: clip.start, length: clip.length, offset: clip.offset }
    },
  }),
  split_clips: command({
    description: 'Cuts clips in two.',
    input: z.strictObject({ clipIds, at: beat.describe('In song beats. Leave out for the playhead.').optional() }),
    run(ctx, { clipIds, at = Math.max(0, ctx.transport.position) }) {
      const ids = theClips(ctx, clipIds)
      ctx.edit((p) => splitClips(p, ids, at))
    },
  }),
  duplicate_clips: command({
    description: 'Repeats clips straight after themselves, and selects the copies.',
    input: z.strictObject({ clipIds }),
    run(ctx, { clipIds }) {
      const [next, made] = duplicateClips(ctx.store.project, theClips(ctx, clipIds))
      ctx.edit(() => next)
      ctx.store.select({ clipIds: made })
      return { clipIds: [...made] }
    },
  }),
  copy_clips: command({
    description: 'Copies clips, for paste_clips.',
    input: z.strictObject({ clipIds }),
    run: (ctx, { clipIds }) => void copy(ctx, clipIds),
  }),
  cut_clips: command({
    description: 'Copies clips for paste_clips, and deletes them.',
    input: z.strictObject({ clipIds }),
    run(ctx, { clipIds }) {
      const ids = copy(ctx, clipIds)
      ctx.edit((p) => removeClips(p, ids))
    },
  }),
  paste_clips: command({
    description: 'Puts the copied clips into the song and moves the playhead to their end.',
    input: z.strictObject({ trackId, at: beat.describe('In song beats. Leave out for the playhead.').optional() }),
    run(ctx, { trackId, at = Math.max(0, ctx.transport.position) }) {
      const { store: { project, clipboard } } = ctx
      if (!clipboard.clips.length) throw new CommandError('No clips have been copied yet.')
      const row = project.tracks.indexOf(theTrack(ctx, trackId))
      const made = clipboard.clips.map((c) => ({ row: Math.min(project.tracks.length - 1, row + c.row), clip: copyClip(c.clip, at) }))
      ctx.edit((p) => made.reduce((p, m) => addClip(p, p.tracks[m.row].id, m.clip), p))
      const clipIds = made.map((m) => m.clip.id)
      ctx.store.select({ clipIds: new Set(clipIds) })
      ctx.transport.seek(Math.max(...made.map((m) => clipEnd(m.clip))))
      return { clipIds }
    },
  }),
  delete_clips: command({
    description: 'Deletes clips.',
    input: z.strictObject({ clipIds }),
    run(ctx, { clipIds }) {
      const ids = theClips(ctx, clipIds)
      ctx.edit((p) => removeClips(p, ids))
    },
  }),
}
