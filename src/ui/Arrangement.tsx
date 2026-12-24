import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { FAMILIES, INSTRUMENTS } from '../audio/instruments.ts'
import {
  addClip, addTrack, clipEnd, copyClip, duplicateClips, findClip, moveClips, newClip, newId, newTrack, removeClips, songEnd, splitClips,
  trackOfClip, trimEnd, trimStart, updateClips, updateTrack, type Clip, type Track,
} from '../project/model.ts'
import {
  command, drag, Field, Icon, isCommand, isTyping, Menu, MenuItem, newGesture, toFader, toGain, toPercent, useFrame, useSong, useStudio, useTransport, useUi,
} from './studio.tsx'

const HEADER = 216
const ROW = 62
const SNAPS = [['Bar', 0], ['Beat', 1], ['½ beat', 0.5], ['¼ beat', 0.25], ['Off', 0.01]] as const

/** Copied clips, with how many tracks below the first each one was. */
let clipboard: { clip: Clip; row: number }[] = []

const Preview = memo(({ clip, px }: { clip: Clip; px: number }) => {
  const shape = useMemo(() => {
    const seen = clip.notes.filter((n) => n.start >= clip.offset - 1e-6 && n.start < clip.offset + clip.length)
    if (!seen.length) return ''
    const pitches = seen.map((n) => n.pitch)
    const low = Math.min(...pitches), span = Math.max(12, Math.max(...pitches) - low)
    const H = ROW - 30
    return seen.map((n) => {
      const x = (n.start - clip.offset) * px
      return `M${x.toFixed(1)} ${(4 + H * (1 - (n.pitch - low) / span)).toFixed(1)}h${Math.max(1.5, Math.min(n.length, clip.offset + clip.length - n.start) * px - 1).toFixed(1)}`
    }).join('')
  }, [clip.notes, clip.offset, clip.length, px])
  return <svg className="preview" aria-hidden="true"><path d={shape} /></svg>
})

function TrackHeader({ track }: { track: Track }) {
  const { store, transport } = useStudio()
  const selected = useUi((u) => u.trackId === track.id)
  const { recording } = useTransport()
  const level = useRef<HTMLDivElement>(null)
  useFrame(() => { level.current!.style.clipPath = `inset(0 ${100 - toPercent(transport.engine.trackPeak(track.slot))}% 0 0)` })
  const set = (patch: Partial<Track>, gesture?: string) => store.edit((p) => updateTrack(p, track.id, patch), gesture)
  const move = (by: number) => store.edit((p) => {
    const at = p.tracks.findIndex((t) => t.id === track.id)
    if (!p.tracks[at + by]) return p
    const tracks = p.tracks.toSpliced(at, 1)
    return { ...p, tracks: tracks.toSpliced(at + by, 0, p.tracks[at]) }
  })
  const duplicate = () => {
    try {
      const copy = { ...track, id: newId(), slot: newTrack(store.project.tracks, track.instrument).slot, name: `${track.name} copy`, clips: track.clips.map((c) => copyClip(c)) }
      store.edit((p) => ({ ...p, tracks: p.tracks.toSpliced(p.tracks.findIndex((t) => t.id === track.id) + 1, 0, copy) }))
      store.select({ trackId: copy.id })
    } catch (e) { store.select({ notice: (e as Error).message }) }
  }
  return (
    <div className={`track-header${selected ? ' selected' : ''}`} style={{ borderLeftColor: track.color }}
      onPointerDown={() => { if (!selected) store.select({ trackId: track.id }) }}>
      <div className="track-line">
        {selected && recording && <span className="recording" title="Recording" />}
        <Field className="track-name" label="Track name" value={track.name} onCommit={(name) => set({ name })} />
        <button className="mute" title="Mute" aria-label={`Mute ${track.name}`} aria-pressed={track.mute} onClick={() => set({ mute: !track.mute })}>M</button>
        <button className="solo" title="Solo" aria-label={`Solo ${track.name}`} aria-pressed={track.solo} onClick={() => set({ solo: !track.solo })}>S</button>
        <Menu label={<Icon name="more" />} title={`${track.name}: more`}>
          {() => <>
            <MenuItem onClick={duplicate}>Duplicate track</MenuItem>
            <MenuItem onClick={() => move(-1)}>Move up</MenuItem>
            <MenuItem onClick={() => move(1)}>Move down</MenuItem>
            <hr />
            <MenuItem onClick={() => store.edit((p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== track.id) }))}>Delete track</MenuItem>
          </>}
        </Menu>
      </div>
      <div className="track-line">
        <input type="range" min="0" max="1" step="0.005" value={toFader(track.volume)} aria-label={`${track.name} volume`} title="Volume"
          onChange={(e) => set({ volume: toGain(Number(e.target.value)) }, `volume ${track.id}`)} onDoubleClick={() => set({ volume: 1 })} />
        <div className="bar" aria-hidden="true"><div ref={level} /></div>
      </div>
    </div>
  )
}

