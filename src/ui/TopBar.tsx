import { useEffect, useRef, useState } from 'react'
import { PIECES } from '../demo/pieces.ts'
import { download, exportWav, fileName, pickFile, savedProjects, saveProject, type Saved } from '../project/files.ts'
import { writeMidi, readMidi } from '../project/midiFile.ts'
import { newProject, readProject, songEnd } from '../project/model.ts'
import { useStore } from '../project/store.ts'
import { command, Field, Icon, Menu, MenuItem, toPercent, useFrame, useSong, useStudio, useTransport, useUi } from './studio.tsx'

export function useFileActions() {
  const { store, transport } = useStudio()
  const [exporting, setExporting] = useState<number | null>(null)
  const say = (notice: string) => store.select({ notice })
  const attempt = async (act: () => Promise<void> | void) => {
    try { await act() } catch (e) { say((e as Error).message) }
  }

  /** Swaps in another song. The current one stays saved, and Undo brings it back. */
  const replace = async (project: ReturnType<typeof newProject>) => {
    transport.stop()
    transport.seek(0)
    await saveProject(store.project)
    store.edit(() => project)
  }
  const open = (file: File) => attempt(async () => {
    if (/\.midi?$/i.test(file.name)) {
      const { project, warnings } = readMidi(await file.arrayBuffer(), file.name.replace(/\.midi?$/i, ''))
      await replace(project)
      say(warnings.join(' '))
      return
    }
    let data: unknown
    try { data = JSON.parse(await file.text()) } catch { throw new Error('This is not a Muzikify project.') }
    // A copy, so opening an old file never overwrites newer work on the same song.
    await replace({ ...readProject(data), id: newProject().id })
    say('')
  })
  const wav = () => attempt(async () => {
    const { project } = store
    if (!songEnd(project)) throw new Error('There is nothing to export yet. Record or draw some notes first.')
    setExporting(0)
    try {
      download(fileName(project, 'wav'), await exportWav(project, 48000, setExporting), 'audio/wav')
      say('')
    } finally { setExporting(null) }
  })

  return {
    exporting, replace, open, wav,
    create: () => attempt(() => replace(newProject())),
    openSong: (song: ReturnType<typeof newProject>) => attempt(() => replace(song)),
    pick: () => attempt(async () => { const f = await pickFile('.muzikify,.json,.mid,.midi'); if (f) await open(f) }),
    save: () => download(fileName(store.project, 'muzikify'), JSON.stringify(store.project), 'application/json'),
    midi: () => attempt(() => {
      if (!songEnd(store.project)) throw new Error('There is nothing to export yet. Record or draw some notes first.')
      download(fileName(store.project, 'mid'), writeMidi(store.project), 'audio/midi')
    }),
  }
}
export type FileActions = ReturnType<typeof useFileActions>

