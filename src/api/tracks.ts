// Tracks, their instruments and their place in the mix.
import { z } from 'zod'
import { FAMILIES, INSTRUMENTS } from '../audio/instruments.ts'
import { addTrack, copyClip, instrumentOf, newId, newTrack, updateTrack, type Track } from '../project/model.ts'
import { command, CommandError, input, theTrack } from './command.ts'
import { controlsOf, describeTrack } from './song.ts'

const { trackId } = input
const instrument = z.enum(INSTRUMENTS.map((i) => i.name)).describe('From list_instruments')
const amount = z.number().min(0).max(1)
const db = z.number().min(-24).max(24)

export const tracks = {
  list_instruments: command({
    description: 'Every instrument with its range as MIDI notes, its controls, and for drums what each note is.',
    input: z.strictObject({ family: z.enum(FAMILIES).optional(), name: instrument.optional() }), reads: true,
    run: (_, { family, name }) => INSTRUMENTS.filter((i) => (!family || i.family === family) && (!name || i.name === name)).map((i) => ({
      name: i.name, family: i.family, range: i.range, sustains: !!i.sustains, drums: i.drums?.names,
      controls: i.controls.map((c) => (c.kind === 'slider'
        ? { label: c.label, from: `0 = ${c.ends[0]}`, to: `1 = ${c.ends[1]}`, initial: c.initial }
        : { label: c.label, options: c.options.map((o) => o.label), initial: c.options.find((o) => o.value === c.initial)?.label })),
    })),
  }),
  add_track: command({
    description: 'Adds a track at the bottom and selects it.',
    input: z.strictObject({ instrument, name: z.string().min(1).max(200).optional() }),
    run(ctx, { instrument, name = instrument }) {
      const track = { ...newTrack(ctx.store.project.tracks, instrument), name }
      ctx.edit((p) => addTrack(p, track))
      ctx.store.select({ trackId: track.id })
      return { trackId: track.id }
    },
  }),
  update_track: command({
    description: 'Changes a track: its name, colour, volume, pan, mute, solo, equaliser and effects. Leave out what should stay.',
    input: z.strictObject({
      trackId,
      name: z.string().min(1).max(200).optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).describe('Like #e8a33d').optional(),
      volume: z.number().min(0).max(4).describe('Gain: 1 is 0 dB, 0.5 is −6 dB').optional(),
      pan: z.number().min(-1).max(1).describe('−1 left, 0 centre, 1 right').optional(),
      mute: z.boolean().optional(),
      solo: z.boolean().optional(),
      eq: z.strictObject({ low: db.optional(), mid: db.optional(), high: db.optional() }).describe('In dB').optional(),
      compressor: amount.optional(), reverb: amount.optional(), echo: amount.optional(),
    }),
    run(ctx, { trackId, eq, ...patch }) {
      const track = theTrack(ctx, trackId)
      const [low, mid, high] = track.eq
      const next: Partial<Track> = eq ? { ...patch, eq: [eq.low ?? low, eq.mid ?? mid, eq.high ?? high] } : patch
      ctx.edit((p) => updateTrack(p, track.id, next))
    },
  }),
  set_instrument: command({
    description: 'Changes which instrument plays a track. Each instrument keeps its own control settings.',
    input: z.strictObject({ trackId, instrument }),
    run(ctx, { trackId, instrument }) {
      const track = theTrack(ctx, trackId)
      // A track still named after its instrument is renamed with it.
      ctx.edit((p) => updateTrack(p, track.id, { instrument, name: track.name === track.instrument ? instrument : track.name }))
      return { controls: controlsOf(theTrack(ctx, track.id)) }
    },
  }),
  set_instrument_controls: command({
    description: "Moves the instrument's own controls, such as a piano's lid or a violin's vibrato. list_instruments says what each instrument has.",
    input: z.strictObject({
      trackId,
      controls: z.record(z.string(), z.union([z.number(), z.string()])).describe('By label: 0 to 1 for a slider, or the name of an option, like {"Vibrato": 0.8, "Technique": "Plucked"}'),
    }),
    run(ctx, { trackId, controls }) {
      const track = theTrack(ctx, trackId)
      const { name, controls: known } = instrumentOf(track)
      const values = { ...track.settings[name] }
      for (const [label, value] of Object.entries(controls)) {
        const control = known.find((c) => c.label.toLowerCase() === label.toLowerCase())
        if (!control) throw new CommandError(`${name} has no control "${label}". It has: ${known.map((c) => c.label).join(', ')}.`)
        if (control.kind === 'choice') {
          const option = control.options.find((o) => o.value === value || o.label.toLowerCase() === String(value).toLowerCase())
          if (!option) throw new CommandError(`${control.label} can be: ${control.options.map((o) => o.label).join(', ')}.`)
          values[control.slot] = option.value
        } else {
          if (typeof value !== 'number' || !(value >= 0 && value <= 1)) throw new CommandError(`${control.label} goes from 0 (${control.ends[0]}) to 1 (${control.ends[1]}).`)
          values[control.slot] = value
        }
      }
      ctx.edit((p) => updateTrack(p, track.id, { settings: { ...track.settings, [name]: values } }))
      return { controls: controlsOf(theTrack(ctx, track.id)) }
    },
  }),
  reset_instrument_controls: command({
    description: "Puts the instrument's controls back to their usual settings.",
    input: z.strictObject({ trackId }),
    run(ctx, { trackId }) {
      const track = theTrack(ctx, trackId)
      ctx.edit((p) => updateTrack(p, track.id, { settings: { ...track.settings, [track.instrument]: {} } }))
    },
  }),
  duplicate_track: command({
    description: 'Copies a track with its clips and mix, just below it.',
    input: z.strictObject({ trackId }),
    run(ctx, { trackId }) {
      const track = theTrack(ctx, trackId)
      const { slot } = newTrack(ctx.store.project.tracks, track.instrument)
      const copy: Track = { ...track, id: newId(), slot, name: `${track.name} copy`, clips: track.clips.map((c) => copyClip(c)) }
      ctx.edit((p) => ({ ...p, tracks: p.tracks.toSpliced(p.tracks.findIndex((t) => t.id === track.id) + 1, 0, copy) }))
      ctx.store.select({ trackId: copy.id })
      return describeTrack(copy)
    },
  }),
  move_track: command({
    description: 'Moves a track up or down the list. It stops at the top and bottom.',
    input: z.strictObject({ trackId, by: z.number().int().describe('Places to move: negative is up, positive is down') }),
    run(ctx, { trackId, by }) {
      const track = theTrack(ctx, trackId)
      ctx.edit((p) => {
        const at = p.tracks.indexOf(track)
        const to = Math.min(p.tracks.length - 1, Math.max(0, at + by))
        return at === to ? p : { ...p, tracks: p.tracks.toSpliced(at, 1).toSpliced(to, 0, track) }
      })
    },
  }),
  delete_track: command({
    description: 'Deletes a track and its clips.',
    input: z.strictObject({ trackId }),
    run(ctx, { trackId }) {
      const track = theTrack(ctx, trackId)
      ctx.edit((p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== track.id) }))
    },
  }),
}
