import fs from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import type { Project } from '../src/project/model.ts'
import { renderSong, writeWav } from '../src/project/render.ts'

const { project, sampleRate } = workerData as { project: Project; sampleRate: number }
const wasm = new WebAssembly.Module(fs.readFileSync(new URL('../public/engine.wasm', import.meta.url)))
const { left, right } = renderSong(wasm, project, sampleRate, (progress) => parentPort!.postMessage({ progress }))
const wav = writeWav(left, right, sampleRate)
parentPort!.postMessage({ wav }, [wav.buffer])
