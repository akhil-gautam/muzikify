// Checks the song model, history, MIDI files and export, without a browser.
// Run: npm run test:project
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { INSTRUMENTS } from '../src/audio/instruments.ts'
import { beyondOrchestra } from '../src/demo/beyond.ts'
import { breachOrchestra } from '../src/demo/breach.ts'
import { bandSong } from '../src/demo/lastLight.ts'
import { arrangeFor, clipFor, PIECES } from '../src/demo/pieces.ts'
import { rms, startEngine } from './engine.mjs'
import { readMidi, writeMidi } from '../src/project/midiFile.ts'
import * as m from '../src/project/model.ts'
import { renderSong, writeWav } from '../src/project/render.ts'
import { Store } from '../src/project/store.ts'
import { syncProject } from '../src/project/sync.ts'

let failures = 0
// `project.mjs 1/4` runs a quarter of the checks, and `project.mjs Breach` those with that in their name.
const [part, parts] = (process.argv.find((a) => /^\d+\/\d+$/.test(a)) ?? '1/1').split('/').map(Number)
const only = process.argv.slice(2).find((a) => !/^\d+\/\d+$/.test(a))
let count = 0
const test = (name, run) => {
  if (count++ % parts !== part - 1 || (only && !name.includes(only))) return
  try { run(); console.log(`PASS ${name}`) } catch (e) { failures++; console.log(`FAIL ${name}\n${e.stack}`) }
}
const near = (a, b, by = 1e-4) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
const note = (start, length, pitch, velocity = 0.7) => ({ id: m.newId(), start, length, pitch, velocity })
const rows = (p) => { const f = [...m.flatten(p)]; return Array.from({ length: f.length / 5 }, (_, i) => f.slice(i * 5, i * 5 + 5).map((v) => Math.round(v * 1e3) / 1e3)) }
const song = (...clips) => { const p = m.newProject(); p.tracks[0].clips = clips; return p }

test('trimming hides notes and brings them back', () => {
  const clip = m.newClip(4, 4, 'x', [note(0, 1, 60), note(1, 2, 62), note(3, 5, 64)], [{ start: 0.5, end: 6 }])
  assert.deepEqual(rows(song(clip)), [[4, 5, 0, 60, 0.7], [4.5, 8, 0, 255, 1], [5, 7, 0, 62, 0.7], [7, 8, 0, 64, 0.7]])
  const cut = m.trimEnd(m.trimStart(clip, 5), 7)
  assert.deepEqual(rows(song(cut)), [[5, 7, 0, 62, 0.7], [5, 7, 0, 255, 1]])
  assert.deepEqual(m.trimEnd(m.trimStart(cut, 0), 8), clip, 'cannot reveal more than there was')
})

test('splitting keeps every moment sounding', () => {
  const p = song(m.newClip(0, 8, 'x', [note(0, 1, 60), note(1, 4, 62), note(6, 1, 64)], [{ start: 1, end: 5 }]))
  const id = p.tracks[0].clips[0].id
  const cut = m.splitClips(p, new Set([id]), 3)
  assert.equal(cut.tracks[0].clips.length, 2)
  const held = rows(cut).filter((r) => r[3] === 62)
  assert.deepEqual(held.map((r) => r.slice(0, 2)), [[1, 3], [3, 5]])
  assert.deepEqual(rows(cut).filter((r) => r[3] === 255).map((r) => r.slice(0, 2)), [[1, 3], [3, 5]])
  assert.equal(m.splitClips(p, new Set([id]), 8), p, 'nothing to cut at the edge')
})

test('a repeated key ends its earlier note, even across clips', () => {
  const p = song(m.newClip(0, 4, 'x', [note(0, 3, 60), note(1, 1, 60), note(1, 2, 62)], [{ start: 0, end: 3 }]), m.newClip(1, 4, 'y', [note(1, 1, 62)], [{ start: 0, end: 1 }]))
  assert.deepEqual(rows(p).map((r) => r.slice(0, 2).concat(r[3])), [[0, 1, 60], [0, 1, 255], [1, 2, 60], [1, 2, 62], [1, 3, 255], [2, 3, 62]])
})

