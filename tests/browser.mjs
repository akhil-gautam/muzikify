// Plays the real app in headless Chrome and records what reaches the speakers.
// Every instrument must play all of Für Elise correctly. Run: npm run test:browser
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { arrangeFor, PIECES } from '../src/demo/pieces.ts'
import { INSTRUMENTS } from '../src/audio/instruments.ts'
import { readMidi, writeMidi } from '../src/project/midiFile.ts'
import { newClip, newProject, newTrack } from '../src/project/model.ts'

// These pages must not share songs with each other, or with the real library.
process.env.MUZIKIFY_API = 'off'
const { createServer } = await import('vite')

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PARALLEL = 5
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0

const server = await createServer({ server: { port: 5290 }, logLevel: 'error' })
await server.listen()
const url = server.resolvedUrls.local[0]

async function withPage(name, viewport, run) {
  const lines = []
  const check = (ok, text) => {
    if (!ok) failures++
    lines.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${text}`)
  }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio'] })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.setViewport(viewport)
    await page.evaluateOnNewDocument(() => {
      window.recorded = []
      window.keyLog = []
      // Notes as they are handed to the engine: [event 0, track, note, velocity].
      window.sent = []
      const set = Float32Array.prototype.set
      Float32Array.prototype.set = function (from, at) {
        if (Array.isArray(from) && from.length === 4 && from[0] === 0) window.sent.push([performance.now(), from[2]])
        return set.call(this, from, at)
      }
      const connect = AudioNode.prototype.connect
      AudioNode.prototype.connect = function (target, ...rest) {
        if (target instanceof AudioDestinationNode && !window.tap) {
          window.rate = target.context.sampleRate
          window.tap = target.context.createScriptProcessor(2048, 2, 1)
          window.tap.onaudioprocess = ({ inputBuffer: b }) => {
            const right = b.getChannelData(1)
            window.recorded.push(b.getChannelData(0).map((v, i) => v + right[i]))
          }
          connect.call(this, window.tap)
          connect.call(window.tap, target)
        }
        return connect.call(this, target, ...rest)
      }
      document.addEventListener('DOMContentLoaded', () => new MutationObserver((changes) => {
        for (const { target, oldValue } of changes) {
          const on = target.classList.contains('on')
          if (target.dataset?.note && on !== / on$/.test(oldValue ?? '')) window.keyLog.push([performance.now(), +target.dataset.note, on])
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true }))
      window.midi = { name: 'Test Keys', state: 'connected' }
      navigator.requestMIDIAccess = async () => ({ inputs: new Map([['1', window.midi]]) })
    })
    await page.goto(url)
    await page.waitForFunction(() => document.querySelector('.output .status')?.textContent.startsWith('Press'), { timeout: 15000 })
    const state = () => page.evaluate(() => ({
      voices: parseInt(document.querySelector('.output .status').textContent) || 0,
      on: [...document.querySelectorAll('.key.on')].map((k) => +k.dataset.note),
    }))
    await run(page, check, state)
    check(errors.length === 0, `no page errors ${errors.join('; ')}`)
  } catch (e) {
    check(false, e.stack)
  } finally {
    browser.process().kill('SIGKILL') // a normal close can hang while audio runs
  }
  console.log(lines.join('\n'))
}

const semitone = (n) => 440 * 2 ** ((n - 69) / 12)

const playsFurElise = (instrument) => () => withPage(instrument.name, { width: 1440, height: 800 }, async (page, check, state) => {
  await page.select('.instrument-choice', String(instrument.id))
  await page.click('.demo')
  await wait(2500)
  await page.waitForFunction(() => document.querySelector('.demo').textContent.includes('Play'), { timeout: 40000 })
  const { samples, rate, log, played } = await page.evaluate(() => ({
    samples: window.recorded.flatMap((b) => Array.from(b, (v) => Math.round(v * 1e5))), rate: window.rate, log: window.keyLog, played: window.sent,
  }))
  const x = samples.map((v) => v / 1e5)
  const planned = arrangeFor(instrument).filter((e) => e.type === 'on')
  const lit = log.filter((e) => e[2]).length
  check(lit >= planned.length * 0.95, `keys light up (${lit})`)
  check(played.map((e) => e[1]).join() === planned.map((e) => e.note).join(), `plays all ${planned.length} notes in order (${played.length})`)
  const late = Math.max(...played.map((e, i) => Math.abs(e[0] - played[0][0] - (planned[i]?.at - planned[0].at))))
  check(late < 40, `timing within ${late.toFixed(1)} ms`)

  const peak = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0)
  check(peak > 0.05 && peak < 2, `peak level ${peak.toFixed(2)}`)
  // Each pitch must be stronger than a quarter-tone either side of it.
  const start = x.findIndex((v) => Math.abs(v) > 0.003)
  const strength = (from, length, hz) => {
    let re = 0, im = 0
    for (let i = 0; i < length; i++) {
      const v = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length))
      re += v * Math.cos((2 * Math.PI * hz * i) / rate)
      im += v * Math.sin((2 * Math.PI * hz * i) / rate)
    }
    return Math.hypot(re, im)
  }
  const missed = planned.filter(({ at, note }) => {
    const from = start + Math.round(((at - planned[0].at) / 1000) * rate)
    const length = Math.round((note < 50 ? 0.42 : 0.19) * rate)
    const at_ = (shift) => strength(from, length, semitone(note + shift))
    return at_(0) < 1.2 * Math.max(at_(-0.5), at_(0.5))
  })
  if (!instrument.drums) check(missed.length <= planned.length * 0.1, `recorded pitch confirmed for ${planned.length - missed.length}/${planned.length} notes`)
  await wait(5000)
  const end = await state()
  check(end.on.length === 0 && end.voices === 0, 'silent afterwards')

  await page.click('.demo')
  await wait(1500)
  await page.click('.demo')
  await wait(5000)
  const stopped = await state()
  check(stopped.on.length === 0 && stopped.voices === 0, 'Stop button silences it')
})

const controls = () => withPage('controls', { width: 1440, height: 800 }, async (page, check, state) => {
  const midi = (...d) => page.evaluate((d) => window.midi.onmidimessage({ data: new Uint8Array(d) }), d)
  await page.select('.instrument-choice', '1')
  check(await page.$eval('.octaves span', (e) => e.textContent) === 'Octave 4', 'typing octave stays put when it fits')
  await page.keyboard.down('a')
  await wait(200)
  check((await state()).on.join() === '60', 'typing A plays C4')
  check(await page.$eval('.instrument-choice', (s) => s.value) === '1', 'typing does not change the instrument')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await wait(2500)
  let s = await state()
  check(!s.on.length && !s.voices, 'losing focus releases typed keys')
  await page.keyboard.up('a')
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Connect MIDI').click())
  await wait(200)
  await midi(0x90, 64, 100)
  await midi(0xb0, 64, 127)
  await midi(0x80, 64, 0)
  await wait(500)
  s = await state()
  check(!s.on.length && s.voices === 1, 'MIDI pedal holds a note')
  await midi(0xb0, 64, 0)
  await wait(2500)
  check((await state()).voices === 0, 'MIDI pedal up releases it')
  await page.click('.demo')
  for (const { id } of INSTRUMENTS.filter((i) => i.id % 7 === 0)) {
    await page.select('.instrument-choice', String(id))
    await wait(400)
  }
  check((await state()).voices > 0, 'switching instrument during the piece keeps it playing')
  await page.click('.demo')
  for (let i = 0; i < 100; i++) await page.keyboard.press('asdfghjk'[i % 8])
  await wait(3000)
  s = await state()
  check(!s.on.length && !s.voices, '100 rapid presses leave nothing stuck')
})

/** Picks instruments one after another, uses every control and plays each. */
const tour = (part, parts) => () => withPage(`tour ${part}/${parts}`, { width: 1440, height: 900 }, async (page, check) => {
  const mine = INSTRUMENTS.filter((i) => i.id % parts === part - 1)
  await page.keyboard.press('a') // starts audio
  const problems = []
  let controls = 0
  for (const instrument of mine) {
    const { name } = instrument
    await page.select('.instrument-choice', String(instrument.id))
    const shown = await page.$$eval('.setting > :first-child', (l) => l.map((e) => e.textContent))
    if (shown.join() !== instrument.controls.map((c) => c.label).join()) problems.push(`${name} shows ${shown}`)
    await page.keyboard.down('d')
    const note = await page.$eval('.key.on', (e) => +e.dataset.note).catch(() => -1)
    if (!instrument.drums && (note < instrument.range[0] || note > instrument.range[1])) problems.push(`${name}: typing plays ${note}, out of range`)
    await page.evaluate(() => { window.recorded.length = 0 })
    await wait(350)
    const peak = await page.evaluate(() => Math.max(0, ...window.recorded.map((b) => b.reduce((a, v) => Math.max(a, Math.abs(v)), 0))))
    if (!(peak > 0.01 && peak < 2)) problems.push(`${name}: level ${peak}`)
    await page.keyboard.up('d')
    for (const [i, control] of instrument.controls.entries()) {
      const setting = (await page.$$('.setting'))[i]
      const input = await setting.$('input')
      if (input) await input.focus().then(() => page.keyboard.press('End'))
      else await (await setting.$$('button')).at(-1).click()
      const reached = input ? await input.evaluate((e) => e.value === '1')
        : await setting.$$eval('button', (l) => l.at(-1).getAttribute('aria-pressed') === 'true')
      if (!reached) problems.push(`${name}: ${control.label} does not respond`)
      controls++
      await page.keyboard.press('d')
    }
    await page.click('.reset')
    if (!await page.$eval('.reset', (e) => e.disabled)) problems.push(`${name}: Reset does not restore the controls`)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    if (wide) problems.push(`${name}: panel overflows`)
  }
  check(!problems.length, `${mine.length} instruments sound and all ${controls} controls respond ${problems.join('; ')}`)
})

const touch = () => withPage('touch', { width: 800, height: 700, hasTouch: true }, async (page, check, state) => {
  const session = await page.createCDPSession()
  const points = await page.evaluate(() => [48, 52, 55].map((n, id) => {
    const r = document.querySelector(`[data-note="${n}"]`).getBoundingClientRect()
    return { id, x: r.x + r.width / 2, y: r.y + r.height * 0.85 }
  }))
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points })
  await wait(300)
  check((await state()).on.join() === '48,52,55', 'three-finger chord plays')
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await wait(2500)
  const s = await state()
  check(!s.on.length && !s.voices, 'lifting fingers releases it')
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits an 800 px window')
})

/** Makes a song the way a composer would: record, edit, mix, undo, reload, export. */
const studio = () => withPage('studio', { width: 1440, height: 900 }, async (page, check, state) => {
  const session = await page.createCDPSession()
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'muzikify-'))
  await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
  const saved = async (name) => {
    for (let i = 0; i < 200; i++) {
      const file = path.join(downloads, name)
      if (fs.existsSync(file) && fs.statSync(file).size && !fs.readdirSync(downloads).some((f) => f.endsWith('.crdownload'))) return fs.readFileSync(file)
      await wait(100)
    }
    throw new Error(`${name} was not downloaded: ${fs.readdirSync(downloads)}`)
  }
  const shot = (name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) })
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const combo = async (key, ...more) => {
    for (const k of [mod, ...more]) await page.keyboard.down(k)
    await page.keyboard.press(key)
    for (const k of [mod, ...more]) await page.keyboard.up(k)
  }
  const clips = () => page.$$eval('.clip', (l) => l.map((e) => ({
    row: +e.closest('[data-row]').dataset.row, left: Math.round(parseFloat(e.style.left) / 22 * 100) / 100, beats: Math.round((parseFloat(e.style.width) + 1) / 22 * 100) / 100,
  })))
  const box = (selector, i = 0) => page.$$eval(selector, (l, i) => { const r = l.at(i).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }, i)
  const dragBy = async (x, y, dx, dy, button = 'left') => {
    await page.mouse.move(x, y)
    await page.mouse.down({ button })
    for (let i = 1; i <= 5; i++) await page.mouse.move(x + dx * i / 5, y + dy * i / 5)
    await page.mouse.up({ button })
    await wait(60)
  }
  const file = async (item) => {
    await page.click('.menu button[title="File"]')
    await page.evaluate((item) => [...document.querySelectorAll('.menu-list button')].find((b) => b.textContent.startsWith(item)).click(), item)
  }
  const notes = async () => {
    await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Piano roll').click())
    await page.waitForSelector('canvas')
    return page.$eval('canvas', (c) => parseInt(c.getAttribute('aria-label').split(': ').at(-1)))
  }
  const loud = async (ms) => {
    await page.evaluate(() => { window.recorded.length = 0 })
    await wait(ms)
    return page.evaluate(() => Math.max(0, ...window.recorded.map((b) => b.reduce((a, v) => Math.max(a, Math.abs(v)), 0))))
  }

  // Record: a bar of count-in, then four quarter notes.
  await page.keyboard.press('r')
  await page.waitForFunction(() => document.querySelector('.bars').textContent.startsWith('−'), { polling: 5, timeout: 10000 })
  await page.waitForFunction(() => document.querySelector('.bars').textContent === '1.1', { polling: 5, timeout: 10000 })
  await wait(120) // the display runs slightly ahead of the sound
  for (const key of 'adgk') {
    await page.keyboard.down(key)
    await wait(250)
    await page.keyboard.up(key)
    await wait(230)
  }
  await shot('recording')
  await page.keyboard.press('Space')
  let c = await clips()
  check(c.length === 1 && c[0].left === 0, `recording makes a clip ${JSON.stringify(c)}`)
  check(await notes() === 4, 'with the four notes played')
  await wait(2500)
  check((await state()).voices === 0, 'nothing keeps sounding')
  await file('Export MIDI')
  const recorded = readMidi(new Uint8Array(await saved('Untitled song.mid')).buffer, 'x').project.tracks[0].clips[0]
  const pressed = (await page.evaluate(() => window.keyLog)).filter((k) => k[2]).map((k) => k[0])
  const off = recorded.notes.map((n, i) => n.start - ((pressed[i] - pressed[0]) / 1000) * 2)
  check(Math.max(...off) - Math.min(...off) < 0.04, `recorded in time, within ${((Math.max(...off) - Math.min(...off)) * 500).toFixed(0)} ms ${recorded.notes.map((n) => `${n.pitch}@${n.start.toFixed(2)}`)}`)

  // Playback.
  await page.keyboard.press('Space')
  const level = await loud(1200)
  await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Instrument').click())
  await page.waitForFunction(() => document.querySelector('.key.on'), { timeout: 3000 })
  check(level > 0.02, `playback is audible (${level.toFixed(2)}) and lights the keys`)
  await page.waitForFunction(() => document.querySelector('.play').getAttribute('aria-pressed') === 'false', { timeout: 10000 })
  check(true, 'stops by itself after the song')

  // Clips: move, trim, split, duplicate, delete, undo.
  const total = c[0].beats
  let r = await box('.clip')
  await dragBy(r.x + 30, r.y + 30, 88, 0)
  check((await clips())[0].left === 4, 'dragging moves a clip by a bar')
  await combo('z')
  check((await clips())[0].left === 0, 'and undoes in one step')
  await combo('z', 'Shift')
  await combo('z')
  await page.select('.arrangement .toolbar label select', '1')
  r = await box('.clip')
  await dragBy(r.x + r.w - 2, r.y + 30, -22, 0)
  check((await clips())[0].beats === total - 1, `dragging an edge trims it ${JSON.stringify(await clips())}`)
  await combo('z')
  const ruler = await box('.ticks')
  await page.mouse.click(ruler.x + 44, ruler.y + 10)
  r = await box('.clip')
  await page.mouse.click(r.x + 60, r.y + 30)
  await combo('e')
  check((await clips()).map((c) => c.beats).join() === `2,${total - 2}`, 'splits at the playhead')
  await combo('z')
  await page.mouse.click(r.x + 60, r.y + 30)
  await combo('d')
  check((await clips()).map((c) => c.left).join() === `0,${total}`, 'duplicates after itself')
  await page.keyboard.press('Delete')
  check((await clips()).length === 1, 'Delete removes the selected copy')

  // A second track, with a clip drawn by hand.
  await page.select('.add-track', 'Cello')
  await page.waitForFunction(() => document.querySelectorAll('.row[data-row]').length === 2)
  const lane = await box('.lane', 1)
  await page.mouse.click(lane.x + 100, lane.y + 30, { count: 2 })
  await wait(200)
  c = await clips()
  check(c.length === 2 && c[1].row === 1 && c[1].left === 4 && await notes() === 0, 'double-click makes an empty clip')
  const cv = await box('canvas')
  const KEYS = 52
  await dragBy(cv.x + KEYS + 5, cv.y + 60, 170, 0)
  await page.mouse.click(cv.x + KEYS + 200, cv.y + 90)
  await page.mouse.click(cv.x + KEYS + 300, cv.y + 60)
  check(await notes() === 3, 'draws notes')
  await page.mouse.click(cv.x + KEYS + 300, cv.y + 60, { button: 'right' })
  check(await notes() === 2, 'right-click deletes one')
  await combo('a')
  await combo('d')
  check(await notes() === 4, 'repeats the selection')
  await page.keyboard.press('ArrowUp')
  await dragBy(cv.x + KEYS + 2, cv.y + cv.h - 40, 200, 25)
  await page.click('.quantize')
  await shot('roll')
  for (let i = 0; i < 4; i++) await combo('z')
  check(await notes() === 2, 'undo goes back through all of it')

  // Mixer: soloing and faders are heard.
  await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Mixer').click())
  await page.waitForSelector('.mixer')
  check((await page.$$('.channel')).length === 3, 'the mixer has both tracks and the master')
  await page.click('.loop')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await wait(500)
  await shot('mixer')
  const both = await loud(1500)
  for (const b of await page.$$('.channel .mute')) await b.click()
  await wait(1200)
  const muted = await loud(500)
  check(both > 0.02 && muted < both / 20, `mute silences the tracks (${both.toFixed(3)} to ${muted.toFixed(4)})`)
  for (const b of await page.$$('.channel .mute')) await b.click()
  await page.keyboard.press('Space')
  const fader = await box('.master .fader input')
  await dragBy(fader.x + fader.w / 2, fader.y + fader.h * 0.3, 0, fader.h * 0.8)
  const master = await page.$eval('.master output', (o) => o.textContent)
  await combo('z')
  const back = await page.$eval('.master output', (o) => o.textContent)
  check(master === '−∞' && back === '−1.9', `fader drags (${master}) and undoes (${back})`)

  // Saved by itself, and still there after a reload.
  await page.click('.song-name')
  await page.keyboard.type('My song / no. 1')
  await page.keyboard.press('Enter')
  const before = await clips()
  await wait(900)
  await page.reload()
  await page.waitForSelector('.clip')
  check(JSON.stringify(await clips()) === JSON.stringify(before) && await page.$eval('.song-name', (e) => e.value) === 'My song / no. 1', 'survives a reload')
  await page.evaluate(() => { window.tap = null })
  await file('Export audio')
  const wav = await saved('My song no. 1.wav').catch(() => saved('My song   no. 1.wav'))
  check(wav.toString('latin1', 0, 4) === 'RIFF' && wav.length > 48000 * 6, `exports ${(wav.length / 288000).toFixed(1)} s of audio`)
  await file('Save project')
  await wait(500)
  const project = fs.readdirSync(downloads).find((f) => f.endsWith('.muzikify'))
  await file('New song')
  await page.waitForFunction(() => !document.querySelector('.clip'))
  await page.click('.menu button[title="File"]')
  await wait(300)
  await shot('file')
  await page.keyboard.press('Escape')
  const [chooser] = await Promise.all([page.waitForFileChooser(), file('Open project')])
  await chooser.accept([path.join(downloads, project)])
  await page.waitForSelector('.clip')
  check(JSON.stringify(await clips()) === JSON.stringify(before), 'opens a project file')

  // The demo piece as editable notes, and other people's broken files.
  await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Instrument').click())
  await page.click('.add-demo')
  await shot('instrument')
  check((await clips()).length === before.length + 1 && await notes() > 80, 'Für Elise goes into the song')
  await shot('fur-elise')
  fs.writeFileSync(path.join(downloads, 'bad.mid'), 'nonsense')
  const [again] = await Promise.all([page.waitForFileChooser(), file('Open project')])
  await again.accept([path.join(downloads, 'bad.mid')])
  await page.waitForSelector('.error')
  check((await page.$eval('.error', (e) => e.textContent)).includes('not a valid MIDI file'), 'a broken file is explained')
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), 'the page fits the window')
  fs.rmSync(downloads, { recursive: true })
})

/** Records in layers over a loop, then opens a big song from a MIDI file in a small window. */
const layers = () => withPage('layers', { width: 1024, height: 700 }, async (page, check, state) => {
  const tab = (name) => page.evaluate((name) => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === name).click(), name)
  const count = () => page.$eval('canvas', (c) => parseInt(c.getAttribute('aria-label').split(': ').at(-1)))
  const strip = await page.$eval('.loop-strip', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + 5 } })
  await page.mouse.move(strip.x + 250, strip.y)
  // The loop starts as bars 1 to 4. Pull its end back to the first bar.
  await page.mouse.move(strip.x + 352, strip.y)
  await page.mouse.down()
  await page.mouse.move(strip.x + 200, strip.y)
  await page.mouse.move(strip.x + 90, strip.y)
  await page.mouse.up()
  check(await page.$eval('.loop-range.on', (e) => e.style.width) === '88px', 'dragging the loop end sets the loop')
  await page.click('.count-in')
  await page.keyboard.press('r')
  const at = (text) => page.waitForFunction((t) => document.querySelector('.bars').textContent === t, { polling: 5, timeout: 5000 }, text)
  await at('1.2')
  await page.keyboard.press('g', { delay: 200 })
  await at('1.4')
  await page.keyboard.down('k') // held over the end of the loop
  await at('1.2')
  await page.keyboard.up('k')
  await at('1.3')
  await page.keyboard.press('d', { delay: 200 })
  await tab('Piano roll')
  await at('1.4')
  await at('1.1')
  // The layers from earlier passes play back while still recording.
  await page.evaluate(() => { window.recorded.length = 0 })
  await wait(1900)
  const heard = await page.evaluate(() => Math.max(0, ...window.recorded.map((b) => b.reduce((a, v) => Math.max(a, Math.abs(v)), 0))))
  await page.keyboard.press('Space')
  const clips = await page.$$eval('.clip', (l) => l.map((e) => e.style.width))
  check(clips.join() === '87px' && await count() === 3, `three passes layer into one clip (${clips}, ${await count()} notes)`)
  check(heard > 0.02, `earlier layers are heard (${heard.toFixed(2)})`)
  await wait(2500)
  check((await state()).voices === 0, 'nothing keeps sounding')
  // Starting partway through the loop still records the next time round.
  const ruler = await page.$eval('.ticks', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + 10 } })
  await page.keyboard.down('Alt')
  await page.mouse.click(ruler.x + 66, ruler.y)
  await page.keyboard.up('Alt')
  await page.keyboard.press('r')
  await at('1.4')
  await at('1.2')
  await page.keyboard.press('f', { delay: 100 })
  await page.keyboard.press('Space')
  check(await count() === 4, 'records after wrapping round from the middle of the loop')
  await page.click('.undo')
  await page.click('.undo')
  check((await page.$$('.clip')).length === 0, 'one undo removes the take')
  await page.click('.redo')

  // Twelve tracks, eight minutes, twelve thousand notes.
  const project = { ...newProject(), name: 'Big', bpm: 100, tracks: [] }
  for (let t = 0; t < 12; t++) {
    const track = newTrack(project.tracks, INSTRUMENTS[(t * 5) % 63].name)
    const [low, high] = INSTRUMENTS[(t * 5) % 63].range
    track.clips = [newClip(0, 800, track.name, Array.from({ length: 1000 }, (_, i) => ({ id: `${t} ${i}`, start: i * 0.8, length: 0.7, pitch: low + ((i * 7) % (high - low)), velocity: 0.5 })))]
    project.tracks.push(track)
  }
  const file = path.join(os.tmpdir(), `muzikify-${process.pid}.mid`)
  fs.writeFileSync(file, writeMidi(project))
  await page.click('.menu button[title="File"]')
  const [chooser] = await Promise.all([page.waitForFileChooser(),
    page.evaluate(() => [...document.querySelectorAll('.menu-list button')].find((b) => b.textContent.startsWith('Open project')).click())])
  await chooser.accept([file])
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 12, { timeout: 10000 })
  fs.rmSync(file)
  check(await page.$eval('.bpm', (e) => e.value) === '100', 'opens a big MIDI file')
  await tab('Mixer')
  await page.keyboard.press('Space')
  await wait(1500)
  // Frames per second while playing, and drop-outs in the sound.
  const fps = await page.evaluate(() => new Promise((done) => {
    let n = 0
    const start = performance.now()
    const tick = () => (performance.now() - start > 1500 ? done(n / 1.5) : (n++, requestAnimationFrame(tick)))
    tick()
  }))
  check(fps > 30, `stays smooth with 12 tracks playing (${fps.toFixed(0)} frames a second)`)
  await page.evaluate(() => { window.recorded.length = 0 })
  await wait(1500)
  const gaps = await page.evaluate(() => {
    const x = window.recorded.flatMap((b) => Array.from(b))
    let run = 0, worst = 0
    for (const v of x) { run = v === 0 ? run + 1 : 0; worst = Math.max(worst, run) }
    return worst
  })
  check(gaps < 64, `no gaps in the sound (${gaps} silent samples)`)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'big.png') })
  await page.keyboard.press('Space')
  for (const width of [1024, 800]) {
    await page.setViewport({ width, height: 700 })
    for (const name of ['Mixer', 'Instrument', 'Piano roll']) {
      await tab(name)
      await wait(100)
      const wide = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight])
      check(wide[0] <= 0 && wide[1] <= 0, `${name} fits a ${width} px window ${wide}`)
    }
  }
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'small.png') })
})

/** The ballad: alone on an instrument, on a track, and with the whole band. */
const band = () => withPage('band', { width: 1440, height: 900 }, async (page, check, state) => {
  const loudest = () => page.evaluate(() => Math.max(0, ...window.recorded.splice(0).map((b) => b.reduce((a, v) => Math.max(a, Math.abs(v)), 0))))
  await page.select('.piece', PIECES[1].name)
  await page.select('.instrument-choice', '4')
  await page.click('.demo')
  await wait(3000)
  const planned = arrangeFor(INSTRUMENTS[4], PIECES[1]).filter((e) => e.type === 'on').map((e) => e.note)
  const sent = await page.evaluate(() => window.sent.map((s) => s[1]))
  check(sent.length > 8 && sent.join() === planned.slice(0, sent.length).join() && await loudest() > 0.02, `the cello plays the ballad (${sent.length} notes so far)`)
  await page.click('.demo')
  await page.click('.add-demo')
  check(await page.$eval('.bpm', (e) => e.value) === '56' && (await page.$$('.clip')).length === 1, 'goes onto a track at its own tempo')
  await page.click('.band')
  await page.waitForFunction(() => document.querySelectorAll('[data-row]').length === 9)
  await page.keyboard.press('Space')
  await wait(1000)
  await loudest()
  await wait(9000)
  const level = await loudest()
  check(level > 0.05 && level < 2, // both channels added
    `the band plays (${level.toFixed(2)})`)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'band.png') })
  await page.select('.instrument-choice', '2')
  await wait(500)
  check(await page.$eval('.play', (e) => e.getAttribute('aria-pressed')) === 'true', 'changing an instrument keeps it playing')
  await page.keyboard.press('Space')
  await wait(5000)
  check((await state()).voices === 0, 'stops cleanly')

  const heard = () => page.evaluate(() => {
    let run = 0, gaps = 0, climax = 0
    for (const block of window.recorded) for (const v of block) { run = v === 0 ? run + 1 : 0; gaps = Math.max(gaps, run); climax = Math.max(climax, Math.abs(v)) }
    return { gaps, climax }
  })

  // The orchestra, from the bar before its climax: the most the engine is asked to do.
  await page.select('.piece', PIECES[2].name)
  await page.click('.band')
  await page.waitForFunction(() => document.querySelectorAll('[data-row]').length === 18)
  const x = await page.$eval('.ticks', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + 23 * 88, y: r.y + 10 } })
  for (let i = 0; i < 3; i++) { await page.click('.arrangement .toolbar [aria-label="Zoom out"]'); await wait(50) }
  const px = await page.$eval('.arrange', (e) => +e.dataset.px)
  await page.mouse.click(x.x - 23 * 88 + 23 * 4 * px, x.y)
  await page.keyboard.press('Space')
  await wait(5000)
  check((await page.$eval('.bars', (e) => e.textContent)).startsWith('25.'), 'the orchestra reaches its climax')
  await loudest()
  await wait(4000)
  const { gaps, climax } = await heard()
  check(gaps < 64 && climax > 0.1 && climax < 2, `18 instruments play without gaps (${gaps} silent samples, level ${climax.toFixed(2)})`)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'orchestra.png') })

  // The battle score, in the thick of the fight: fast notes on 19 tracks at once.
  await page.select('.piece', PIECES[3].name)
  await page.click('.band')
  await page.waitForFunction(() => document.querySelectorAll('[data-row]').length === 19)
  await page.mouse.click(x.x - 23 * 88 + 26 * 4 * px, x.y)
  await page.keyboard.press('Space')
  await wait(1500)
  await loudest()
  await wait(4000)
  const fight = await heard()
  check(fight.gaps < 64 && fight.climax > 0.1 && fight.climax < 2, `the battle plays on 19 tracks without gaps (${fight.gaps} silent samples, level ${fight.climax.toFixed(2)})`)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'battle.png') })
  await page.keyboard.press('Space')
})

// tests/sound.mjs plays the piece on all instruments. Here, one of each family
// plays it through the real app, and the tour visits the rest.
// `npm run test:browser -- Cello` plays the piece on one instrument only, and
// `npm run test:browser -- studio` checks just the recording and editing.
const only = process.argv[2]
const FAMILY_SAMPLE = ['Grand piano', 'Classical guitar', 'Violin', 'Sitar', 'Trumpet', 'Tonewheel organ', 'Vibraphone', 'Drum kit', 'Choir']
const jobs = only === 'studio' ? [studio, layers, band] : [
  ...INSTRUMENTS.filter((i) => (only ? i.name === only : FAMILY_SAMPLE.includes(i.name))).map(playsFurElise),
  ...(only ? [] : [tour(1, 3), tour(2, 3), tour(3, 3)]),
  controls, touch, studio, layers, band,
]
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (jobs.length) await jobs.shift()()
}))
await server.close()
console.log(failures ? `${failures} checks failed` : 'All browser checks passed')
process.exit(failures ? 1 : 0)
