// Runs commands without a browser: everything except making sound live.
import { Worker } from 'node:worker_threads'
import { CommandError, type Host } from '../src/api/command.ts'
import { run } from '../src/api/index.ts'
import { readProject, type Project } from '../src/project/model.ts'
import { Store } from '../src/project/store.ts'
import type { Library } from './library.ts'

const needsTab = (): never => {
  throw new CommandError('This needs the app open in a browser, because that is where the sound and MIDI are. Start it with `npm run dev`, open its address, and try again. Everything else, including export_audio, works without it.')
}

const renderWav: Host['renderWav'] = (project, sampleRate, progress) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { workerData: { project, sampleRate } })
  worker.on('message', (m: { wav?: Uint8Array<ArrayBuffer>; progress: number }) => (m.wav ? resolve(m.wav) : progress(m.progress)))
  worker.on('error', reject)
  worker.on('exit', () => reject(new Error('The export failed.')))
})

export class Headless {
  private store = new Store()
  private saved: Project = this.store.project
  private savedAt = 0
  private position = 0
  private host: Host

  private library: Library

  constructor(library: Library) {
    this.library = library
    const seek = (beat: number) => { this.position = beat }
    const position = () => this.position
    this.host = {
      store: this.store,
      transport: {
        state: { playing: false, recording: false, keys: new Set(), pedal: false },
        get position() { return position() },
        seek, stop() {}, play: needsTab, record: needsTab, noteOn: needsTab, noteOff: needsTab, sustain: needsTab,
      },
      piece: { play: needsTab, stop() {} },
      songs: {
        list: async () => library.list(),
        async load(id) {
          const saved = library.read(id)
          if (!saved) throw new CommandError(`There is no saved song "${id}". list_songs lists them.`)
          return readProject(saved.project)
        },
        save: async () => this.save(),
      },
      wake: async () => needsTab(),
      renderWav,
      connectMidi: needsTab,
      meters: () => null,
    }
  }

  private save() {
    const { project } = this.store
    if (project === this.saved) return
    this.saved = project
    this.savedAt = Math.max(Date.now(), this.savedAt + 1)
    this.library.write({ id: project.id, name: project.name, savedAt: this.savedAt, project })
  }

  /** Carries on with the song worked on last, whether that was here, in a tab or in another process. */
  private refresh() {
    const [latest] = this.library.list()
    if (!latest || latest.savedAt <= this.savedAt) return
    const project = readProject(this.library.read(latest.id)!.project)
    this.store.edit(() => project)
    this.saved = project
    this.savedAt = latest.savedAt
  }

  async run(name: string, input: unknown) {
    this.refresh()
    try { return await run(this.host, name, input) } finally { this.save() }
  }
}
