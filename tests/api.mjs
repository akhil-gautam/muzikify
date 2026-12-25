// Drives Muzikify from outside: over HTTP and MCP, with no browser and then on
// the song open in a real tab. Every command must be used at least once.
// Run: npm run test:api
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import puppeteer from 'puppeteer-core'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'muzikify-api-'))
process.env.MUZIKIFY_HOME = home
const { createServer } = await import('vite')
const { COMMANDS } = await import('../src/api/index.ts')

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const test = async (name, run) => {
  try { await run(); console.log(`PASS ${name}`) } catch (e) { failures++; console.log(`FAIL ${name}\n${e.stack}`) }
}

const server = await createServer({ server: { port: 5291 }, logLevel: 'error' })
await server.listen()
const url = server.resolvedUrls.local[0].replace(/\/$/, '')

const used = new Set()
const post = (name, input) => fetch(`${url}/api/commands/${name}`, { method: 'POST', body: input && JSON.stringify(input) })
const call = async (name, input) => {
  const response = await post(name, input)
  const type = response.headers.get('content-type')
  if (!response.ok) throw new Error((await response.json()).error)
  used.add(name)
  return COMMANDS[name].file === 'out' ? { type, bytes: Buffer.from(await response.arrayBuffer()), name: response.headers.get('content-disposition') } : response.json()
}
const fails = (name, input, message) => assert.rejects(call(name, input), message)
const connect = async (transport) => {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(transport)
  const tool = async (name, args = {}) => {
    const { content, isError } = await client.callTool({ name, arguments: args })
    if (isError) throw new Error(content[0].text)
    used.add(name)
    return JSON.parse(content[0].text)
  }
  return { client, tool }
}
const C = [0, 1, 2, 3].map((i) => ({ start: i, length: 1, pitch: 60 + i }))

await test('the API describes every command', async () => {
  const { commands } = await (await fetch(`${url}/api`)).json()
  assert.deepEqual(commands.map((c) => c.name), Object.keys(COMMANDS))
  assert.ok(commands.every((c) => c.description && c.input.type === 'object'))
  const openapi = await (await fetch(`${url}/api/openapi.json`)).json()
  assert.equal(Object.keys(openapi.paths).length, commands.length)
})

