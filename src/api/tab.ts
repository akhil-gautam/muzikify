// Runs commands in this browser tab, where the sound is.
import type { Engine } from '../audio/engine.ts'
import { createTryout } from '../demo/tryout.ts'
import { connectMidi } from '../input/midi.ts'
import { exportWav, savedProjects } from '../project/files.ts'
import { readProject } from '../project/model.ts'
import type { Store } from '../project/store.ts'
import type { Transport } from '../project/transport.ts'
import { saveSong } from './bridge.ts'
import { CommandError, type Host } from './command.ts'

export function tabHost(store: Store, transport: Transport, engine: Engine): Host {
  const { context } = engine
  const wake = async () => {
    if (context.state === 'running') return
    const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 3000))
    if (await Promise.race([engine.resume().then(() => false), late])) {
      throw new CommandError('The browser keeps sound off until someone clicks in the Muzikify tab. Click there once, then try again.')
    }
  }
  const piece = createTryout(store, transport)
  return {
    store, transport, wake,
    piece: { stop: piece.stop, play: async (name) => { await wake(); await piece.play(name) } },
    songs: {
      list: async () => (await savedProjects()).map(({ id, name, savedAt }) => ({ id, name, savedAt })),
      async load(id) {
        const saved = (await savedProjects()).find((s) => s.id === id)
        if (!saved) throw new CommandError(`There is no saved song "${id}". list_songs lists them.`)
        return readProject(saved.project)
      },
      save: saveSong,
    },
    renderWav: exportWav,
    connectMidi: () => new Promise((resolve, reject) => {
      void engine.resume()
      connectMidi({
        noteOn: (note, velocity) => transport.noteOn(note, velocity), noteOff: (note) => transport.noteOff(note), sustain: (down) => transport.sustain(down),
        // Called again whenever a device is plugged in or out.
        devices: (midi) => { store.select({ midi }); resolve(midi) },
      }).catch((e: Error) => reject(new CommandError(`MIDI is unavailable: ${e.message}`)))
    }),
    meters: () => ({
      audio: context.state, voices: engine.voices, latencyMs: engine.latencyMs, left: engine.peaks[0], right: engine.peaks[1], track: (slot) => engine.trackPeak(slot),
    }),
  }
}
