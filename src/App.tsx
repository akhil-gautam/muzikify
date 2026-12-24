import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Engine } from './audio/engine.ts'
import { connectMidi } from './input/midi.ts'
import { loadLatest, saveProject } from './project/files.ts'
import { instrumentOf } from './project/model.ts'
import { Store, type Tab } from './project/store.ts'
import { Transport } from './project/transport.ts'
import { Arrangement } from './ui/Arrangement.tsx'
import { InstrumentTab, type Live } from './ui/InstrumentTab.tsx'
import { Mixer } from './ui/Mixer.tsx'
import { PianoRoll } from './ui/PianoRoll.tsx'
import { drag, isCommand, isTyping, StudioContext, useSong, useStudio, useUi, type Studio } from './ui/studio.tsx'
import { TopBar, useFileActions } from './ui/TopBar.tsx'

// Physical key positions, so the layout works on any keyboard language.
const TYPING = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY',
  'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon']
const OCTAVES = [1, 2, 3, 4, 5, 6]
const TABS: [Tab, string][] = [['instrument', 'Instrument'], ['roll', 'Piano roll'], ['mixer', 'Mixer']]

/** Saves shortly after every change, and at once when the page is left. */
function autosave(store: Store) {
  let saved = store.project
  let timer = 0
  const save = () => {
    clearTimeout(timer)
    timer = 0
    const { project } = store
    if (project === saved) return
    saved = project
    saveProject(project).catch(() => store.select({ notice: 'This browser would not save the song. Use File → Save project to a file.' }))
  }
  store.subscribe(() => { if (store.project !== saved && !timer) timer = window.setTimeout(save, 600) })
  addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', () => { if (document.hidden) save() })
}

// Created once per page load, so React remounts never open a second AudioContext.
let studioPromise: Promise<Studio> | undefined
const openStudio = async (): Promise<Studio> => {
  const [engine, project] = await Promise.all([Engine.create(), loadLatest().catch(() => null)])
  const store = new Store(project ?? undefined)
  autosave(store)
  return { store, transport: new Transport(engine, store) }
}

export function App() {
  const [studio, setStudio] = useState<Studio | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    studioPromise ??= openStudio()
    studioPromise.then(setStudio, (e: Error) => setError(e.message))
  }, [])
  if (!studio) return <main><p className={error ? 'error' : 'status'} role={error ? 'alert' : 'status'}>{error || 'Loading…'}</p></main>
  return <StudioContext value={studio}><StudioView /></StudioContext>
}

