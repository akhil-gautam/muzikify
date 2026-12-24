// Plays Für Elise on every instrument and reports level and CPU, so they can be
// balanced with `trim` in engine/src/presets.rs. Run: npm run measure
import { arrangeFor } from '../src/demo/pieces.ts'
import { INSTRUMENTS } from '../src/audio/instruments.ts'
import { db, rms, startEngine } from './engine.mjs'

let reference
for (const instrument of INSTRUMENTS) {
  const began = performance.now()
  const out = startEngine(instrument.id).play(arrangeFor(instrument), 23)
  const cpu = (performance.now() - began) / 230
  const level = db(rms(out))
  reference ??= level
  const peak = out.l.reduce((a, v, i) => Math.max(a, Math.abs(v), Math.abs(out.r[i])), 0)
  console.log(`${instrument.name.padEnd(20)} ${(level - reference).toFixed(1).padStart(6)} dB vs piano  peak ${peak.toFixed(2)}  cpu ${cpu.toFixed(1)}%`)
}
