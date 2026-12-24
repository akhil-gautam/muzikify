// Runs the engine outside the browser, for tests.
import fs from 'node:fs'

export const SR = 48000
const module = new WebAssembly.Module(fs.readFileSync(process.env.ENGINE ?? new URL('../public/engine.wasm', import.meta.url)))

export function startEngine(instrument) {
  const api = new WebAssembly.Instance(module).exports
  const e = api.engine_new(SR)
  api.engine_set_track(e, 0, instrument)
  const left = new Float32Array(api.memory.buffer, api.engine_left(e), 128)
  const right = new Float32Array(api.memory.buffer, api.engine_right(e), 128)
  return {
    api, e, left, right,
    set: (slot, value) => api.engine_set_setting(e, 0, slot, value),
    /** Plays demo events and returns both channels. */
    play(events, seconds) {
      const blocks = Math.ceil((seconds * SR) / 128)
      const l = new Float32Array(blocks * 128)
      const r = new Float32Array(blocks * 128)
      let next = 0
      for (let b = 0; b < blocks; b++) {
        const now = (b * 128000) / SR
        while (next < events.length && events[next].at <= now) {
          const v = events[next++]
          if (v.type === 'on') api.engine_note_on(e, 0, v.note, v.velocity)
          else if (v.type === 'off') api.engine_note_off(e, 0, v.note)
          else api.engine_sustain(e, 0, v.down ? 1 : 0)
        }
        api.engine_process(e, 128)
        l.set(left, b * 128)
        r.set(right, b * 128)
      }
      return { l, r }
    },
  }
}

export const db = (x) => 20 * Math.log10(Math.max(x, 1e-9))
export const rms = ({ l, r }, from = 0, to = l.length) => {
  let sum = 0
  for (let i = from; i < to; i++) sum += l[i] ** 2 + r[i] ** 2
  return Math.sqrt(sum / (to - from))
}
