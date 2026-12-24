import type { EngineHost } from '../project/sync.ts'

// Main-thread handle to the Rust engine. Events go through a lock-free
// single-producer ring in shared memory, so playing never allocates on the
// audio thread. The layout must match public/engine-worklet.js.
const TRACKS = 64
const HEADER_INTS = 4
const METER_FLOATS = 4 + TRACKS
const CAPACITY = 8192
const STRIDE = 4

const enum Event { NoteOn, NoteOff, Sustain, Param, AllOff, SetTrack, RemoveTrack, Setting, Strip, Play, Stop, Seek, Song }

export class Engine implements EngineHost {
  private songs = 0
  private playbacks = 0
  /** Events that did not fit, sent as soon as there is room. */
  private waiting: number[][] = []

  private constructor(
    readonly context: AudioContext,
    private node: AudioWorkletNode,
    private header: Int32Array,
    private meter: Float32Array,
    private events: Float32Array,
  ) {}

  static async create(): Promise<Engine> {
    if (!globalThis.crossOriginIsolated) {
      throw new Error('This page is missing the COOP/COEP headers that shared audio memory needs.')
    }
    const context = new AudioContext({ latencyHint: 'interactive' })
    const [response] = await Promise.all([
      fetch('/engine.wasm'),
      context.audioWorklet.addModule('/engine-worklet.js'),
    ])
    if (!response.ok) throw new Error(`Could not load engine.wasm (HTTP ${response.status}).`)
    const wasm = await response.arrayBuffer()
    const shared = new SharedArrayBuffer((HEADER_INTS + METER_FLOATS + CAPACITY * STRIDE) * 4)
    const node = new AudioWorkletNode(context, 'muzikify-engine', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { wasm, shared },
    })
    node.onprocessorerror = () => console.error('The audio engine stopped unexpectedly.')
    node.connect(context.destination)
    return new Engine(
      context,
      node,
      new Int32Array(shared, 0, HEADER_INTS),
      new Float32Array(shared, HEADER_INTS * 4, METER_FLOATS),
      new Float32Array(shared, (HEADER_INTS + METER_FLOATS) * 4, CAPACITY * STRIDE),
    )
  }

  private push(event: number[]) {
    const write = Atomics.load(this.header, 0)
    const next = (write + 1) % CAPACITY
    if (next === Atomics.load(this.header, 1)) return false
    this.events.set(event, write * STRIDE)
    Atomics.store(this.header, 0, next)
    return true
  }

  private send(type: Event, a = 0, b = 0, c = 0) {
    const event = [type, a, b, c]
    if (!this.waiting.length && this.push(event)) return
    // Audio is suspended until the first click, so a big song can fill the ring.
    this.waiting.push(event)
    if (this.waiting.length === 1) this.flush()
  }

  private flush() {
    let sent = 0
    while (sent < this.waiting.length && this.push(this.waiting[sent])) sent++
    this.waiting.splice(0, sent)
    if (this.waiting.length) setTimeout(() => this.flush(), 20)
  }

  /** Browsers keep audio suspended until the user interacts with the page. */
  async resume() {
    if (this.context.state !== 'running') await this.context.resume()
  }

  noteOn(slot: number, note: number, velocity: number) { this.send(Event.NoteOn, slot, note, velocity) }
  noteOff(slot: number, note: number) { this.send(Event.NoteOff, slot, note) }
  sustain(slot: number, down: boolean) { this.send(Event.Sustain, slot, down ? 1 : 0) }
  allNotesOff() { this.send(Event.AllOff) }

  setTrack(slot: number, instrument: number) { this.send(Event.SetTrack, slot, instrument) }
  removeTrack(slot: number) { this.send(Event.RemoveTrack, slot) }
  setSetting(slot: number, setting: number, value: number) { this.send(Event.Setting, slot, setting, value) }
  setStrip(slot: number, id: number, value: number) { this.send(Event.Strip, slot, id, value) }
  setParam(id: number, value: number) { this.send(Event.Param, id, value) }
  setSong(notes: Float32Array) {
    const id = ++this.songs
    this.node.port.postMessage({ id, notes }, [notes.buffer])
    this.send(Event.Song, id)
  }

  /** Starts the song and returns an id for this playback. */
  play(from: number, countIn: number) {
    this.send(Event.Play, from, countIn, ++this.playbacks)
    return this.playbacks
  }
  stop() { this.send(Event.Stop) }
  seek(to: number) { this.send(Event.Seek, to) }

  /** The playback now running on the audio thread, or 0. */
  get playback() { return Atomics.load(this.header, 3) }
  /** In beats. Below the starting point while counting in. */
  get position() { return this.meter[2] }
  /**
   * The beat coming out of the speakers at this moment. Audio is computed ahead
   * in bursts, so this goes by the clock of the sound output instead.
   */
  heard(bpm: number) {
    const { context, meter } = this
    let due, beat
    do { due = meter[3]; beat = meter[2] } while (due !== meter[3])
    const { contextTime = 0, performanceTime = 0 } = context.getOutputTimestamp()
    let now = contextTime + (performance.now() - performanceTime) / 1000
    // Some browsers report this clock badly.
    if (!(now > context.currentTime - 0.5 && now < context.currentTime + 0.05)) now = context.currentTime - (context.outputLatency || 0)
    return beat + ((now - due) * bpm) / 60
  }
  get voices() { return Atomics.load(this.header, 2) }
  get peaks(): [number, number] { return [this.meter[0], this.meter[1]] }
  trackPeak(slot: number) { return this.meter[4 + slot] }
  get latencyMs() {
    return (this.context.baseLatency + (this.context.outputLatency || 0)) * 1000
  }
}
