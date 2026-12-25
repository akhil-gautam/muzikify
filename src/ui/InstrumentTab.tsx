import { useEffect, useRef, useState } from 'react'
import { FAMILIES, INSTRUMENTS } from '../audio/instruments.ts'
import { PIECES } from '../demo/pieces.ts'
import { clipEnd, instrumentOf, settingOf, type Track } from '../project/model.ts'
import { InstrumentPanel } from './InstrumentPanel.tsx'
import { Keyboard } from './Keyboard.tsx'
import { useFrame, useStudio, useTransport, useUi } from './studio.tsx'

export interface Live {
  noteOn(note: number, velocity: number): void
  noteOff(note: number): void
  sustain(down: boolean): void
}

interface Props {
  track: Track
  live: Live
  labels: ReadonlyMap<number, string>
  onOctave(step: number): void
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

export function InstrumentTab({ track, live, labels, onOctave }: Props) {
  const { act } = useStudio()
  const instrument = instrumentOf(track)
  const playing = useUi((u) => u.piecePlaying)
  const name = useUi((u) => u.piece)
  const piece = PIECES.find((p) => p.name === name) ?? PIECES[0]
  const octave = useUi((u) => u.octave)
  const midi = useUi((u) => u.midi)
  const keys = useTransport((t) => t.keys)
  const pedal = useTransport((t) => t.pedal)
  const sounding = useSounding(track)

  // Browsers slow timers in hidden tabs, which would wreck the rhythm.
  useEffect(() => {
    const hidden = () => { if (document.hidden) act('stop_piece') }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      act('stop_piece')
    }
  }, [act])

  return (
    <div className="instrument">
      <div className="controls">
        <select
          className="instrument-choice"
          aria-label="Instrument"
          value={instrument.id}
          onChange={(e) => {
            act('set_instrument', { trackId: track.id, instrument: INSTRUMENTS[Number(e.target.value)].name })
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
        <button className="demo" onClick={() => act(playing ? 'stop_piece' : 'play_piece')} aria-pressed={playing}>{playing ? 'Stop' : 'Play'}</button>
        <select className="piece" aria-label="Piece to play" value={piece.name} onChange={(e) => {
          act('stop_piece')
          act('set_view', { piece: e.target.value })
          e.target.blur()
        }}>
          {PIECES.map((p) => <option key={p.name}>{p.name}</option>)}
        </select>
        <button className="add-demo" onClick={() => act('add_piece', { trackId: track.id })} title="Puts the piece on this track as notes you can edit">Add it to the song</button>
        {piece.band && <button className="band" onClick={() => act('open_demo_song', { piece: piece.name })} title="Opens it as a new song with a track for every part. Your current song stays saved">{piece.band.label}</button>}
        <div className="octaves" role="group" aria-label="Typing octave">
          <button onClick={() => onOctave(-1)} aria-label="Octave down" title="Octave down (Z)">−</button>
          <span>Octave {octave}</span>
          <button onClick={() => onOctave(1)} aria-label="Octave up" title="Octave up (X)">+</button>
        </div>
        <button className="sustain" aria-pressed={pedal} onClick={() => live.sustain(!pedal)} title="Hold Shift to sustain">Sustain</button>
        <button className="midi" onClick={() => act('connect_midi')} disabled={midi !== null}>
          {midi === null ? 'Connect MIDI' : midi.length ? midi.join(', ') : 'No MIDI device found'}
        </button>
        <span className="help">Play with <kbd>A</kbd>–<kbd>;</kbd>{instrument.drums && '. Point at a key to see its sound'}</span>
      </div>
      <InstrumentPanel
        instrument={instrument}
        values={instrument.controls.map((c) => settingOf(track, c.slot))}
        onChange={(i, value) => {
          const { label } = instrument.controls[i]
          act('set_instrument_controls', { trackId: track.id, controls: { [label]: value } }, `setting ${track.id} ${label}`)
        }}
        onReset={() => act('reset_instrument_controls', { trackId: track.id })}
      />
      <Keyboard range={instrument.range} names={instrument.drums?.names} active={sounding.size ? new Set([...keys, ...sounding]) : keys}
        labels={labels} onDown={live.noteOn} onUp={live.noteOff} />
    </div>
  )
}