await test('other websites and other hosts are refused', async () => {
  const status = (headers) => new Promise((resolve) => http.request(`${url}/api/commands/get_song`, { method: 'POST', headers }, (r) => { r.resume(); resolve(r.statusCode) }).end())
  assert.equal(await status({}), 200)
  assert.equal(await status({ origin: url }), 200)
  assert.equal(await status({ origin: 'https://evil.example' }), 403)
  assert.equal(await status({ origin: 'http://localhost:9999' }), 403)
  assert.equal(await status({ host: 'evil.example' }), 403)
  assert.equal(await status({ 'sec-fetch-site': 'cross-site' }), 403)
  assert.equal((await fetch(`${url}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403)
})

await test('without a tab: writes, mixes and exports a song', async () => {
  await call('update_song', { name: 'Headless', bpm: 240 })
  const { trackId } = await call('add_track', { instrument: 'Cello' })
  const { clipId, length } = await call('add_clip', { trackId, notes: C.map((n) => ({ ...n, pitch: n.pitch - 12 })) })
  assert.equal(length, 4)
  await call('update_track', { trackId, volume: 0.5, eq: { high: 3 } })
  const song = await call('get_song')
  assert.deepEqual([song.name, song.tracks[1].volume, song.tracks[1].eq], ['Headless', 0.5, { low: 0, mid: 0, high: 3 }])
  assert.equal((await call('get_clip', { clipId })).notes.length, 4)
  const wav = await call('export_audio', { sampleRate: 44100 })
  assert.equal(wav.bytes.toString('latin1', 0, 4), 'RIFF')
  let peak = 0
  for (let i = 44; i < wav.bytes.length; i += 3) peak = Math.max(peak, Math.abs(wav.bytes.readIntLE(i, 3)))
  assert.ok(peak > 80000, `peak ${peak}`)
  await fails('play', {}, /open in a browser/)
  await fails('press_key', { pitch: 60 }, /open in a browser/)
})

await test('mistakes are explained', async () => {
  await fails('update_song', { bpm: 9999 }, /bpm/)
  await fails('update_song', { tempo: 90 }, /tempo/)
  await fails('delete_track', { trackId: 'nope' }, /no track "nope"/)
  await fails('add_track', { instrument: 'Kazoo' }, /instrument/)
  await fails('set_loop', { start: 8, end: 4 }, /end after/)
  await fails('set_instrument_controls', { controls: { Wobble: 1 } }, /has no control "Wobble"/)
  assert.equal((await post('no_such_thing')).status, 404)
  assert.equal((await post('toString')).status, 404)
  assert.equal((await fetch(`${url}/api/commands/get_song`, { method: 'POST', body: '{' })).status, 400)
})

await test('MCP over HTTP has every command as a tool, and files go by path', async () => {
  const { client, tool } = await connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)))
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(COMMANDS).sort())
  assert.equal((await tool('get_song')).name, 'Headless')
  const midi = await tool('export_midi')
  assert.equal(midi.path, path.join(home, 'exports', 'Headless.mid'))
  assert.equal((await tool('export_midi')).path, path.join(home, 'exports', 'Headless 2.mid'))
  await assert.rejects(tool('export_midi', { saveTo: midi.path }), /already exists/)
  await assert.rejects(tool('export_midi', { saveTo: path.join(home, 'x.txt') }), /must end in .mid/)
  await assert.rejects(tool('open_file', { path: '/etc/hosts' }), /Only .muzikify/)
  const opened = await tool('open_file', { path: midi.path })
  assert.equal(opened.tracks, 1)
  await assert.rejects(tool('trim_clip', { clipId: 'nope' }), /no clip "nope"/)
  const saved = (await tool('list_songs')).find((s) => s.name === 'Headless' && s.id !== opened.songId)
  await tool('open_song', { songId: saved.id })
  assert.equal((await tool('get_song')).tracks.length, 2)
  await client.close()
})

const stdio = (env = {}) => connect(new StdioClientTransport({
  command: process.execPath, args: ['--no-warnings', 'server/stdio.ts'], env: { ...process.env, MUZIKIFY_HOME: home, ...env }, stderr: 'inherit',
}))
await test('MCP over stdio works on the running app, and by itself', async () => {
  const one = await stdio()
  await one.tool('update_song', { bpm: 200 })
  assert.equal((await call('get_song')).bpm, 200)
  assert.ok(fs.existsSync((await one.tool('export_project')).path))
  await one.client.close()
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'muzikify-alone-'))
  const two = await stdio({ MUZIKIFY_HOME: alone })
  await two.tool('add_clip', { notes: C })
  const { path: wav } = await two.tool('export_audio', { saveTo: alone })
  assert.ok(wav.startsWith(alone) && fs.statSync(wav).size > 48000)
  await two.client.close()
  // Another process carries on where that one stopped.
  const three = await stdio({ MUZIKIFY_HOME: alone })
  assert.equal((await three.tool('get_song')).tracks[0].clips[0].notes, 4)
  await three.client.close()
  fs.rmSync(alone, { recursive: true })
})

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--autoplay-policy=document-user-activation-required'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
await page.setViewport({ width: 1440, height: 900 })
await page.evaluateOnNewDocument(() => {
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([['1', { name: 'Test Keys', state: 'connected' }]]) })
})
const open = async () => {
  await page.goto(url)
  await page.waitForSelector('.track-header')
  for (let i = 0; i < 100 && !(await call('get_status')).sound; i++) await wait(50)
}
const until = async (what, check) => {
  for (let i = 0; i < 100; i++) { if (await check()) return; await wait(50) }
  throw new Error(`Never happened: ${what}`)
}

await test('sound waits for a click in the tab, and says so', async () => {
  // Nothing may be looked up in the page first: to Chrome, that counts as a click.
  await page.goto(url)
  await until('the tab connects', async () => (await call('get_status')).sound)
  assert.equal((await call('get_status')).sound.audio, 'suspended')
  await fails('play', {}, /until someone clicks/)
})

await test('a tab opens with the song written while there was none', async () => {
  await open()
  assert.equal(await page.$eval('.song-name', (e) => e.value), 'Headless')
  assert.equal((await page.$$('.clip')).length, 1)
})

await test('commands work on the open tab, and its screen follows', async () => {
  await page.click('h1')
  await call('new_song')
  await until('an empty song', async () => !(await page.$('.clip')))
  const { trackId } = await call('add_track', { instrument: 'Violin', name: 'Lead' })
  assert.deepEqual(await page.$$eval('.track-name', (l) => l.map((e) => e.value)), ['Grand piano', 'Lead'])
  assert.deepEqual((await call('set_instrument_controls', { controls: { vibrato: 0.9, Technique: 'plucked' } })).controls.Technique, 'Plucked')
  await call('reset_instrument_controls')
  assert.equal((await call('set_instrument', { trackId, instrument: 'Flute' })).controls.Technique, 'Normal')
  assert.equal((await call('list_instruments', { name: 'Flute' }))[0].controls[0].options[1], 'Flutter-tongue')

  const { clipId } = await call('add_clip', { trackId, start: 4, notes: C })
  await call('set_view', { tab: 'roll', tool: 'select', grid: 0.5 })
  const canvas = () => page.$eval('canvas', (c) => c.getAttribute('aria-label'))
  await page.waitForSelector('canvas')
  assert.match(await canvas(), /4 notes/)
  const { noteIds } = await call('add_notes', { notes: [{ start: 4.1, length: 0.5, pitch: 70 }] })
  await until('the roll shows the new note', async () => /5 notes/.test(await canvas()))
  await call('quantize_notes', { noteIds, grid: 0.5 })
  await call('move_notes', { beats: 1, semitones: 2 })
  await call('update_notes', { notes: [{ id: noteIds[0], velocity: 1 }] })
  let clip = await call('get_clip', { clipId })
  assert.deepEqual(clip.notes[4], { id: noteIds[0], start: 5, length: 0.5, pitch: 72, velocity: 1 })
  assert.equal(clip.length, 8, 'the clip grew')
  await call('duplicate_notes')
  await call('copy_notes')
  await call('paste_notes', { at: 4 })
  await call('cut_notes')
  await call('select', { noteIds })
  assert.match(await page.$eval('.roll-status', (e) => e.textContent), /1 selected/)
  await call('delete_notes')
  clip = await call('get_clip', { clipId })
  assert.equal(clip.notes.length, 5)

  // What is selected by hand is what commands act on.
  await page.click('.clip')
  assert.deepEqual((await call('get_song')).view.clipIds, [clipId])
  await call('split_clips', { at: 6 })
  const starts = async () => (await call('get_song')).tracks.map((t) => t.clips.map((c) => c.start))
  assert.deepEqual(await starts(), [[], [4, 6]])
  await call('move_clips', { clipIds: [clipId], beats: -4, tracks: -1 })
  assert.deepEqual(await starts(), [[0], [6]])
  await call('trim_clip', { clipId, start: 1 })
  await call('duplicate_clips', { clipIds: [clipId] })
  assert.deepEqual(await starts(), [[1, 2], [6]])
  await call('copy_clips')
  await call('paste_clips', { at: 20 })
  await call('cut_clips')
  await call('delete_clips', { clipIds: [clipId] })
  assert.deepEqual(await starts(), [[2], [6]])
  await call('undo')
  await call('redo')
  assert.deepEqual(await starts(), [[2], [6]])
  await call('duplicate_track', { trackId })
  await call('move_track', { by: -2 })
  assert.deepEqual((await call('get_song')).tracks.map((t) => t.name), ['Lead copy', 'Grand piano', 'Lead'])
  await call('delete_track')
  assert.equal((await page.$$('.track-header')).length, 2)
})

await test('playing, recording and sound work from outside', async () => {
  await call('new_song')
  assert.equal((await call('add_piece', { piece: 'Für Elise' })).start, 0)
  await call('set_loop', { on: true, start: 0, end: 4 })
  await call('seek', { beat: 2 })
  assert.equal((await call('get_status')).beat, 2)
  await call('play', { from: 0 })
  await wait(900)
  const status = await call('get_status')
  assert.ok(status.playing && status.beat > 0 && status.sound.voices > 0, JSON.stringify(status))
  await call('stop')
  await call('set_loop', { on: false })

  await call('new_song')
  await call('set_metronome', { on: false, countIn: false })
  await call('record')
  await call('set_sustain', { down: true })
  await call('press_key', { pitch: 64, seconds: 0.2 })
  await wait(300)
  await call('press_key', { pitch: 67 })
  assert.deepEqual((await call('get_status')).keys, [67])
  await call('set_view', { tab: 'instrument' })
  await page.waitForSelector('.key.on[data-note="67"]')
  await call('release_key', { pitch: 67 })
  await call('set_sustain', { down: false })
  await call('stop')
  const clip = await call('get_clip')
  assert.deepEqual([clip.notes.map((n) => n.pitch), clip.pedals.length], [[64, 67], 1])

  assert.equal((await call('list_pieces')).length, 4)
  await call('play_piece', { piece: 'The Breach (battle)' })
  await wait(500)
  assert.equal((await call('get_status')).piecePlaying, 'The Breach (battle)')
  await call('stop_piece')
  assert.equal((await call('get_status')).piecePlaying, null)
  assert.deepEqual(await call('connect_midi'), { devices: ['Test Keys'] })
})

await test('files, demo songs and notices work on the tab', async () => {
  await call('open_demo_song', { piece: 'Last Light (soul ballad)' })
  assert.equal((await call('get_song')).tracks.length, 9)
  const file = await call('export_project')
  await call('new_song')
  await call('open_file', { name: 'x.muzikify', data: file.bytes.toString('base64') })
  assert.equal((await page.$$('.track-header')).length, 9)
  await call('delete_clips', { clipIds: (await call('get_song')).tracks.flatMap((t) => t.clips.filter((c) => c.start > 0).map((c) => c.id)) })
  const wav = await call('export_audio')
  assert.ok(wav.type === 'audio/wav' && wav.bytes.length > 288000, 'the audio comes back from the tab')
  await fails('open_file', { name: 'bad.mid', data: Buffer.from('nonsense').toString('base64') }, /not a valid MIDI file/)
  await call('dismiss_notice')
})

await test('when the tab closes, its song carries on without it, and comes back', async () => {
  await call('update_song', { name: 'Handed over' })
  const firstClip = (song) => song.tracks.flatMap((t) => t.clips)[0].id
  const id = firstClip(await call('get_song'))
  await until('the song reaches the server', async () => fs.readdirSync(path.join(home, 'songs')).some((f) => fs.readFileSync(path.join(home, 'songs', f), 'utf8').includes('"name":"Handed over"')))
  await page.goto('about:blank')
  await until('the tab is gone', async () => !(await call('get_status')).sound)
  const song = await call('get_song')
  assert.deepEqual([song.name, firstClip(song)], ['Handed over', id], 'ids stay the same')
  await call('update_song', { bpm: 77 })
  await open()
  assert.equal(await page.$eval('.bpm', (e) => e.value), '77')
  assert.equal(firstClip(await call('get_song')), id)
})

await test('every command was used, with no page errors', async () => {
  assert.deepEqual(Object.keys(COMMANDS).filter((name) => !used.has(name)), [])
  assert.deepEqual(errors, [])
})

browser.process().kill('SIGKILL')
await server.close()
fs.rmSync(home, { recursive: true })
console.log(failures ? `${failures} API checks failed` : 'All API checks passed')
process.exit(failures ? 1 : 0)