test('moving stops at the edges and keeps clips together', () => {
  let p = song(m.newClip(1, 4, 'a'), m.newClip(6, 4, 'b'))
  p = m.addTrack(p, m.newTrack(p.tracks, 'Cello'))
  const ids = new Set(p.tracks[0].clips.map((c) => c.id))
  const moved = m.moveClips(p, ids, -5, 9)
  assert.deepEqual(moved.tracks.map((t) => t.clips.map((c) => c.start)), [[], [0, 5]])
  const [twice, made] = m.duplicateClips(p, ids)
  assert.deepEqual(twice.tracks[0].clips.map((c) => c.start), [1, 6, 10, 15])
  assert.equal(made.size, 2)
})

test('recording extends its clip, overdubs and makes new clips', () => {
  let p = m.newProject(), clip = null
  const { id } = p.tracks[0]
  const play = (start, length) => { [p, clip] = m.recordInto(p, id, clip, { note: { start, length, pitch: 60, velocity: 0.5 } }) }
  play(5, 1); play(9, 2.5)
  assert.deepEqual(p.tracks[0].clips.map((c) => [c.start, c.length, c.notes.length]), [[4, 8, 2]])
  clip = null
  play(6, 1) // over the top
  assert.equal(p.tracks[0].clips.length, 1)
  clip = null
  play(20, 1)
  assert.deepEqual(p.tracks[0].clips.map((c) => c.start), [4, 20])
  assert.deepEqual(rows(p).map((r) => r[0]), [5, 6, 9, 20])
})

test('undo and redo, with drags as one step', () => {
  const store = new Store()
  const first = store.project
  const name = (n) => (p) => ({ ...p, name: n })
  store.edit(name('a'), 'drag 1'); store.edit(name('b'), 'drag 1'); store.edit(name('c'), 'drag 2')
  store.endGesture()
  store.edit(name('d'), 'drag 2')
  store.edit((p) => p)
  store.undo(); assert.equal(store.project.name, 'c')
  store.undo(); assert.equal(store.project.name, 'b')
  store.undo(); assert.equal(store.project, first)
  store.undo(); assert.equal(store.project, first)
  store.redo(); assert.equal(store.project.name, 'b')
  store.edit(name('e')); assert.equal(store.canRedo, false)
})

/** Remembers what the engine would, so two ways of getting there can be compared. */
const fakeEngine = () => {
  const s = { tracks: {}, params: {}, song: null }
  return {
    s,
    setTrack(slot, instrument) {
      const settings = Object.fromEntries(INSTRUMENTS[instrument].controls.map((c) => [c.slot, c.initial]))
      s.tracks[slot] = { strip: s.tracks[slot]?.strip ?? [1, 0, 0, 0, 0.3, 0, 0, 0, 0, 0], instrument, settings }
    },
    removeTrack(slot) { assert.ok(s.tracks[slot]); delete s.tracks[slot] },
    setSetting(slot, k, v) { s.tracks[slot].settings[k] = v },
    setStrip(slot, k, v) { s.tracks[slot].strip[k] = v },
    setParam(k, v) { s.params[k] = v },
    setSong(notes) { s.song = [...notes] },
  }
}

