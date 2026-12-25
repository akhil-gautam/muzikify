import { useRef } from 'react'
import type { Input } from '../api/index.ts'
import type { Track } from '../project/model.ts'
import { showDb, toFader, toGain, toPercent, useFrame, useSong, useStudio, useUi } from './studio.tsx'

function Fader({ label, gain, initial, onChange, peak }: { label: string; gain: number; initial: number; onChange(gain: number): void; peak(): number }) {
  const level = useRef<HTMLDivElement>(null)
  useFrame(() => { level.current!.style.clipPath = `inset(${100 - toPercent(peak())}% 0 0 0)` })
  return (
    <div className="fader">
      <input type="range" min="0" max="1" step="0.005" value={toFader(gain)} aria-label={`${label} volume`} aria-valuetext={`${showDb(gain)} dB`}
        title="Volume. Double-click to reset" onChange={(e) => onChange(toGain(Number(e.target.value)))} onDoubleClick={() => onChange(initial)} />
      <div className="level" aria-hidden="true"><div ref={level} /></div>
    </div>
  )
}

function Channel({ track }: { track: Track }) {
  const { act, transport } = useStudio()
  const selected = useUi((u) => u.trackId === track.id)
  type Patch = Omit<Input<'update_track'>, 'trackId'>
  const set = (patch: Patch, gesture?: string) => act('update_track', { trackId: track.id, ...patch }, gesture && `${gesture} ${track.id}`)
  const knob = (label: string, value: number, low: number, high: number, normal: number, show: string, change: (v: number) => Patch) => (
    <label className="knob" title={`${label}. Double-click to reset`}>
      <span>{label}</span><output>{show}</output>
      <input type="range" min={low} max={high} step={(high - low) / 100} value={value} aria-label={`${track.name} ${label}`}
        onChange={(e) => set(change(Number(e.target.value)), label)} onDoubleClick={() => set(change(normal))} />
    </label>
  )
  const eq = (i: number, band: 'low' | 'mid' | 'high', label: string) => knob(label, track.eq[i], -18, 18, 0, `${track.eq[i] > 0 ? '+' : ''}${Math.round(track.eq[i])}`.replace('-', '−'),
    (v) => ({ eq: { [band]: Math.abs(v) < 0.5 ? 0 : v } }))
  const percent = (v: number) => String(Math.round(v * 100))
  return (
    <div className={`channel${selected ? ' selected' : ''}`} role="group" aria-label={track.name} style={{ borderTopColor: track.color }}
      onPointerDown={() => { if (!selected) act('select', { trackId: track.id }) }}>
      <strong title={track.name}>{track.name}</strong>
      <div className="channel-body">
        <div className="knobs">
          {eq(2, 'high', 'High')}{eq(1, 'mid', 'Mid')}{eq(0, 'low', 'Low')}
          {knob('Compress', track.compressor, 0, 1, 0, percent(track.compressor), (compressor) => ({ compressor }))}
          {knob('Reverb', track.reverb, 0, 1, 0.3, percent(track.reverb), (reverb) => ({ reverb }))}
          {knob('Echo', track.echo, 0, 1, 0, percent(track.echo), (echo) => ({ echo }))}
          {knob('Pan', track.pan, -1, 1, 0, Math.abs(track.pan) < 0.005 ? 'C' : `${track.pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(track.pan) * 100)}`,
            (v) => ({ pan: Math.abs(v) < 0.04 ? 0 : v }))}
        </div>
        <div className="strip">
          <Fader label={track.name} gain={track.volume} initial={1} onChange={(volume) => set({ volume }, 'volume')} peak={() => transport.engine.trackPeak(track.slot)} />
          <output>{showDb(track.volume)}</output>
          <div className="row">
            <button className="mute" aria-label={`Mute ${track.name}`} title="Mute" aria-pressed={track.mute} onClick={() => set({ mute: !track.mute })}>M</button>
            <button className="solo" aria-label={`Solo ${track.name}`} title="Solo" aria-pressed={track.solo} onClick={() => set({ solo: !track.solo })}>S</button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function Mixer() {
  const { act, transport } = useStudio()
  const tracks = useSong((p) => p.tracks)
  const volume = useSong((p) => p.volume)
  return (
    <div className="mixer">
      <div className="channels">{tracks.map((t) => <Channel key={t.id} track={t} />)}</div>
      <div className="channel master" role="group" aria-label="Master">
        <strong>Master</strong>
        <div className="strip">
          <Fader label="Master" gain={volume} initial={0.8} onChange={(volume) => act('update_song', { volume }, 'master')} peak={() => Math.max(...transport.engine.peaks)} />
          <output>{showDb(volume)}</output>
        </div>
      </div>
    </div>
  )
}
