// Plays a whole song faster than real time, for export.
import { songEnd, type Project } from './model.ts'
import { syncProject, type EngineHost } from './sync.ts'

const BLOCK = 128

// The engine's exports are plain numbers in and out.
type Api = Record<string, (...args: number[]) => number> & { memory: WebAssembly.Memory }

export function renderSong(wasm: WebAssembly.Module, project: Project, sampleRate: number, progress: (done: number) => void = () => {}) {
  const api = new WebAssembly.Instance(wasm).exports as unknown as Api
  const e = api.engine_new(sampleRate)
  const host: EngineHost = {
    setTrack: (slot, instrument) => api.engine_set_track(e, slot, instrument),
    removeTrack: (slot) => api.engine_remove_track(e, slot),
    setSetting: (slot, setting, value) => api.engine_set_setting(e, slot, setting, value),
    setStrip: (slot, id, value) => api.engine_set_strip(e, slot, id, value),
    setParam: (id, value) => api.engine_set_param(e, id, value),
    setSong: (notes) => {
      // Asked for first, because making room can move the memory.
      const at = api.engine_song_buffer(e, notes.length)
      new Float32Array(api.memory.buffer, at, notes.length).set(notes)
      api.engine_song_commit(e)
    },
  }
  syncProject(host, null, { ...project, loop: { ...project.loop, on: false } })

  // Let faders glide to their places before the first note.
  for (let i = 0; i < sampleRate / BLOCK / 4; i++) api.engine_process(e, BLOCK)
  api.engine_play(e, 0, 0)

  const end = songEnd(project)
  const seconds = (end * 60) / project.bpm
  const longest = Math.ceil(((seconds + 15) * sampleRate) / BLOCK)
  let left = new Float32Array(longest * BLOCK)
  let right = new Float32Array(longest * BLOCK)
  let blocks = 0
  let quiet = 0
  while (blocks < longest) {
    if (api.engine_is_playing(e) && api.engine_position(e) >= end) api.engine_stop(e)
    api.engine_process(e, BLOCK)
    const at = blocks++ * BLOCK
    left.set(new Float32Array(api.memory.buffer, api.engine_left(e), BLOCK), at)
    right.set(new Float32Array(api.memory.buffer, api.engine_right(e), BLOCK), at)
    if (blocks % 400 === 0) progress(Math.min(1, (blocks * BLOCK) / sampleRate / (seconds + 2)))
    if (api.engine_is_playing(e)) continue
    // Let the last notes and the room ring out, then stop.
    let peak = 0
    for (let i = at; i < at + BLOCK; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
    quiet = peak < 1e-4 ? quiet + 1 : 0
    if (quiet > (0.4 * sampleRate) / BLOCK) break
  }
  left = left.subarray(0, blocks * BLOCK)
  right = right.subarray(0, blocks * BLOCK)
  return { left, right }
}

/** A 24-bit stereo WAV file. */
export function writeWav(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const bytes = left.length * 6
  const out = new Uint8Array(44 + bytes)
  const view = new DataView(out.buffer)
  const tag = (at: number, s: string) => out.set(new TextEncoder().encode(s), at)
  tag(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 6, true)
  view.setUint16(32, 6, true); view.setUint16(34, 24, true)
  tag(36, 'data'); view.setUint32(40, bytes, true)
  let at = 44
  for (let i = 0; i < left.length; i++) {
    for (const x of [left[i], right[i]]) {
      const v = Math.round(Math.max(-1, Math.min(1, x)) * 8388607)
      out[at++] = v & 255
      out[at++] = (v >> 8) & 255
      out[at++] = (v >> 16) & 255
    }
  }
  return out
}
