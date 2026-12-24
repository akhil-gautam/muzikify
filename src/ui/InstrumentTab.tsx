import { useCallback, useEffect, useRef, useState } from 'react'
import { FAMILIES, INSTRUMENTS } from '../audio/instruments.ts'
import { arrangeFor, clipFor, PIECES } from '../demo/pieces.ts'
import { playDemo, type Playback } from '../demo/player.ts'
import { addClip, clipEnd, instrumentOf, newClip, newId, settingOf, songEnd, updateTrack, type Project, type Track } from '../project/model.ts'
import { InstrumentPanel } from './InstrumentPanel.tsx'
import { Keyboard } from './Keyboard.tsx'
import { useFrame, useStudio } from './studio.tsx'

export interface Live {
  noteOn(note: number, velocity: number): void
  noteOff(note: number): void
  sustain(down: boolean): void
}

interface Props {
  track: Track
  live: Live
  active: ReadonlySet<number>
  pedal: boolean
  octave: number
  labels: ReadonlyMap<number, string>
  onOctave(step: number): void
  midi: string[] | null
  onMidi(): void
  onOpen(song: Project): void
}

/** Notes of this track that the song is playing right now. */
function useSounding(track: Track) {
  const { transport } = useStudio()
  const [notes, setNotes] = useState<ReadonlySet<number>>(new Set())
  const shown = useRef('')
  useFrame(() => {
    const now: number[] = []
    if (transport.state.playing) {
      const at = transport.position
      for (const c of track.clips) {
        if (at < c.start || at >= clipEnd(c)) continue
        const inside = at - c.start + c.offset
        for (const n of c.notes) if (n.start >= c.offset - 1e-6 && n.start <= inside && inside < n.start + n.length) now.push(n.pitch)
      }
    }
    const key = now.sort().join()
    if (key === shown.current) return
    shown.current = key
    setNotes(new Set(now))
  })
  return notes
}

export function InstrumentTab({ track, live, active, pedal, octave, labels, onOctave, midi, onMidi, onOpen }: Props) {
  const { store, transport } = useStudio()
  const instrument = instrumentOf(track)
  const [playing, setPlaying] = useState(false)
  const [piece, setPiece] = useState(PIECES[0])
  const playback = useRef<Playback | null>(null)
  const sounding = useSounding(track)

  const stopDemo = useCallback(() => {
    playback.current?.stop()
    playback.current = null
    setPlaying(false)
  }, [])
  const toggleDemo = async () => {
    if (playing) return stopDemo()
    setPlaying(true)
    // Assigned before waiting, so Stop also works while audio is starting.
    let cancelled = false
    playback.current = { stop: () => { cancelled = true }, switchTo: () => {} }
    await transport.engine.resume()
    if (!cancelled) playback.current = playDemo(arrangeFor(instrumentOf(store.project.tracks.find((t) => t.id === store.ui.trackId) ?? track), piece), live, stopDemo)
  }
  useEffect(() => { playback.current?.switchTo(arrangeFor(instrument, piece)) }, [instrument])
  // Browsers slow timers in hidden tabs, which would wreck the rhythm.
  useEffect(() => {
    const hidden = () => { if (document.hidden) stopDemo() }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      stopDemo()
    }
  }, [stopDemo])

  const addToSong = () => {
    const part = clipFor(instrument, piece)
    const clip = newClip(0, part.length, piece.name, part.notes.map((n) => ({ ...n, id: newId() })), part.pedals)
    store.edit((p) => {
      // The first clip of a song also sets its tempo and bars.
      if (!songEnd(p)) p = { ...p, bpm: piece.bpm, beatsPerBar: piece.beatsPerBar }
      clip.start = Math.ceil(Math.max(0, ...track.clips.map(clipEnd)) / p.beatsPerBar) * p.beatsPerBar
      return addClip(p, track.id, clip)
    })
    store.select({ clipIds: new Set([clip.id]), openClip: clip.id })
  }

  const setSettings = (values: Record<string, number>, gesture?: string) =>
    store.edit((p) => updateTrack(p, track.id, { settings: { ...track.settings, [instrument.name]: values } }), gesture)

  return (
    <div className="instrument">
      <div className="controls">
        <select
          className="instrument-choice"
          aria-label="Instrument"
          value={instrument.id}
          onChange={(e) => {
            const { name } = INSTRUMENTS[Number(e.target.value)]
            // A track still named after its instrument is renamed with it.
            store.edit((p) => updateTrack(p, track.id, { instrument: name, name: track.name === track.instrument ? name : track.name }))
            // Otherwise the playing keys would pick instruments by letter.
            e.target.blur()
          }}
        >
          {FAMILIES.map((family) => (
            <optgroup key={family} label={family}>
              {INSTRUMENTS.filter((i) => i.family === family)
                .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </optgroup>
          ))}
        </select>
        <button className="demo" onClick={toggleDemo} aria-pressed={playing}>{playing ? 'Stop' : 'Play'}</button>
        <select className="piece" aria-label="Piece to play" value={piece.name} onChange={(e) => {
          stopDemo()
          setPiece(PIECES.find((p) => p.name === e.target.value)!)
          e.target.blur()
        }}>
          {PIECES.map((p) => <option key={p.name}>{p.name}</option>)}
        </select>
        <button className="add-demo" onClick={addToSong} title="Puts the piece on this track as notes you can edit">Add it to the song</button>
        {piece.band && <button className="band" onClick={() => { stopDemo(); onOpen(piece.band!.open()) }} title="Opens it as a new song with a track for every part. Your current song stays saved">{piece.band.label}</button>}
        <div className="octaves" role="group" aria-label="Typing octave">
          <button onClick={() => onOctave(-1)} aria-label="Octave down" title="Octave down (Z)">−</button>
          <span>Octave {octave}</span>
          <button onClick={() => onOctave(1)} aria-label="Octave up" title="Octave up (X)">+</button>
        </div>
        <button className="sustain" aria-pressed={pedal} onClick={() => live.sustain(!pedal)} title="Hold Shift to sustain">Sustain</button>
        <button className="midi" onClick={onMidi} disabled={midi !== null}>
          {midi === null ? 'Connect MIDI' : midi.length ? midi.join(', ') : 'No MIDI device found'}
        </button>
        <span className="help">Play with <kbd>A</kbd>–<kbd>;</kbd>{instrument.drums && '. Point at a key to see its sound'}</span>
      </div>
      <InstrumentPanel
        instrument={instrument}
        values={instrument.controls.map((c) => settingOf(track, c.slot))}
        onChange={(i, value) => {
          const { slot } = instrument.controls[i]
          setSettings({ ...track.settings[instrument.name], [slot]: value }, `setting ${track.id} ${slot}`)
        }}
        onReset={() => setSettings({})}
      />
      <Keyboard range={instrument.range} names={instrument.drums?.names} active={sounding.size ? new Set([...active, ...sounding]) : active}
        labels={labels} onDown={live.noteOn} onUp={live.noteOff} />
    </div>
  )
}
