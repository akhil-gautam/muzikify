// The song as a whole: opening, saving, exporting, and its tempo and loop.
import { z } from 'zod'
import { PIECES } from '../demo/pieces.ts'
import { fileName, newProject, readProject, settingOf, instrumentOf, songEnd, type Project, type Track } from '../project/model.ts'
import { readMidi, writeMidi } from '../project/midiFile.ts'
import { command, CommandError, input, type Context, type OutFile } from './command.ts'

const nothing = z.strictObject({})
const { beat } = input

/** An instrument's controls by name, as set_instrument_controls takes them. */
export const controlsOf = (t: Track) => Object.fromEntries(instrumentOf(t).controls.map((c) => {
  const value = settingOf(t, c.slot)
  return [c.label, c.kind === 'choice' ? c.options.find((o) => o.value === value)?.label ?? value : value]
}))

export const describeTrack = (t: Track) => ({
  id: t.id, name: t.name, color: t.color, instrument: t.instrument, controls: controlsOf(t),
  volume: t.volume, pan: t.pan, mute: t.mute, solo: t.solo, eq: { low: t.eq[0], mid: t.eq[1], high: t.eq[2] },
  compressor: t.compressor, reverb: t.reverb, echo: t.echo,
  clips: t.clips.map((c) => ({ id: c.id, name: c.name, start: c.start, length: c.length, offset: c.offset, notes: c.notes.length })),
})

/** Swaps in another song. The current one stays saved, and undo brings it back. */
async function replace(ctx: Context, project: Project) {
  ctx.piece.stop()
  ctx.transport.stop()
  ctx.transport.seek(0)
  await ctx.songs.save(ctx.store.project)
  ctx.store.edit(() => project)
  return { songId: project.id, name: project.name, tracks: project.tracks.length }
}

function exported({ store }: Context): Project {
  if (!songEnd(store.project)) throw new CommandError('There is nothing to export yet. Record or draw some notes first.')
  return store.project
}

export const song = {
  get_song: command({
    description: 'The open song: tempo, loop, every track with its instrument, mix and clips, and what is selected on screen. Times are in beats. Use get_clip for the notes.',
    input: nothing, reads: true,
    run: ({ store: { project: p, ui, canUndo, canRedo } }) => ({
      id: p.id, name: p.name, bpm: p.bpm, beatsPerBar: p.beatsPerBar, loop: p.loop, volume: p.volume,
      length: songEnd(p), tracks: p.tracks.map(describeTrack), canUndo, canRedo,
      view: { ...ui, clipIds: [...ui.clipIds], noteIds: [...ui.noteIds] },
    }),
  }),
  update_song: command({
    description: 'Changes the name, tempo, bar length or master volume of the open song.',
    input: z.strictObject({
      name: z.string().min(1).max(200).optional(),
      bpm: z.number().min(20).max(400).describe('Beats per minute').optional(),
      beatsPerBar: z.number().int().min(1).max(16).optional(),
      volume: z.number().min(0).max(4).describe('Master volume as gain: 1 is 0 dB, 0.8 is usual').optional(),
    }),
    run: (ctx, patch) => ctx.edit((p) => ({ ...p, ...patch })),
  }),
  set_loop: command({
    description: 'Turns looping on or off, or chooses the part of the song that loops.',
    input: z.strictObject({ on: z.boolean().optional(), start: beat.optional(), end: beat.optional() }),
    run(ctx, patch) {
      const loop = { ...ctx.store.project.loop, ...patch }
      if ((patch.start ?? patch.end) !== undefined && loop.end <= loop.start) throw new CommandError('The loop must end after it starts.')
      ctx.edit((p) => ({ ...p, loop }))
      return loop
    },
  }),
  undo: command({
    description: 'Undoes the last change to the song.',
    input: nothing,
    run({ store }) {
      if (!store.canUndo) throw new CommandError('There is nothing to undo.')
      store.undo()
    },
  }),
  redo: command({
    description: 'Brings back the last change that was undone.',
    input: nothing,
    run({ store }) {
      if (!store.canRedo) throw new CommandError('There is nothing to redo.')
      store.redo()
    },
  }),
  new_song: command({
    description: 'Starts a new, empty song with one piano track. The current song stays saved.',
    input: nothing,
    run: (ctx) => replace(ctx, newProject()),
  }),
  list_songs: command({
    description: 'The saved songs, latest first. Songs save by themselves.',
    input: nothing, reads: true,
    run: ({ songs }) => songs.list(),
  }),
  open_song: command({
    description: 'Opens a saved song. The current one stays saved.',
    input: z.strictObject({ songId: z.string().describe('From list_songs') }),
    run: async (ctx, { songId }) => replace(ctx, await ctx.songs.load(songId)),
  }),
  open_demo_song: command({
    description: 'Opens a demo piece arranged for many instruments, as a new song. The current song stays saved.',
    input: z.strictObject({ piece: z.enum(PIECES.filter((p) => p.band).map((p) => p.name)) }),
    run: (ctx, { piece }) => replace(ctx, PIECES.find((p) => p.name === piece)!.band!.open()),
  }),
  open_file: command({
    description: 'Opens a Muzikify project (.muzikify, .json) or a MIDI file (.mid, .midi) as a new song. The current song stays saved.',
    file: 'in',
    input: z.strictObject({ name: z.string().describe('The file name, with its ending'), data: z.base64().describe('The file, as base64') }),
    async run(ctx, { name, data }) {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      let project: Project
      let warnings: string[] = []
      if (/\.midi?$/i.test(name)) ({ project, warnings } = readMidi(bytes.buffer, name.replace(/\.midi?$/i, '')))
      else {
        let json: unknown
        try { json = JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new CommandError('This is not a Muzikify project.') }
        // A copy, so opening an old file never overwrites newer work on the same song.
        project = { ...readProject(json), id: newProject().id }
      }
      const opened = await replace(ctx, project)
      ctx.store.select({ notice: warnings.join(' ') })
      return { ...opened, warnings }
    },
  }),
  export_project: command({
    description: 'The open song as a Muzikify project file, which open_file can open again.',
    file: 'out', reads: true, input: nothing,
    run: ({ store: { project } }): OutFile => ({
      name: fileName(project, 'muzikify'), type: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(project)),
    }),
  }),
  export_midi: command({
    description: 'The open song as a MIDI file.',
    file: 'out', reads: true, input: nothing,
    run(ctx): OutFile {
      const project = exported(ctx)
      return { name: fileName(project, 'mid'), type: 'audio/midi', bytes: writeMidi(project) }
    },
  }),
  export_audio: command({
    description: 'The open song as a 24-bit stereo WAV file. Long songs take a while.',
    file: 'out', reads: true,
    input: z.strictObject({ sampleRate: z.union([z.literal(44100), z.literal(48000), z.literal(96000)]).default(48000) }),
    async run(ctx, { sampleRate }): Promise<OutFile> {
      const project = exported(ctx)
      const { store } = ctx
      if (store.ui.exporting !== null) throw new CommandError('An export is already running.')
      store.select({ exporting: 0, notice: '' })
      try {
        const bytes = await ctx.renderWav(project, sampleRate, (exporting) => store.select({ exporting }))
        return { name: fileName(project, 'wav'), type: 'audio/wav', bytes }
      } finally { store.select({ exporting: null }) }
    },
  }),
}
