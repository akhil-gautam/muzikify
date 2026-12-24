import type { Project } from './model.ts'
import { renderSong, writeWav } from './render.ts'

self.onmessage = async ({ data: { wasm, project, sampleRate } }: MessageEvent<{ wasm: ArrayBuffer; project: Project; sampleRate: number }>) => {
  const { left, right } = renderSong(await WebAssembly.compile(wasm), project, sampleRate, (progress) => self.postMessage({ progress }))
  const wav = writeWav(left, right, sampleRate)
  self.postMessage({ wav }, { transfer: [wav.buffer] })
}
