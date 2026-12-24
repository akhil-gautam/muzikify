// Checks the sound of every instrument, without a browser. Run: npm run test:sound
import { arrangeFor } from '../src/demo/pieces.ts'
import { INSTRUMENTS } from '../src/audio/instruments.ts'
import { db, rms, SR, startEngine } from './engine.mjs'

let failures = 0
const report = (ok, text) => {
  if (!ok) failures++
  if (!ok || process.argv.includes('-v')) console.log(`${ok ? 'PASS' : 'FAIL'} ${text}`)
}
const hz = (note) => 440 * 2 ** ((note - 69) / 12)

function strength(x, from, length, f) {
  let re = 0, im = 0, c = 1, s = 0
  const dc = Math.cos((2 * Math.PI * f) / SR), ds = Math.sin((2 * Math.PI * f) / SR)
  for (let i = 0; i < length; i++) {
    const v = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length))
    re += v * c
    im += v * s
    ;[c, s] = [c * dc - s * ds, c * ds + s * dc]
  }
  return Math.hypot(re, im)
}

const api = startEngine(0).api
report(api.engine_instrument_count() === INSTRUMENTS.length, 'interface and engine have the same number of instruments')

const phrase = (notes, step) => [
  ...notes.flatMap((note, i) => [
    { at: 20 + i * step, type: 'on', note, velocity: 0.45 + 0.12 * (i % 3) },
    { at: step + i * step, type: 'off', note },
  ]),
]

const summary = []
// `sound.mjs 1/4` checks a quarter of the instruments, so four can run at once.
const [part, parts] = (process.argv.find((a) => /^\d+\/\d+$/.test(a)) ?? '1/1').split('/').map(Number)
const mine = INSTRUMENTS.filter((i) => i.id % parts === part - 1)
for (const instrument of mine) {
  const { id, name, controls, drums, range: [low, high] } = instrument
  const engineName = new TextDecoder().decode(new Uint8Array(api.memory.buffer, api.engine_name(id), api.engine_name_length(id)))
  report(engineName === name, `${name}: engine calls it ${engineName}`)
  const slots = new Set(controls.map((c) => c.slot))
  report(slots.size === controls.length, `${name}: no two controls share a setting`)
  for (let slot = 0; slot < 12; slot++) {
    const shown = controls.find((c) => c.slot === slot)
    const start = api.engine_default(id, slot)
    if (shown) report(Math.abs(shown.initial - start) < 1e-6, `${name}: ${shown.label} starts at ${shown.initial}, engine ${start}`)
  }

  // The whole piece, note by note.
  const score = arrangeFor(instrument)
  const engine = startEngine(id)
  const out = engine.play(score, 28)
  const mono = out.l.map((v, i) => v + out.r[i])
  const notes = score.filter((e) => e.type === 'on')
  report(notes.every((e) => e.note >= low && e.note <= high), `${name}: Für Elise stays in its range`)
  let right = notes.length
  if (!drums) {
    right = notes.filter(({ at, note }) => {
      const from = Math.round((at / 1000 + 0.05) * SR)
      const length = Math.round((note < 50 ? 0.42 : 0.16) * SR)
      const at_ = (shift) => strength(mono, from, length, hz(note + shift))
      return at_(0) > 1.15 * Math.max(at_(-0.5), at_(0.5))
    }).length
    report(right >= notes.length * 0.9, `${name}: right pitch on ${right}/${notes.length} notes`)
  }
  let peak = 0, jump = 0
  for (let i = 1; i < out.l.length; i++) {
    peak = Math.max(peak, Math.abs(out.l[i]), Math.abs(out.r[i]))
    jump = Math.max(jump, Math.abs(out.l[i] - out.l[i - 1]))
  }
  report(peak > 0.05 && peak < 0.85, `${name}: peak ${peak.toFixed(2)}`)
  report(rms(out, out.l.length - SR / 2) < 0.002, `${name}: quiet at the end`)

  // Loudness from the bottom to the top of its range.
  let spread = 0
  if (!drums) {
    const levels = []
    for (let i = 0; i <= 8; i++) {
      const note = Math.round(low + ((high - low) * i) / 8)
      levels.push(db(rms(startEngine(id).play([{ at: 0, type: 'on', note, velocity: 0.6 }], 0.5))))
    }
    spread = Math.max(...levels) - Math.min(...levels)
    report(spread < 15, `${name}: ${spread.toFixed(1)} dB between loudest and quietest keys (${levels.map((l) => l.toFixed(0)).join(' ')})`)
  }

  // Every position of every control.
  const middle = Math.round((low + high) / 2)
  const tune = drums ? phrase([...drums.bass, ...drums.melody], 250) : phrase([middle - 5, middle, middle + 4], 750)
  const seconds = tune.at(-1).at / 1000 + 0.6
  const plain = startEngine(id).play(tune, seconds)
  let weakest = Infinity
  for (const c of controls) {
    const values = (c.kind === 'slider' ? [0, 1] : c.options.map((o) => o.value)).filter((v) => v !== c.initial)
    const changes = []
    // The speed of vibrato can only be heard when there is some.
    const vibrato = c.label === 'Vibrato speed' ? controls.find((o) => o.label === 'Vibrato') : undefined
    const start = () => { const e = startEngine(id); if (vibrato) e.set(vibrato.slot, 0.7); return e }
    const normal = vibrato ? start().play(tune, seconds) : plain
    for (const value of values) {
      const e = start()
      e.set(c.slot, value)
      const x = e.play(tune, seconds)
      let difference = 0
      for (let i = 0; i < x.l.length; i++) difference += (x.l[i] - normal.l[i]) ** 2 + (x.r[i] - normal.r[i]) ** 2
      const change = Math.sqrt(difference / x.l.length) / rms(normal)
      changes.push(change)
      const level = db(rms(x)) - db(rms(normal))
      const at = `${name}: ${c.label} = ${value}`
      // Damped strokes and slow swells are meant to be quieter overall.
      const quieter = /Technique|Attack|Damping|Ring|Tuning/.test(c.label) ? -18 : -11
      report(level < 8 && level > quieter, `${at} shifts loudness ${level.toFixed(1)} dB`)
      report(x.l.every((v) => Number.isFinite(v) && Math.abs(v) <= 1), `${at} stays in range`)
      for (let i = 0; i < 6 && e.api.engine_active_voices(e.e) > 0; i++) e.play([], 2)
      // Bells and cymbals may still be ringing; anything held must have ended.
      report(e.api.engine_active_voices(e.e) === 0 || !instrument.sustains, `${at} leaves no note stuck`)
    }
    // A slider may start near one end, but each choice must be worth offering.
    const heard = c.kind === 'slider' ? Math.max(...changes) : Math.min(...changes)
    weakest = Math.min(weakest, heard)
    report(heard > 0.07, `${name}: ${c.label} is audible (${(heard * 100).toFixed(0)}% change)`)
  }
  summary.push(`${name.padEnd(20)} pitch ${String(right).padStart(3)}/${notes.length}  peak ${peak.toFixed(2)}  sharpest step ${jump.toFixed(2)}  key spread ${spread.toFixed(1).padStart(4)} dB  weakest control ${(weakest * 100).toFixed(0)}%`)
}
console.log(summary.join('\n'))
console.log(failures ? `\n${failures} checks failed` : `\nAll sound checks passed for ${mine.length} instruments`)
process.exit(failures ? 1 : 0)
