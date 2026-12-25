// Playing, recording and trying things out by ear.
import { z } from 'zod'
import { clipFor, PIECES } from '../demo/pieces.ts'
import { addClip, instrumentOf, newClip, newId, songEnd } from '../project/model.ts'
import { command, input, lastEnd, theTrack } from './command.ts'

const nothing = z.strictObject({})
const piece = z.enum(PIECES.map((p) => p.name))

export const playing = {
  get_status: command({
    description: 'What is happening right now: whether the song is playing or recording, the playhead, held keys, sound levels, and any message shown.',
    input: nothing, reads: true,
    run({ store: { project: p, ui }, transport: { state, position }, meters }) {
      const m = meters()
      const bar = Math.floor(position / p.beatsPerBar + 1e-6)
      return {
        playing: state.playing, recording: state.recording, beat: position, bar: bar + 1, beatInBar: position - bar * p.beatsPerBar + 1,
        seconds: (position * 60) / p.bpm, keys: [...state.keys], pedal: state.pedal, piecePlaying: ui.piecePlaying ? ui.piece : null,
        exporting: ui.exporting, midi: ui.midi, notice: ui.notice,
        sound: m && {
          audio: m.audio, voices: m.voices, latencyMs: m.latencyMs, peakLeft: m.left, peakRight: m.right,
          tracks: p.tracks.map((t) => ({ trackId: t.id, peak: m.track(t.slot) })),
        },
      }
    },
  }),
  play: command({
    description: 'Plays the song from the playhead, or from a given beat. It stops by itself at the end unless looping.',
    input: z.strictObject({ from: input.beat.optional() }),
    async run({ wake, transport }, { from }) {
      await wake()
      if (from !== undefined) transport.seek(from)
      await transport.play()
    },
  }),
  stop: command({
    description: 'Stops playing or recording. The playhead returns to where playing began.',
    input: nothing,
    run: ({ transport }) => transport.stop(),
  }),
  record: command({
    description: 'Records what is played (by hand, over MIDI or with press_key) on the selected track. Joins in if the song is already playing.',
    input: nothing,
    async run({ wake, transport }) {
      await wake()
      if (!transport.state.recording) await transport.record()
    },
  }),
  seek: command({
    description: 'Moves the playhead.',
    input: z.strictObject({ beat: input.beat }),
    run: ({ transport }, { beat }) => transport.seek(beat),
  }),
  set_metronome: command({
    description: 'Turns the metronome, and the bar counted in before recording, on or off.',
    input: z.strictObject({ on: z.boolean().optional(), countIn: z.boolean().optional() }),
    run({ store }, { on = store.ui.metronome, countIn = store.ui.countIn }) { store.select({ metronome: on, countIn }) },
  }),
  press_key: command({
    description: "Presses a key of the selected track's instrument. It is held until release_key, or for the given seconds.",
    input: z.strictObject({ pitch: input.pitch, velocity: input.velocity.default(0.7), seconds: z.number().min(0.01).max(60).optional() }),
    run({ transport, wake }, { pitch, velocity, seconds }) {
      // At once, not after waking, so that playing by hand is never late.
      transport.noteOn(pitch, velocity)
      if (seconds) setTimeout(() => transport.noteOff(pitch), seconds * 1000)
      return wake()
    },
  }),
  release_key: command({
    description: 'Lets go of a key pressed with press_key.',
    input: z.strictObject({ pitch: input.pitch }),
    run: ({ transport }, { pitch }) => transport.noteOff(pitch),
  }),
  set_sustain: command({
    description: 'Presses or lifts the sustain pedal.',
    input: z.strictObject({ down: z.boolean() }),
    run: ({ transport }, { down }) => transport.sustain(down),
  }),
  connect_midi: command({
    description: "Connects MIDI keyboards. The browser may ask the person at the computer for permission. Gives the devices' names.",
    input: nothing,
    async run({ store, connectMidi }) {
      const devices = await connectMidi()
      store.select({ midi: devices })
      return { devices }
    },
  }),
  list_pieces: command({
    description: 'The demo pieces: for play_piece and add_piece, and those that open_demo_song can open for a full band or orchestra.',
    input: nothing, reads: true,
    run: () => PIECES.map((p) => ({ name: p.name, bpm: p.bpm, beatsPerBar: p.beatsPerBar, length: p.length, demoSong: p.band?.label ?? null })),
  }),
  play_piece: command({
    description: "Plays a demo piece on the selected track's instrument, to hear how it sounds. Nothing is added to the song.",
    input: z.strictObject({ piece: piece.describe('Leave out for the one chosen on screen').optional() }),
    async run(ctx, { piece = ctx.store.ui.piece }) {
      theTrack(ctx)
      await ctx.piece.play(piece)
    },
  }),
  stop_piece: command({
    description: 'Stops the demo piece.',
    input: nothing,
    run: (ctx) => ctx.piece.stop(),
  }),
  add_piece: command({
    description: 'Adds a demo piece to a track as a clip of notes that can be edited, after the last clip there.',
    input: z.strictObject({ trackId: input.trackId, piece: piece.describe('Leave out for the one chosen on screen').optional() }),
    run(ctx, { trackId, piece: name = ctx.store.ui.piece }) {
      const track = theTrack(ctx, trackId)
      const piece = PIECES.find((p) => p.name === name)!
      const part = clipFor(instrumentOf(track), piece)
      const clip = newClip(0, part.length, piece.name, part.notes.map((n) => ({ ...n, id: newId() })), part.pedals)
      ctx.edit((p) => {
        // The first clip of a song also sets its tempo and bars.
        if (!songEnd(p)) p = { ...p, bpm: piece.bpm, beatsPerBar: piece.beatsPerBar }
        clip.start = Math.ceil(lastEnd(track) / p.beatsPerBar) * p.beatsPerBar
        return addClip(p, track.id, clip)
      })
      ctx.store.select({ clipIds: new Set([clip.id]), openClip: clip.id })
      return { clipId: clip.id, start: clip.start, length: clip.length }
    },
  }),
}
