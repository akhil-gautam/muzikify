import { useEffect, useRef, useState } from 'react'
import { PIECES } from '../demo/pieces.ts'
import type { OutFile, SongInfo } from '../api/command.ts'
import { download, pickFile, toBase64 } from '../project/files.ts'
import { useStore } from '../project/store.ts'
import { command, Field, Icon, Menu, MenuItem, toPercent, useFrame, useSong, useStudio, useTransport, useUi } from './studio.tsx'

export function useFileActions() {
  const { store, act } = useStudio()
  const open = async (file: File) => { await act('open_file', { name: file.name, data: await toBase64(file) }) }
  const save = (file?: OutFile) => { if (file) download(file.name, file.bytes, file.type) }
  return {
    open,
    pick: async () => { const f = await pickFile('.muzikify,.json,.mid,.midi'); if (f) await open(f) },
    save: () => save(act('export_project')),
    midi: () => save(act('export_midi')),
    wav: async () => { if (store.ui.exporting === null) save(await act('export_audio')) },
  }
}
export type FileActions = ReturnType<typeof useFileActions>

function FileMenu({ files }: { files: FileActions }) {
  const { store, act } = useStudio()
  const exporting = useUi((u) => u.exporting !== null)
  const [recent, setRecent] = useState<SongInfo[]>([])
  const refresh = () => void act('list_songs').then((songs) => setRecent(songs ?? []))
  useEffect(refresh, [])
  return (
    <span onPointerDown={refresh}>
      <Menu label="File" title="File">
        {() => <>
          <MenuItem onClick={() => act('new_song')}>New song</MenuItem>
          {PIECES.map(({ name, band }) => band && <MenuItem key={name} onClick={() => act('open_demo_song', { piece: name })}>Demo: {name}</MenuItem>)}
          <MenuItem onClick={files.pick}>Open project or MIDI…</MenuItem>
          <MenuItem onClick={files.save} hint={command('S')}>Save project to a file</MenuItem>
          <hr />
          <MenuItem onClick={files.wav} disabled={exporting}>Export audio (WAV)</MenuItem>
          <MenuItem onClick={files.midi}>Export MIDI</MenuItem>
          {recent.some((r) => r.id !== store.project.id) && <>
            <hr />
            <p>Saved in this browser</p>
            {recent.filter((r) => r.id !== store.project.id).slice(0, 12).map((r) => (
              <MenuItem key={r.id} hint={new Date(r.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                onClick={() => act('open_song', { songId: r.id })}>{r.name}</MenuItem>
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
  const { store, act } = useStudio()
  const playing = useTransport((t) => t.playing)
  const recording = useTransport((t) => t.recording)
  const exporting = useUi((u) => u.exporting)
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
      <Field className="song-name" label="Song name" value={name} onCommit={(name) => act('update_song', { name: name.slice(0, 200) })} />
      <div className="group">
        <button className="undo" title={`Undo (${command('Z')})`} aria-label="Undo" disabled={!canUndo} onClick={() => act('undo')}><Icon name="undo" /></button>
        <button className="redo" title={`Redo (${isRedo})`} aria-label="Redo" disabled={!canRedo} onClick={() => act('redo')}><Icon name="redo" /></button>
      </div>
      <div className="group transport">
        <button title="Go to the start (Enter)" aria-label="Go to the start" onClick={() => act('seek', { beat: 0 })}><Icon name="start" /></button>
        <button className="play" title={playing ? 'Stop (Space)' : 'Play (Space)'} aria-label={playing ? 'Stop' : 'Play'} aria-pressed={playing} onClick={() => act(playing ? 'stop' : 'play')}>
          <Icon name={playing ? 'stop' : 'play'} />
        </button>
        <button className="record" title="Record on the selected track (R)" aria-label="Record" aria-pressed={recording} onClick={() => act(recording ? 'stop' : 'record')}><Icon name="record" /></button>
        <button className="loop" title="Loop. Drag along the top of the timeline to choose the part" aria-label="Loop" aria-pressed={loop.on}
          onClick={() => act('set_loop', { on: !loop.on })}><Icon name="loop" /></button>
        <button className="metronome" title="Metronome" aria-label="Metronome" aria-pressed={metronome} onClick={() => act('set_metronome', { on: !metronome })}><Icon name="metronome" /></button>
        <button className="count-in" title="Count one bar in before recording" aria-pressed={countIn} onClick={() => act('set_metronome', { countIn: !countIn })}>1 2 3 4</button>
      </div>
      <Position />
      <label className="field">
        <Field type="number" width={56} className="bpm" label="Tempo in beats per minute" value={String(bpm)}
          onCommit={(v) => Number.isFinite(+v) && act('update_song', { bpm: Math.min(400, Math.max(20, Math.round(+v * 100) / 100)) })} />
        BPM
      </label>
      <select className="meter-choice" aria-label="Beats in a bar" value={beatsPerBar} onChange={(e) => {
        act('update_song', { beatsPerBar: Number(e.target.value) })
        e.target.blur()
      }}>
        {[...new Set([2, 3, 4, 5, 6, 7, beatsPerBar])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}/4</option>)}
      </select>
      {exporting !== null && <span className="exporting" role="status">Exporting {Math.round(exporting * 100)}%</span>}
      <Meter />
    </header>
  )
}
const isRedo = command('⇧Z')