function StudioView() {
  const { store, transport } = useStudio()
  const files = useFileActions()
  const tab = useUi((u) => u.tab)
  const trackId = useUi((u) => u.trackId)
  const notice = useUi((u) => u.notice)
  const track = useSong((p) => p.tracks.find((t) => t.id === trackId))
  const [active, setActive] = useState<ReadonlySet<number>>(new Set())
  const [octave, setOctave] = useState(4)
  const [pedal, setPedal] = useState(false)
  const [midi, setMidi] = useState<string[] | null>(null)
  const [height, setHeight] = useState(() => Math.round(Math.min(430, innerHeight * 0.5)))
  const typed = useRef(new Map<string, number>())
  const shiftHeld = useRef(false)

  const live: Live = useMemo(() => ({
    noteOn(note, velocity) {
      transport.noteOn(note, velocity)
      setActive((s) => new Set(s).add(note))
    },
    noteOff(note) {
      transport.noteOff(note)
      setActive((s) => {
        const next = new Set(s)
        next.delete(note)
        return next
      })
    },
    sustain(down) {
      transport.sustain(down)
      setPedal(down)
    },
  }), [transport])

  const shiftOctave = useCallback((step: number) => setOctave((o) => Math.min(6, Math.max(1, o + step))), [])
  const instrument = track && instrumentOf(track)
  const [fitted, setFitted] = useState<typeof instrument>()
  if (instrument && instrument !== fitted) {
    // Move the typing keys to where this instrument can really play.
    setFitted(instrument)
    const playable = (o: number) => TYPING.filter((_, i) => {
      const note = (o + 1) * 12 + i
      return note >= instrument.range[0] && note <= instrument.range[1]
    }).length
    setOctave((now) => OCTAVES.reduce((best, o) => (playable(o) > playable(best) ? o : best), now))
  }
  const typingOctave = useRef(octave)
  typingOctave.current = octave

  const fileActions = useRef(files)
  fileActions.current = files
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      if (isCommand(e)) {
        const run = {
          z: () => (e.shiftKey ? store.redo() : store.undo()), y: () => store.redo(), s: () => fileActions.current.save(),
        }[e.key.toLowerCase()]
        if (run) { e.preventDefault(); run() }
        return
      }
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      // A button reached with Tab keeps its own Space and Enter.
      const onButton = e.target instanceof HTMLButtonElement
      if (e.code === 'Space' && !onButton) { e.preventDefault(); return transport.toggle() }
      if (e.key === 'Enter' && !onButton) return transport.seek(0)
      if (e.code === 'KeyR') return transport.record()
      if (e.code === 'KeyZ') return shiftOctave(-1)
      if (e.code === 'KeyX') return shiftOctave(1)
      if (e.key === 'Shift') {
        shiftHeld.current = true
        return live.sustain(true)
      }
      const step = TYPING.indexOf(e.code)
      if (step < 0) return
      const note = (typingOctave.current + 1) * 12 + step
      // Remember the note so changing octave mid-press still releases it.
      typed.current.set(e.code, note)
      live.noteOn(note, 0.7)
    }
    const up = (e: KeyboardEvent) => {
      store.endGesture()
      if (e.key === 'Shift' && shiftHeld.current) {
        shiftHeld.current = false
        return live.sustain(false)
      }
      const note = typed.current.get(e.code)
      if (note === undefined) return
      typed.current.delete(e.code)
      live.noteOff(note)
    }
    // Key-up events are lost when the window loses focus, so release typed
    // keys here. MIDI and the song keep playing.
    const blur = () => {
      typed.current.forEach((note) => live.noteOff(note))
      typed.current.clear()
      if (shiftHeld.current) {
        shiftHeld.current = false
        live.sustain(false)
      }
    }
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    addEventListener('blur', blur)
    return () => {
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      removeEventListener('blur', blur)
    }
  }, [store, transport, live, shiftOctave])

  useEffect(() => {
    // A timer, so the control finishes handling the event first. It can run
    // late, so a new press ends the old gesture itself and cancels the timer.
    let timer = 0
    const press = () => { clearTimeout(timer); store.endGesture() }
    const release = () => { clearTimeout(timer); timer = window.setTimeout(() => store.endGesture()) }
    // A clicked button lets go of the keyboard, so Space plays instead of pressing it again.
    const click = (e: MouseEvent) => { if (e.detail) (e.target as Element).closest?.('button')?.blur() }
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const file = e.dataTransfer?.files[0]
      if (file) void fileActions.current.open(file)
    }
    addEventListener('pointerdown', press, true)
    addEventListener('pointerup', release)
    addEventListener('click', click)
    addEventListener('dragover', over)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('pointerdown', press, true)
      removeEventListener('pointerup', release)
      removeEventListener('click', click)
      removeEventListener('dragover', over)
      removeEventListener('drop', drop)
    }
  }, [store])

  const labels = useMemo(
    () => new Map(TYPING.map((code, i) => [(octave + 1) * 12 + i, code === 'Semicolon' ? ';' : code.slice(3)])),
    [octave],
  )
  const startMidi = () => {
    void transport.engine.resume()
    connectMidi({ ...live, devices: setMidi })
      .catch((e: Error) => store.select({ notice: `MIDI is unavailable: ${e.message}` }))
  }

  return (
    <main>
      <TopBar files={files} />
      {notice && (
        <p className="error" role="alert">{notice}<button onClick={() => store.select({ notice: '' })}>Dismiss</button></p>
      )}
      <Arrangement />
      <section className="bottom" style={{ height }} aria-label="Editor">
        <div className="divider" title="Drag to resize" onPointerDown={(e) => {
          const from = e.clientY
          e.preventDefault()
          drag(e, (m) => setHeight(Math.min(innerHeight - 200, Math.max(160, height + from - m.clientY))))
        }} />
        <div className="tabs" role="tablist">
          {TABS.map(([id, name]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => store.select({ tab: id })}>{name}</button>
          ))}
          {track && <span className="now" style={{ '--color': track.color } as React.CSSProperties}>{track.name}</span>}
        </div>
        <div className="tab-body">
          {tab === 'roll' && <PianoRoll />}
          {tab === 'mixer' && <Mixer />}
          {tab === 'instrument' && (track
            ? <InstrumentTab track={track} live={live} active={active} pedal={pedal} octave={octave} labels={labels} onOctave={shiftOctave} midi={midi} onMidi={startMidi} onOpen={files.openSong} />
            : <p className="empty">Add a track to start playing.</p>)}
        </div>
      </section>
    </main>
  )
}
