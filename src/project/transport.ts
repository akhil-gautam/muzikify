import type { Engine } from '../audio/engine.ts'
import { recordInto, songEnd } from './model.ts'
import type { Store } from './store.ts'
import { Param, syncProject } from './sync.ts'

export interface TransportState {
  playing: boolean
  recording: boolean
  /** Keys being held, by hand or by a demo piece, and the sustain pedal. */
  keys: ReadonlySet<number>
  pedal: boolean
}

/** Playback as the interface sees it. Changes go through commands (src/api). */
export type TransportView = Pick<Transport, 'state' | 'position' | 'subscribe' | 'preview'>
  & { engine: Pick<Engine, 'peaks' | 'trackPeak' | 'voices' | 'latencyMs' | 'context'> }

/** Plays and records the song, and routes live playing to the chosen track. */
export class Transport {
  state: TransportState = { playing: false, recording: false, keys: new Set(), pedal: false }
  /** Where playback starts, and returns to when stopped. */
  private from = 0
  private countIn = 0
  private playback = 0
  private takes = 0
  private began = 0
  private clip: string | null = null
  private timer = 0
  /** Live notes: the engine track they went to, and when they began if recording. */
  private held = new Map<number, { slot: number; velocity: number; start: number | null }>()
  private pedal: { slot: number; start: number | null } | null = null
  private listeners = new Set<() => void>()

  constructor(readonly engine: Engine, readonly store: Store) {
    let project = store.project
    let metronome = store.ui.metronome
    syncProject(engine, null, project)
    store.subscribe(() => {
      syncProject(engine, project, store.project)
      project = store.project
      if (metronome !== store.ui.metronome) {
        metronome = store.ui.metronome
        engine.setParam(Param.Metronome, +metronome)
      }
    })
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private set(state: Partial<TransportState>) {
    this.state = { ...this.state, ...state }
    this.listeners.forEach((l) => l())
  }

  /** In beats, and below the start while counting in. */
  get position() {
    if (!this.state.playing) return this.from
    return this.engine.playback === this.playback ? this.engine.position : this.from - this.countIn
  }

  /** The beat being heard now, which is a little behind the one being computed. */
  private get heard() {
    if (this.engine.playback !== this.playback) return this.position
    const { bpm, loop } = this.store.project
    const at = this.engine.heard(bpm)
    // Just after jumping back, the end of the loop is still being heard.
    return this.looped && at < loop.start && this.position >= loop.start ? at + loop.end - loop.start : at
  }
  /** Whether this playback has gone round the loop at least once. */
  private get looped() {
    const { bpm, loop } = this.store.project
    const played = ((performance.now() - this.began) / 60000) * bpm - this.countIn
    return loop.on && loop.end > this.from && played > (loop.end - this.from) * 0.99
  }

  async play(record = false) {
    await this.engine.resume()
    if (this.state.playing) this.stop()
    const { project, ui } = this.store
    if (project.loop.on && project.loop.end > project.loop.start && this.from >= project.loop.end) this.from = project.loop.start
    this.countIn = record && ui.countIn ? project.beatsPerBar : 0
    this.clip = null
    this.takes++
    this.playback = this.engine.play(this.from, this.countIn)
    this.began = performance.now()
    this.set({ playing: true, recording: record })
    this.timer = window.setInterval(() => this.watch(), 50)
  }

  /** Stops by itself after the last clip. */
  private watch() {
    const { project } = this.store
    const end = songEnd(project)
    if (this.state.recording || project.loop.on || this.from >= end) return
    if (this.position >= end) this.stop()
  }

  stop() {
    if (!this.state.playing) return
    // Keep what is still being held at the moment recording stops.
    const at = this.heard
    this.held.forEach((h, note) => { this.recordNote(note, h, at); h.start = null })
    if (this.pedal) { this.recordPedal(at); this.pedal.start = null }
    clearInterval(this.timer)
    this.engine.stop()
    // Show what was just recorded.
    if (this.state.recording && this.clip) this.store.select({ openClip: this.clip, clipIds: new Set([this.clip]) })
    this.set({ playing: false, recording: false })
  }

  /** Starts recording, or joins in or out while playing. */
  async record() {
    if (!this.state.playing) return this.play(true)
    if (this.state.recording) return this.stop()
    this.takes++
    this.clip = null
    this.set({ playing: true, recording: true })
  }

  seek(beat: number) {
    this.from = Math.max(0, beat)
    if (this.state.playing) {
      this.engine.seek(this.from)
      this.began = performance.now()
      this.countIn = 0
    }
    this.listeners.forEach((l) => l())
  }

  private get slot() {
    const { project, ui } = this.store
    return project.tracks.find((t) => t.id === ui.trackId)?.slot
  }

  /** When something just played belongs in the song, or null if not recording it. */
  private moment() {
    if (!this.state.recording) return null
    const at = this.heard
    if (at >= this.from || this.looped) return Math.max(0, at)
    // Slightly early at the end of the count-in means the first beat.
    return at > this.from - 0.5 ? this.from : null
  }

  noteOn(note: number, velocity: number) {
    void this.engine.resume()
    const { slot } = this
    if (slot === undefined) return
    if (this.held.has(note)) this.noteOff(note)
    this.set({ keys: new Set(this.state.keys).add(note) })
    this.engine.noteOn(slot, note, velocity)
    this.held.set(note, { slot, velocity, start: this.moment() })
  }

  noteOff(note: number) {
    const h = this.held.get(note)
    if (!h) return
    this.held.delete(note)
    this.set({ keys: new Set(this.held.keys()) })
    this.engine.noteOff(h.slot, note)
    this.recordNote(note, h, this.heard)
  }

  sustain(down: boolean) {
    if (down !== this.state.pedal) this.set({ pedal: down })
    if (this.pedal) {
      this.engine.sustain(this.pedal.slot, false)
      this.recordPedal(this.heard)
      this.pedal = null
    }
    const { slot } = this
    if (!down || slot === undefined) return
    this.engine.sustain(slot, true)
    this.pedal = { slot, start: this.moment() }
  }

  /** Something held past the end of the loop ends there. */
  private until(start: number, at: number) {
    const { loop } = this.store.project
    return at >= start ? at : loop.on && start < loop.end ? loop.end : start
  }

  private recordNote(pitch: number, { slot, velocity, start }: { slot: number; velocity: number; start: number | null }, at: number) {
    if (start === null) return
    const length = Math.max(0.05, this.until(start, at) - start)
    this.write(slot, { note: { start, length, pitch, velocity } })
  }

  private recordPedal(at: number) {
    if (!this.pedal || this.pedal.start === null) return
    const { slot, start } = this.pedal
    this.write(slot, { pedal: { start, end: this.until(start, at) } })
  }

  private write(slot: number, played: Parameters<typeof recordInto>[3]) {
    const track = this.store.project.tracks.find((t) => t.slot === slot)
    if (!track) return
    this.store.edit((p) => {
      const [next, clip] = recordInto(p, track.id, this.clip, played)
      this.clip = clip
      return next
    }, `record ${this.takes}`)
  }

  /** A short note, to hear what is being edited. */
  preview(pitch: number, velocity: number) {
    const { slot } = this
    if (slot === undefined || this.state.playing) return
    void this.engine.resume()
    this.engine.noteOn(slot, pitch, velocity)
    setTimeout(() => this.engine.noteOff(slot, pitch), 220)
  }
}