function FileMenu({ files }: { files: FileActions }) {
  const { store } = useStudio()
  const [recent, setRecent] = useState<Saved[]>([])
  const refresh = () => void savedProjects().then(setRecent, () => setRecent([]))
  useEffect(refresh, [])
  return (
    <span onPointerDown={refresh}>
      <Menu label="File" title="File">
        {() => <>
          <MenuItem onClick={files.create}>New song</MenuItem>
          {PIECES.map(({ name, band }) => band && <MenuItem key={name} onClick={() => files.openSong(band.open())}>Demo: {name}</MenuItem>)}
          <MenuItem onClick={files.pick}>Open project or MIDI…</MenuItem>
          <MenuItem onClick={files.save} hint={command('S')}>Save project to a file</MenuItem>
          <hr />
          <MenuItem onClick={files.wav} disabled={files.exporting !== null}>Export audio (WAV)</MenuItem>
          <MenuItem onClick={files.midi}>Export MIDI</MenuItem>
          {recent.some((r) => r.id !== store.project.id) && <>
            <hr />
            <p>Saved in this browser</p>
            {recent.filter((r) => r.id !== store.project.id).slice(0, 12).map((r) => (
              <MenuItem key={r.id} hint={new Date(r.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                onClick={() => void files.replace(readProject(r.project))}>{r.name}</MenuItem>
            ))}
          </>}
        </>}
      </Menu>
    </span>
  )
}

function Position() {
  const { store, transport } = useStudio()
  const bars = useRef<HTMLSpanElement>(null)
  const time = useRef<HTMLSpanElement>(null)
  useFrame(() => {
    const { beatsPerBar, bpm } = store.project
    const beat = transport.position + 1e-4
    const bar = Math.floor(beat / beatsPerBar)
    const text = `${bar < 0 ? '−' : ''}${bar < 0 ? -bar : bar + 1}.${Math.floor(beat - bar * beatsPerBar) + 1}`
    const seconds = Math.max(0, (beat * 60) / bpm)
    const clock = `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`
    if (bars.current!.textContent !== text) bars.current!.textContent = text
    if (time.current!.textContent !== clock) time.current!.textContent = clock
  })
  return <div className="position" title="Bar and beat, and time"><span className="bars" ref={bars} /><span ref={time} /></div>
}

function Meter() {
  const { engine } = useStudio().transport
  const left = useRef<HTMLDivElement>(null)
  const right = useRef<HTMLDivElement>(null)
  const status = useRef<HTMLSpanElement>(null)
  useFrame(() => {
    const [l, r] = engine.peaks
    left.current!.style.clipPath = `inset(0 ${100 - toPercent(l)}% 0 0)`
    right.current!.style.clipPath = `inset(0 ${100 - toPercent(r)}% 0 0)`
    const text = engine.context.state === 'running'
      ? `${engine.voices} ${engine.voices === 1 ? 'voice' : 'voices'} · ${engine.latencyMs.toFixed(0)} ms latency`
      : 'Press any key to start audio'
    if (status.current!.textContent !== text) status.current!.textContent = text
  })
  return (
    <div className="output">
      <div className="meter" aria-hidden="true"><div className="bar"><div ref={left} /></div><div className="bar"><div ref={right} /></div></div>
      <span className="status" ref={status} />
    </div>
  )
}

export function TopBar({ files }: { files: FileActions }) {
  const { store, transport } = useStudio()
  const { playing, recording } = useTransport()
  const name = useSong((p) => p.name)
  const bpm = useSong((p) => p.bpm)
  const beatsPerBar = useSong((p) => p.beatsPerBar)
  const loop = useSong((p) => p.loop)
  const metronome = useUi((u) => u.metronome)
  const countIn = useUi((u) => u.countIn)
  const canUndo = useStore(store, () => store.canUndo)
  const canRedo = useStore(store, () => store.canRedo)
  return (
    <header>
      <h1>Muzikify</h1>
      <FileMenu files={files} />
      <Field className="song-name" label="Song name" value={name} onCommit={(name) => store.edit((p) => ({ ...p, name }))} />
      <div className="group">
        <button className="undo" title={`Undo (${command('Z')})`} aria-label="Undo" disabled={!canUndo} onClick={() => store.undo()}><Icon name="undo" /></button>
        <button className="redo" title={`Redo (${isRedo})`} aria-label="Redo" disabled={!canRedo} onClick={() => store.redo()}><Icon name="redo" /></button>
      </div>
      <div className="group transport">
        <button title="Go to the start (Enter)" aria-label="Go to the start" onClick={() => transport.seek(0)}><Icon name="start" /></button>
        <button className="play" title={playing ? 'Stop (Space)' : 'Play (Space)'} aria-label={playing ? 'Stop' : 'Play'} aria-pressed={playing} onClick={() => transport.toggle()}>
          <Icon name={playing ? 'stop' : 'play'} />
        </button>
        <button className="record" title="Record on the selected track (R)" aria-label="Record" aria-pressed={recording} onClick={() => transport.record()}><Icon name="record" /></button>
        <button className="loop" title="Loop. Drag along the top of the timeline to choose the part" aria-label="Loop" aria-pressed={loop.on}
          onClick={() => store.edit((p) => ({ ...p, loop: { ...p.loop, on: !p.loop.on } }))}><Icon name="loop" /></button>
        <button className="metronome" title="Metronome" aria-label="Metronome" aria-pressed={metronome} onClick={() => store.select({ metronome: !metronome })}><Icon name="metronome" /></button>
        <button className="count-in" title="Count one bar in before recording" aria-pressed={countIn} onClick={() => store.select({ countIn: !countIn })}>1 2 3 4</button>
      </div>
      <Position />
      <label className="field">
        <Field type="number" width={56} className="bpm" label="Tempo in beats per minute" value={String(bpm)}
          onCommit={(v) => Number.isFinite(+v) && store.edit((p) => ({ ...p, bpm: Math.min(400, Math.max(20, Math.round(+v * 100) / 100)) }))} />
        BPM
      </label>
      <select className="meter-choice" aria-label="Beats in a bar" value={beatsPerBar} onChange={(e) => {
        const beats = Number(e.target.value)
        store.edit((p) => ({ ...p, beatsPerBar: beats }))
        e.target.blur()
      }}>
        {[...new Set([2, 3, 4, 5, 6, 7, beatsPerBar])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}/4</option>)}
      </select>
      {files.exporting !== null && <span className="exporting" role="status">Exporting {Math.round(files.exporting * 100)}%</span>}
      <Meter />
    </header>
  )
}
const isRedo = command('⇧Z')
