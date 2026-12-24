// Runs on the audio thread. Hosts the WASM engine and drains the event ring.
// The shared memory layout must match src/audio/engine.ts.
const TRACKS = 64
const HEADER_INTS = 4 // write index, read index, active voices, id of the running playback (0 when stopped)
const METER_FLOATS = 4 + TRACKS // peak left, peak right, position in beats, when that position is due, track peaks
const CAPACITY = 8192
const STRIDE = 4 // event type, a, b, c

class EngineProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: { wasm, shared } }) {
    super()
    this.api = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports
    this.engine = this.api.engine_new(sampleRate)
    this.left = this.api.engine_left(this.engine)
    this.right = this.api.engine_right(this.engine)
    this.header = new Int32Array(shared, 0, HEADER_INTS)
    this.meter = new Float32Array(shared, HEADER_INTS * 4, METER_FLOATS)
    this.events = new Float32Array(shared, (HEADER_INTS + METER_FLOATS) * 4, CAPACITY * STRIDE)
    this.playback = 0
    this.song = { id: 0 }
    this.port.onmessage = ({ data }) => { this.song = data }
    this.view()
  }

  // Views detach if WASM memory ever grows, so they can be rebuilt.
  view() {
    this.buffer = this.api.memory.buffer
    this.outL = new Float32Array(this.buffer, this.left, 128)
    this.outR = new Float32Array(this.buffer, this.right, 128)
  }

  loadSong() {
    const { api, engine, song: { notes } } = this
    if (!notes) return // already loaded: a newer song overtook this one
    const at = api.engine_song_buffer(engine, notes.length)
    new Float32Array(api.memory.buffer, at, notes.length).set(notes)
    api.engine_song_commit(engine)
    this.song.notes = null
  }

  drain() {
    const { api, engine, events, header } = this
    const write = Atomics.load(header, 0)
    let read = Atomics.load(header, 1)
    while (read !== write) {
      const i = read * STRIDE
      const a = events[i + 1]
      const b = events[i + 2]
      const c = events[i + 3]
      // Songs travel as messages. Wait for one that has not arrived yet, so
      // that nothing after it happens too early.
      if (events[i] === 12 && this.song.id < a) break
      switch (events[i]) {
        case 0: api.engine_note_on(engine, a, b, c); break
        case 1: api.engine_note_off(engine, a, b); break
        case 2: api.engine_sustain(engine, a, b); break
        case 3: api.engine_set_param(engine, a, b); break
        case 4: api.engine_all_notes_off(engine); break
        case 5: api.engine_set_track(engine, a, b); break
        case 6: api.engine_remove_track(engine, a); break
        case 7: api.engine_set_setting(engine, a, b, c); break
        case 8: api.engine_set_strip(engine, a, b, c); break
        case 9: api.engine_play(engine, a, b); this.playback = c; break
        case 10: api.engine_stop(engine); this.playback = 0; break
        case 11: api.engine_seek(engine, a); break
        case 12: this.loadSong(); break
      }
      read = (read + 1) % CAPACITY
    }
    Atomics.store(header, 1, read)
  }

  process(_inputs, [output]) {
    this.drain()
    const { api, engine, meter, header } = this
    const [left, right] = output
    api.engine_process(engine, left.length)
    if (this.buffer !== api.memory.buffer) this.view()
    left.set(this.outL)
    right.set(this.outR)

    let peakL = meter[0] * 0.985
    let peakR = meter[1] * 0.985
    for (let i = 0; i < left.length; i++) {
      peakL = Math.max(peakL, Math.abs(left[i]))
      peakR = Math.max(peakR, Math.abs(right[i]))
    }
    meter[0] = peakL
    meter[1] = peakR
    meter[2] = api.engine_position(engine)
    meter[3] = currentTime + left.length / sampleRate
    for (let t = 0; t < TRACKS; t++) meter[4 + t] = api.engine_track_peak(engine, t)
    Atomics.store(header, 2, api.engine_active_voices(engine))
    Atomics.store(header, 3, this.playback)
    return true
  }
}

registerProcessor('muzikify-engine', EngineProcessor)