test('after 3000 random edits and undos the engine always matches the song', () => {
  let seed = 7
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n) }
  const store = new Store()
  const engine = fakeEngine()
  let last = null
  const sync = () => { syncProject(engine, last, store.project); last = store.project }
  sync()
  store.subscribe(sync)
  const anyTrack = (p) => p.tracks[random(p.tracks.length)]
  const someClips = (p) => new Set(p.tracks.flatMap((t) => t.clips).filter(() => random(3) === 0).map((c) => c.id))
  const edits = [
    (p) => (p.tracks.length < 12 ? m.addTrack(p, m.newTrack(p.tracks, INSTRUMENTS[random(63)].name)) : p),
    (p) => (p.tracks.length > 1 ? { ...p, tracks: p.tracks.toSpliced(random(p.tracks.length), 1) } : p),
    (p) => ({ ...p, tracks: [...p.tracks.slice(1), p.tracks[0]] }),
    (p) => m.updateTrack(p, anyTrack(p).id, { instrument: INSTRUMENTS[random(63)].name }),
    (p) => { const t = anyTrack(p); const c = m.instrumentOf(t).controls[0]; return m.updateTrack(p, t.id, { settings: { ...t.settings, [t.instrument]: { [c.slot]: random(2) } } }) },
    (p) => m.updateTrack(p, anyTrack(p).id, { settings: {} }),
    (p) => m.updateTrack(p, anyTrack(p).id, { volume: random(10) / 5, mute: !random(2), solo: !random(2), pan: random(3) - 1, eq: [random(9), 0, random(9)] }),
    (p) => m.addClip(p, anyTrack(p).id, m.newClip(random(40), 1 + random(8), 'c', Array.from({ length: random(6) }, () => note(random(8), 1 + random(3), 40 + random(40))))),
    (p) => m.moveClips(p, someClips(p), random(9) - 4, random(3) - 1),
    (p) => m.splitClips(p, someClips(p), random(40)),
    (p) => m.duplicateClips(p, new Set([...someClips(p)].slice(0, 3)))[0],
    (p) => m.removeClips(p, someClips(p)),
    (p) => m.updateClips(p, someClips(p), (c) => m.trimStart(c, random(40))),
    (p) => m.updateClips(p, someClips(p), (c) => m.trimEnd(c, random(40))),
    (p) => ({ ...p, bpm: 60 + random(100), loop: { on: !random(2), start: random(8), end: 8 + random(8) } }),
  ]
  for (let i = 0; i < 3000; i++) {
    const what = random(20)
    if (what < edits.length) store.edit(edits[what])
    else if (what < 18) store.undo()
    else store.redo()
    const fresh = fakeEngine()
    syncProject(fresh, null, store.project)
    assert.deepEqual(engine.s, fresh.s, `after step ${i}`)
    const { tracks } = store.project
    assert.equal(new Set(tracks.map((t) => t.slot)).size, tracks.length)
    assert.ok(tracks.flatMap((t) => t.clips).every((c) => c.start >= 0 && c.offset >= 0 && c.length >= m.MIN_CLIP))
  }
})

const demo = (names = ['Grand piano', 'Cello', 'Drum kit']) => {
  const p = { ...m.newProject(), name: 'Für Elise', bpm: 71, beatsPerBar: 3, tracks: [] }
  for (const name of names) {
    const piece = clipFor(INSTRUMENTS.find((i) => i.name === name))
    p.tracks.push({ ...m.newTrack(p.tracks, name), clips: [m.newClip(3, piece.length, name, piece.notes.map((n) => ({ ...n, id: m.newId() })), piece.pedals)] })
  }
  return p
}

test('Für Elise lands on the grid with every note', () => {
  for (const i of INSTRUMENTS) {
    const piece = clipFor(i)
    assert.ok(piece.notes.length > 60, i.name)
    assert.ok(piece.notes.every((n) => n.length > 0 && Number.isInteger(n.start * 4) && n.start + n.length <= piece.length), i.name)
    assert.ok(piece.pedals.every((d) => d.end > d.start))
  }
  assert.deepEqual(clipFor(INSTRUMENTS[0]).notes.slice(0, 9).map((n) => [n.pitch, n.start]),
    [[76, 0], [75, 0.25], [76, 0.5], [75, 0.75], [76, 1], [71, 1.25], [74, 1.5], [72, 1.75], [69, 2]])
})

test('MIDI export and import give back the same song', () => {
  const p = demo()
  const { project: q, warnings } = readMidi(writeMidi(p).buffer, 'Copy')
  assert.deepEqual(warnings, [])
  near(q.bpm, 71, 0.01)
  assert.equal(q.beatsPerBar, 3)
  assert.deepEqual(q.tracks.map((t) => [t.name, t.instrument]), p.tracks.map((t) => [t.name, t.instrument]))
  const sorted = (x) => rows(x).sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[3] - b[3])
  const [a, b] = [sorted(p), sorted(q)]
  assert.equal(a.length, b.length)
  a.forEach((r, i) => { assert.deepEqual([b[i][2], b[i][3]], [r[2], r[3]]); near(b[i][0], r[0], 0.002); near(b[i][1], r[1], 0.004); if (r[3] < 255) near(b[i][4], r[4], 0.005) })
})

