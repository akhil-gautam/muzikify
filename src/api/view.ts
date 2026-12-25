// What is selected and shown.
import { z } from 'zod'
import { PIECES } from '../demo/pieces.ts'
import type { Ui } from '../project/store.ts'
import { command, theClip, theClips, theNotes, theTrack } from './command.ts'

export const view = {
  select: command({
    description: 'Selects a track, clips or notes, or opens a clip in the piano roll. The selection is what other commands act on when they are not told otherwise.',
    input: z.strictObject({
      trackId: z.string().optional(),
      openClip: z.string().nullable().describe('The clip to show in the piano roll, or null for none').optional(),
      clipIds: z.array(z.string()).describe('An empty list selects none').optional(),
      noteIds: z.array(z.string()).describe('In the open clip. An empty list selects none').optional(),
    }),
    run(ctx, { trackId, openClip, clipIds, noteIds }) {
      const patch: Partial<Ui> = {}
      if (trackId !== undefined) patch.trackId = theTrack(ctx, trackId).id
      if (openClip !== undefined) patch.openClip = openClip && theClip(ctx, openClip).id
      if (clipIds) patch.clipIds = clipIds.length ? theClips(ctx, clipIds) : new Set()
      if (noteIds) patch.noteIds = noteIds.length ? theNotes(ctx, theClip(ctx, openClip ?? undefined), noteIds) : new Set()
      ctx.store.select(patch)
    },
  }),
  set_view: command({
    description: 'Changes what the window shows: the tab, the grids, the zoom, the drawing tool, and where the typing keys play.',
    input: z.strictObject({
      tab: z.enum(['instrument', 'roll', 'mixer']).optional(),
      focus: z.enum(['arrangement', 'roll']).describe('Which of the two Delete, Copy and the arrow keys act on').optional(),
      snap: z.number().min(0).max(16).describe("The arrangement's grid in beats, or 0 for whole bars").optional(),
      arrangeZoom: z.number().min(3).max(160).describe('Pixels per beat').optional(),
      tool: z.enum(['draw', 'select']).describe('For the piano roll').optional(),
      grid: z.number().min(0.01).max(4).describe("The piano roll's grid in beats").optional(),
      rollZoom: z.number().min(8).max(400).nullable().describe('Pixels per beat, or null to fit the clip').optional(),
      octave: z.number().int().min(1).max(6).describe('Where the typing keys play').optional(),
      editorHeight: z.number().min(160).max(4000).nullable().describe('In pixels, or null for the usual height').optional(),
      piece: z.enum(PIECES.map((p) => p.name)).describe('The demo piece chosen in the instrument tab').optional(),
    }),
    run: ({ store }, patch) => store.select(patch),
  }),
  dismiss_notice: command({
    description: 'Clears the message at the top of the window.',
    input: z.strictObject({}),
    run: ({ store }) => store.select({ notice: '' }),
  }),
}