const ClipBox = memo(({ clip, color, px, selected, open }: { clip: Clip; color: string; px: number; selected: boolean; open: boolean }) => (
  <div className={`clip${selected ? ' selected' : ''}${open ? ' open' : ''}`} data-clip={clip.id}
    style={{ left: clip.start * px, width: Math.max(3, clip.length * px - 1), '--color': color } as React.CSSProperties}>
    <span className="clip-name">{clip.name}</span>
    <Preview clip={clip} px={px} />
    <div className="edge left" data-edge="left" /><div className="edge right" data-edge="right" />
  </div>
))

export function Arrangement() {
  const { store, transport } = useStudio()
  const tracks = useSong((p) => p.tracks)
  const bar = useSong((p) => p.beatsPerBar)
  const loop = useSong((p) => p.loop)
  const end = useSong(songEnd)
  const clipIds = useUi((u) => u.clipIds)
  const openClip = useUi((u) => u.openClip)
  const [px, setPx] = useState(22)
  const [snapTo, setSnapTo] = useState<number>(0)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)

  const grid = snapTo || bar
  const snap = (beat: number) => Math.max(0, Math.round(beat / grid) * grid)
  const beats = Math.max(32, Math.ceil(end / bar) + 8) * bar
  const labelEvery = [1, 2, 4, 8, 16, 32, 64].find((n) => n * bar * px >= 44) ?? 128
  const beatAt = (x: number) => (x - content.current!.getBoundingClientRect().left - HEADER) / px
  const select = (ids: Iterable<string>) => store.select({ clipIds: new Set(ids) })

  useFrame(() => {
    const x = Math.max(0, transport.position) * px
    playhead.current!.style.transform = `translateX(${HEADER + x}px)`
    const s = scroller.current!
    if (transport.state.playing && (x > s.scrollLeft + s.clientWidth - HEADER - 40 || x < s.scrollLeft)) s.scrollLeft = Math.max(0, x - 80)
  })

  const zoom = (factor: number, at = Math.max(0, transport.position)) => {
    const next = Math.min(160, Math.max(3, px * factor))
    const s = scroller.current!
    const keep = at * px - s.scrollLeft
    setPx(next)
    requestAnimationFrame(() => { s.scrollLeft = at * next - keep })
  }
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  // React's wheel handler cannot stop the browser from zooming the page.
  useEffect(() => {
    const s = scroller.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const px = parseFloat(content.current!.dataset.px!)
      zoomRef.current(Math.exp(-e.deltaY * 0.01), (e.clientX - content.current!.getBoundingClientRect().left - HEADER) / px)
    }
    s.addEventListener('wheel', wheel, { passive: false })
    return () => s.removeEventListener('wheel', wheel)
  }, [])

  const pressClip = (e: PointerEvent, id: string) => {
    const { project, ui } = store
    const clip = findClip(project, id)!
    const track = trackOfClip(project, id)!
    const edge = (e.target as HTMLElement).dataset.edge
    let ids: ReadonlySet<string> = ui.clipIds
    if (e.shiftKey) {
      const next = new Set(ids)
      if (!next.delete(id)) next.add(id)
      ids = next
    } else if (!ids.has(id)) ids = new Set([id])
    store.select({ clipIds: ids, trackId: track.id, openClip: ids.has(id) ? id : ui.openClip, focus: 'arrangement' })
    if (!ids.has(id)) return
    const gesture = newGesture()
    const from = beatAt(e.clientX)
    if (edge) {
      const one = new Set([id])
      drag(e, (m) => {
        const by = beatAt(m.clientX) - from
        store.edit((p) => updateClips(p, one, (c) => (edge === 'left' ? trimStart(c, snap(clip.start + by)) : trimEnd(c, snap(clipEnd(clip) + by)))), gesture)
      })
      return
    }
    drag(e, (m) => {
      const to = snap(clip.start + beatAt(m.clientX) - from)
      const over = document.elementsFromPoint(m.clientX, m.clientY).map((el) => (el as HTMLElement).dataset?.row).find(Boolean)
      store.edit((p) => {
        const now = findClip(p, id)
        const row = p.tracks.findIndex((t) => t.clips.some((c) => c.id === id))
        return now ? moveClips(p, ids, to - now.start, over === undefined ? 0 : Number(over) - row) : p
      }, gesture)
      const trackId = trackOfClip(store.project, id)?.id
      if (trackId && trackId !== store.ui.trackId) store.select({ trackId })
    }, (moved) => { if (!moved && !e.shiftKey) select([id]) })
  }

  const pressLane = (e: PointerEvent, trackId: string) => {
    store.select({ trackId, clipIds: e.shiftKey ? store.ui.clipIds : new Set(), focus: 'arrangement' })
    const box = content.current!.getBoundingClientRect()
    const [x0, y0] = [e.clientX - box.left, e.clientY - box.top]
    const before = store.ui.clipIds
    drag(e, (m) => {
      const now = content.current!.getBoundingClientRect()
      const [x1, y1] = [m.clientX - now.left, m.clientY - now.top]
      const area = { x: Math.max(HEADER, Math.min(x0, x1)), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
      setMarquee(area)
      const caught = [...content.current!.querySelectorAll<HTMLElement>('[data-clip]')].filter((el) => {
        const r = el.getBoundingClientRect()
        const [left, top] = [r.left - now.left, r.top - now.top]
        return left < area.x + area.w && left + r.width > area.x && top < area.y + area.h && top + r.height > area.y
      })
      select([...before, ...caught.map((el) => el.dataset.clip!)])
    }, () => setMarquee(null))
  }

  const press = (e: PointerEvent) => {
    if (e.button !== 0) return
    const el = e.target as HTMLElement
    const clip = el.closest<HTMLElement>('[data-clip]')
    const lane = el.closest<HTMLElement>('[data-track]')
    if (clip) pressClip(e, clip.dataset.clip!)
    else if (lane) pressLane(e, lane.dataset.track!)
  }
  const doublePress = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement
    const clip = el.closest<HTMLElement>('[data-clip]')
    const lane = el.closest<HTMLElement>('[data-track]')
    if (clip) store.select({ openClip: clip.dataset.clip!, tab: 'roll', focus: 'roll' })
    else if (lane) {
      const made = newClip(Math.floor(beatAt(e.clientX) / bar) * bar, bar, tracks.find((t) => t.id === lane.dataset.track)!.name)
      store.edit((p) => addClip(p, lane.dataset.track!, made))
      store.select({ clipIds: new Set([made.id]), openClip: made.id, tab: 'roll', focus: 'roll' })
    }
  }

  const pressRuler = (e: PointerEvent) => {
    if (e.button !== 0) return
    const to = (x: number) => transport.seek(e.altKey ? Math.max(0, beatAt(x)) : snap(beatAt(x)))
    to(e.clientX)
    drag(e, (m) => to(m.clientX))
  }
  const pressLoop = (e: PointerEvent) => {
    if (e.button !== 0) return
    const gesture = newGesture()
    const from = beatAt(e.clientX)
    const { loop } = store.project
    const near = (beat: number) => Math.abs(beat - from) * px < 7
    // Grab an end to move it, the middle to shift the whole loop, or draw a new one.
    const mode = near(loop.start) ? 'start' : near(loop.end) ? 'end' : from > loop.start && from < loop.end ? 'move' : 'new'
    drag(e, (m) => {
      const at = beatAt(m.clientX)
      let [start, end] = [loop.start, loop.end]
      if (mode === 'start') start = Math.min(snap(at), end - grid)
      else if (mode === 'end') end = Math.max(snap(at), start + grid)
      else if (mode === 'move') { start = snap(loop.start + at - from); end = start + loop.end - loop.start }
      else [start, end] = [Math.floor(Math.max(0, Math.min(from, at)) / grid) * grid, Math.ceil(Math.max(from, at) / grid) * grid]
      store.edit((p) => ({ ...p, loop: { on: true, start: Math.max(0, start), end } }), gesture)
    }, (moved) => { if (!moved) store.edit((p) => ({ ...p, loop: { ...p.loop, on: !p.loop.on } })) })
  }

  const actions = {
    remove: () => store.edit((p) => removeClips(p, store.ui.clipIds)),
    split: () => store.edit((p) => splitClips(p, store.ui.clipIds, transport.position)),
    duplicate: () => {
      const [next, made] = duplicateClips(store.project, store.ui.clipIds)
      store.edit(() => next)
      if (made.size) select(made)
    },
    copy: () => {
      const found = store.project.tracks.flatMap((t, row) => t.clips.filter((c) => store.ui.clipIds.has(c.id)).map((clip) => ({ clip, row })))
      if (!found.length) return
      const first = Math.min(...found.map((f) => f.row)), start = Math.min(...found.map((f) => f.clip.start))
      clipboard = found.map((f) => ({ clip: { ...f.clip, start: f.clip.start - start }, row: f.row - first }))
    },
    paste: () => {
      const { project, ui } = store
      const row = project.tracks.findIndex((t) => t.id === ui.trackId)
      if (row < 0 || !clipboard.length) return
      const at = snap(transport.position)
      const made = clipboard.map((c) => ({ row: Math.min(project.tracks.length - 1, row + c.row), clip: copyClip(c.clip, at) }))
      store.edit((p) => made.reduce((p, m) => addClip(p, p.tracks[m.row].id, m.clip), p))
      select(made.map((m) => m.clip.id))
      transport.seek(at + Math.max(...clipboard.map((c) => clipEnd(c.clip))))
    },
    all: () => select(store.project.tracks.flatMap((t) => t.clips.map((c) => c.id))),
  }
  const act = useRef(actions)
  act.current = actions
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (store.ui.focus !== 'arrangement' || isTyping(e.target)) return
      const a = act.current
      const run = isCommand(e)
        ? { a: a.all, c: a.copy, x: () => { a.copy(); a.remove() }, v: a.paste, d: a.duplicate, e: a.split }[e.key.toLowerCase()]
        : { Delete: a.remove, Backspace: a.remove }[e.key]
      if (!run) return
      e.preventDefault()
      run()
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [store])

  const create = (name: string) => {
    try {
      const track = newTrack(store.project.tracks, name)
      store.edit((p) => addTrack(p, track))
      store.select({ trackId: track.id })
      requestAnimationFrame(() => scroller.current?.scrollTo({ top: 1e6 }))
    } catch (e) { store.select({ notice: (e as Error).message }) }
  }

  return (
    <section className="arrangement" aria-label="Arrangement" onPointerDownCapture={() => { if (store.ui.focus !== 'arrangement') store.select({ focus: 'arrangement' }) }}>
      <div className="toolbar">
        <select className="add-track" aria-label="Add a track" value="" onChange={(e) => { create(e.target.value); e.target.blur() }}>
          <option value="" disabled>+ Add track</option>
          {FAMILIES.map((family) => (
            <optgroup key={family} label={family}>
              {INSTRUMENTS.filter((i) => i.family === family).map(({ name }) => <option key={name}>{name}</option>)}
            </optgroup>
          ))}
        </select>
        <button className="split" onClick={actions.split} disabled={!clipIds.size} title={`Cut the selected clips at the playhead (${command('E')})`}>Split</button>
        <button className="duplicate" onClick={actions.duplicate} disabled={!clipIds.size} title={`Repeat the selected clips (${command('D')})`}>Duplicate</button>
        <button className="delete" onClick={actions.remove} disabled={!clipIds.size} title="Delete the selected clips (Delete)">Delete</button>
        <label className="field push">Snap
          <select value={snapTo} onChange={(e) => { setSnapTo(Number(e.target.value)); e.target.blur() }}>
            {SNAPS.map(([name, value]) => <option key={name} value={value}>{name}</option>)}
          </select>
        </label>
        <div className="group">
          <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.35)}>−</button>
          <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.35)}>+</button>
        </div>
      </div>
      <div className="arrange-scroll" ref={scroller}>
        <div className="arrange" ref={content} data-px={px} style={{ width: HEADER + beats * px }} onPointerDown={press} onDoubleClick={doublePress}>
          <div className="ruler-row">
            <div className="corner" style={{ width: HEADER }} />
            <div className="ruler">
              <div className="loop-strip" onPointerDown={pressLoop} title="Drag to choose the part to loop. Click to turn the loop on or off.">
                <div className={`loop-range${loop.on ? ' on' : ''}`} style={{ left: loop.start * px, width: (loop.end - loop.start) * px }} />
              </div>
              <div className="ticks" onPointerDown={pressRuler} title="Click to move the playhead">
                {Array.from({ length: Math.ceil(beats / bar / labelEvery) }, (_, i) => (
                  <span key={i} style={{ left: i * labelEvery * bar * px }}>{i * labelEvery + 1}</span>
                ))}
              </div>
            </div>
          </div>
          {tracks.map((t, row) => (
            <div className="row" key={t.id} data-row={row} style={{ height: ROW }}>
              <TrackHeader track={t} />
              <div className={`lane${t.mute ? ' muted' : ''}`} data-track={t.id}
                style={{ '--bar': `${bar * px}px`, '--beat': `${px < 9 ? bar * px : px}px` } as React.CSSProperties}>
                {t.clips.map((c) => <ClipBox key={c.id} clip={c} color={t.color} px={px} selected={clipIds.has(c.id)} open={openClip === c.id} />)}
              </div>
            </div>
          ))}
          {end === 0 && tracks.length > 0 && (
            <p className="empty" style={{ marginLeft: HEADER }}>
              Press <kbd>R</kbd> to record, or double-click a track to add a clip and draw notes.
            </p>
          )}
          {!tracks.length && <p className="empty" style={{ marginLeft: HEADER }}>Add a track to begin.</p>}
          {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          <div className="playhead" ref={playhead} />
        </div>
      </div>
    </section>
  )
}