test('MIDI files written by other programs', () => {
  const file = (...chunks) => new Uint8Array(chunks.flat()).buffer
  const head = (format, tracks, ppq) => [77, 84, 104, 100, 0, 0, 0, 6, 0, format, 0, tracks, ppq >> 8, ppq & 255]
  const track = (...b) => [77, 84, 114, 107, 0, 0, 0, b.length, ...b]
  // One track, two channels, running status, velocity 0 as note-off, an unended note and a system message.
  const { project } = readMidi(file(head(0, 1, 96), track(
    0, 255, 88, 4, 6, 3, 24, 8, 0, 0xc0, 40, 0, 0xf0, 2, 1, 0xf7,
    0, 0x90, 60, 100, 0, 64, 100, 96, 60, 0, 0, 64, 0, 0, 0x99, 36, 127, 0x81, 0x40, 0x89, 36, 0, 0, 0x90, 67, 1, 0, 255, 47, 0)), 'x')
  assert.equal(project.beatsPerBar, 3)
  assert.deepEqual(project.tracks.map((t) => [t.instrument, t.clips[0].notes.map((n) => [n.pitch, n.start, n.length])]),
    [['Violin', [[60, 0, 1], [64, 0, 1], [67, 3, 0.25]]], ['Drum kit', [[36, 1, 2]]]])
  for (const bad of [new ArrayBuffer(0), new Uint8Array(50).buffer, file(head(1, 1, 96), track(0, 0x90, 60)), file(head(1, 0, 96))]) assert.throws(() => readMidi(bad, 'x'), /MIDI file/)
})

test('project files survive saving, and damaged ones are refused or repaired', () => {
  const p = demo()
  const q = m.readProject(JSON.parse(JSON.stringify(p)))
  assert.deepEqual(rows(q), rows(p))
  assert.equal(q.id, p.id)
  for (const bad of [null, 5, [], {}, { format: 'muzikify' }, { format: 'muzikify', version: 9, tracks: [] }]) assert.throws(() => m.readProject(bad))
  const odd = m.readProject({ format: 'muzikify', version: 1, bpm: 'fast', tracks: [{ instrument: 'Kazoo', volume: null, clips: [{ start: -4, notes: [{ pitch: 999 }] }] }] })
  assert.equal(odd.bpm, 120)
  assert.equal(odd.tracks[0].instrument, 'Grand piano')
  assert.equal(odd.tracks[0].clips[0].notes[0].pitch, 127)
})

const wasm = new WebAssembly.Module(fs.readFileSync(new URL('../public/engine.wasm', import.meta.url)))
const level = (x, from = 0, to = x.length) => { [from, to] = [Math.floor(from), Math.floor(to)]; let s = 0; for (let i = from; i < to; i++) s += x[i] ** 2; return Math.sqrt(s / (to - from)) }

test('export renders the song, its tail and its silence', () => {
  const p = demo()
  const began = performance.now()
  const { left, right } = renderSong(wasm, p, 48000)
  const seconds = left.length / 48000
  console.log(`  ${seconds.toFixed(1)} s of three tracks rendered in ${((performance.now() - began) / 1000).toFixed(1)} s`)
  const beat = 60 / 71
  assert.ok(seconds > m.songEnd(p) * beat && seconds < m.songEnd(p) * beat + 13)
  assert.ok(level(left, 0, 2.9 * beat * 48000) < 1e-5, 'silent before the clip')
  assert.ok(level(left, 3 * beat * 48000, 20 * beat * 48000) > 0.01)
  assert.ok(level(left, left.length - 4800) < 1e-3, 'ends in silence')
  assert.ok(left.every((v) => Math.abs(v) <= 1) && right.every((v) => Math.abs(v) <= 1))
  const again = renderSong(wasm, { ...p, loop: { on: true, start: 0, end: 4 } }, 48000)
  assert.deepEqual([again.left.length, level(again.left)], [left.length, level(left)], 'the loop does not affect export')

  const wav = writeWav(left, right, 48000)
  const view = new DataView(wav.buffer)
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)) + new TextDecoder().decode(wav.subarray(8, 16)), 'RIFFWAVEfmt ')
  assert.deepEqual([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true), view.getUint32(40, true)], [2, 48000, 24, left.length * 6])
  const i = 48000 * 6
  near((view.getUint8(44 + i * 6) | (view.getUint8(45 + i * 6) << 8) | (view.getInt8(46 + i * 6) << 16)) / 8388607, left[i], 1e-6)
})

