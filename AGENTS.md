# Muzikify: what has been built

A music studio in the browser, for composers and music studios. All sound is synthesized live by a Rust engine; there are no samples. This describes the state on 25 December 2026. How to run it and connect to the API is in [README.md](README.md); the rules for changing it are in [CLAUDE.md](CLAUDE.md) and apply to every agent.

## Features

**Instruments.** 63, each with the controls the real one has (a piano's lid, a violin's mute and vibrato):

| Family | Instruments |
| --- | --- |
| Keyboards | Grand piano, Harpsichord, Pipe organ, Tonewheel organ, Accordion, Electric piano, Celesta |
| Guitars | Classical guitar, Steel-string guitar, Electric guitar, Electric bass, Banjo, Ukulele, Mandolin |
| Bowed strings | Violin, Viola, Cello, Double bass, String ensemble, Erhu |
| Plucked strings | Harp, Sitar, Koto, Oud, Pipa, Shamisen, Hammered dulcimer |
| Woodwind | Flute, Piccolo, Recorder, Pan flute, Clarinet, Oboe, English horn, Bassoon, Alto saxophone, Tenor saxophone, Bansuri, Shakuhachi, Duduk, Harmonica |
| Brass | Trumpet, Trombone, French horn, Tuba |
| Tuned percussion | Marimba, Xylophone, Vibraphone, Glockenspiel, Tubular bells, Kalimba, Steelpan, Handpan, Music box, Timpani |
| Drums | Drum kit, Tabla, Hand percussion |
| Voice & electronic | Choir, Synth lead, Synth pad, Synth bass, Theremin |

**Playing.** With the mouse, touch, computer keys or a MIDI keyboard, with a sustain pedal.

**Song.** Up to 64 tracks. Tempo, bar length, looping, metronome, count-in, and recording in layers over a loop. Undo covers 300 steps, and a whole drag is one step.

**Arrangement.** Clips can be moved, trimmed without losing notes, split, duplicated, copied and pasted, on a grid with zoom.

**Piano roll.** Draw, select, move, resize, quantize, repeat and copy notes, and paint their velocity.

**Mixer.** For each track: volume, pan, mute, solo, three-band EQ, compressor, and reverb and echo sends. A master fader, and level meters.

**Files.** Songs save by themselves. Project files (`.muzikify`) and MIDI can be opened and exported, and audio exports as 24-bit WAV.

**Demo pieces.** Für Elise, and three original pieces that also open as full songs: Last Light (ballad, 9 tracks), Beyond the Last Star (space score, 18 tracks) and The Breach (battle score, 19 tracks). They are original because the songs first asked for are under copyright. Do not transcribe copyrighted music.

**HTTP API and MCP.** Every feature is one of 58 commands. They act on the open tab, or run in Node when no tab is open, where everything but live sound and MIDI devices works.

## How it fits together

```
interface (src/ui) ── act() ──┐
HTTP API ── server/http.ts ───┼─► commands (src/api) ─► Store ─► sync.ts ─► Rust engine (WASM)
MCP ─────── server/mcp.ts ────┘
```

| Where | What |
| --- | --- |
| `engine/src` | The sound engine. `lib.rs` is the entry point, `presets.rs` lists the instruments, `sequencer.rs` plays the song. One file for each way of making sound: `piano`, `plucked`, `bowed`, `struck`, `tone` (wind, organs, voices), `drums`, `synth` |
| `public/engine-worklet.js` | Runs the engine on the audio thread |
| `src/audio` | `engine.ts` talks to the engine; `instruments.ts` declares each instrument's range and controls |
| `src/project` | The song: `model.ts` (immutable data and edits), `store.ts` (state and undo), `transport.ts` (play and record), `sync.ts` (song to engine), `render.ts` (WAV), `midiFile.ts`, `files.ts` (saving in the browser) |
| `src/api` | The commands, in groups: `song`, `tracks`, `clips`, `notes`, `playing`, `view`. `index.ts` is the registry, `tab.ts` runs them in a tab, `bridge.ts` connects the tab to the server |
| `server` | A Vite plugin with the HTTP API and MCP. `hub.ts` picks the tab or `headless.ts`; `library.ts` keeps songs in `~/.muzikify`; `stdio.ts` is MCP for clients that start their own server |
| `src/ui`, `src/App.tsx` | The interface, in React |
| `src/demo` | The demo pieces, as data |

## Easy to break

- `Engine::process` runs on the audio thread: no allocation, locking or I/O.
- An instrument's position in `src/audio/instruments.ts` is its id and must match `PRESETS` in `engine/src/presets.rs`.
- The shared memory layout in `src/audio/engine.ts` and `public/engine-worklet.js` must match.
- Live sound and export both go through `syncProject`, so they cannot differ. Keep it that way.
- Shared memory needs the COOP and COEP headers in `vite.config.ts`, on any host.
- `src/api` and `server` also run directly in Node, which only strips types: no enums or constructor parameter properties in what they import while running.

## Tests

| Command | Checks |
| --- | --- |
| `npm test` | The Rust engine |
| `npm run test:sound` | The sound of every instrument |
| `npm run test:project` | Song edits, undo, MIDI, project files, rendering |
| `npm run test:api` | HTTP and MCP, with and without a tab. Fails if a command is not used |
| `npm run test:browser` | The real app in headless Chrome, including what reaches the speakers |
| `npm run measure` | Reports each instrument's level and CPU use, for balancing |

`test:api` and `test:browser` need Chrome; set `CHROME` if it is not in the usual macOS place.

## Not built yet

- Audio clips and microphone recording
- Automation
- Tempo changes within a song (importing MIDI keeps only the first tempo)
- Stem export

Not tried yet: a physical MIDI keyboard, Safari and Firefox. The owner judges sound by ear, and has so far reported on only the piano, classical guitar and violin.