for (const ballad of PIECES.slice(1)) test(`${ballad.name} plays on every instrument, in range, and ends quietly`, () => {
  for (const i of INSTRUMENTS) {
    const events = arrangeFor(i, ballad)
    assert.ok(events.every((e) => e.type === 'pedal' || i.drums || (e.note >= i.range[0] && e.note <= i.range[1])), i.name)
    const part = clipFor(i, ballad)
    assert.ok(part.notes.length > 60 && part.notes.every((n) => n.length > 0 && n.start >= 0 && n.start < part.length), i.name)
    const out = startEngine(i.id).play(events, 40)
    const peak = out.l.reduce((a, v) => Math.max(a, Math.abs(v)), 0)
    assert.ok(peak > 0.04 && peak < 0.9, `${i.name} peaks at ${peak}`)
    assert.ok(rms(out, out.l.length - 24000) < 0.003, `${i.name} keeps sounding`)
  }
})

for (const make of [bandSong, beyondOrchestra, breachOrchestra]) test(`${make().name} is in range, balanced and never clips`, () => {
  const p = make()
  for (const t of p.tracks) {
    const { range: [low, high], drums } = m.instrumentOf(t)
    for (const c of t.clips) {
      for (const n of c.notes) {
        assert.ok(drums ? drums.names[n.pitch] : n.pitch >= low && n.pitch <= high, `${t.name} ${c.name} plays ${n.pitch}`)
        assert.ok(n.start >= 0 && n.start < c.length)
        assert.ok(!c.notes.some((o) => o !== n && o.pitch === n.pitch && o.start >= n.start && o.start < n.start + n.length - 1e-6), `${t.name} ${c.name}: ${n.pitch} overlaps itself at ${n.start}`)
      }
    }
  }
  const second = 48000 * 60 / p.bpm
  const sections = [...new Map(p.tracks.flatMap((t) => t.clips).map((c) => [c.name, c])).values()].sort((a, b) => a.start - b.start)
  const levels = (x) => sections.map((c) => 20 * Math.log10(level(x, c.start * second, m.clipEnd(c) * second) + 1e-6))
  const show = (x) => levels(x).map((v) => (v > -70 ? v.toFixed(1) : '').padStart(9)).join('')
  console.log(`  ${''.padEnd(24)}${sections.map((c) => c.name.padStart(9)).join('')}`)
  for (const t of p.tracks) {
    const { left } = renderSong(wasm, { ...p, tracks: [t] }, 48000)
    console.log(`  ${t.name.padEnd(24)}${show(left)}`)
    for (const c of t.clips) assert.ok(level(left, c.start * second, m.clipEnd(c) * second) > 0.001, `${t.name} is lost in ${c.name}`)
  }
  const { left, right } = renderSong(wasm, p, 48000)
  const peak = [left, right].reduce((a, x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), a), 0)
  console.log(`  ${'together'.padEnd(24)}${show(left)}  peak ${peak.toFixed(2)}, ${(left.length / 48000).toFixed(0)} s`)
  assert.ok(peak < 0.95)
})

test('a 24-track song renders faster than real time', () => {
  const p = demo(INSTRUMENTS.filter((_, i) => i % 5 < 2).slice(0, 24).map((i) => i.name))
  const began = performance.now()
  const { left } = renderSong(wasm, p, 48000)
  const speed = left.length / 48 / (performance.now() - began)
  console.log(`  24 tracks at ${speed.toFixed(1)}× real time`)
  assert.ok(speed > 1.5)
})

console.log(failures ? `${failures} project checks failed` : 'All project checks passed')
process.exit(failures ? 1 : 0)
