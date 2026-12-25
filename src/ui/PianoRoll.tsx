import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { findClip, instrumentOf, trackOfClip, type Clip, type Note } from '../project/model.ts'
import type { Input } from '../api/index.ts'
import { command, drag, isCommand, isTyping, newGesture, useFrame, useSong, useStudio, useUi } from './studio.tsx'

const HIGH = 108, LOW = 21
const ROW = 14, RULER = 20, LANE = 62
const GRIDS = [['1/4', 1], ['1/8', 0.5], ['1/8 triplet', 1 / 3], ['1/16', 0.25], ['1/16 triplet', 1 / 6], ['1/32', 0.125], ['Off', 0.01]] as const
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const isBlack = (p: number) => NAMES[p % 12].length > 1
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))

export function PianoRoll() {
  const open = useUi((u) => u.openClip)
  const track = useSong((p) => (open ? trackOfClip(p, open) : undefined))
  const clip = useSong((p) => findClip(p, open))
  if (!clip || !track) return <p className="empty">Click a clip above to see its notes here, or double-click a track to make a new one.</p>
  return <Roll key={clip.id} clip={clip} trackId={track.id} />
}

function Roll({ clip, trackId }: { clip: Clip; trackId: string }) {
  const { store, transport, act } = useStudio()
  const track = useSong((p) => p.tracks.find((t) => t.id === trackId)!)
  const bar = useSong((p) => p.beatsPerBar)
  const clipId = clip.id
  const instrument = instrumentOf(track)
  const names = instrument.drums?.names
  const KEYS = names ? 116 : 52
  const tool = useUi((u) => u.tool)
  const grid = useUi((u) => u.grid)
  const [fits] = useState(() => clamp(900 / clip.length, 28, 90))
  const px = useUi((u) => u.rollZoom) ?? fits
  const chosen = useUi((u) => u.noteIds)
  const setChosen = (ids: Iterable<string>) => act('select', { noteIds: [...ids] })
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  /** New notes take the length and loudness of the last one touched. */
  const last = useRef({ length: 0.5, velocity: 0.7 })

  const visible = useMemo(() => clip.notes.filter((n) => n.start >= clip.offset - 1e-6 && n.start < clip.offset + clip.length - 1e-6), [clip])
  const width = KEYS + (clip.length + bar) * px
  const height = RULER + (HIGH - LOW + 1) * ROW + LANE

  // Start with the notes, or the middle of the instrument, in view.
  useEffect(() => {
    const pitches = visible.map((n) => n.pitch).sort((a, b) => a - b)
    const middle = pitches.length ? pitches[pitches.length >> 1] : clamp((instrument.range[0] + instrument.range[1]) / 2, 48, 66)
    const s = scroller.current!
    s.scrollTop = (HIGH - middle + 0.5) * ROW - (s.clientHeight - RULER - LANE) / 2
    // Only when a clip is opened: this must not jump about during editing.
  }, [])

  /** Gives notes new values. */
  const update = (notes: Input<'update_notes'>['notes'], gesture: string) => act('update_notes', { clipId, notes }, gesture)
  const picked = () => clip.notes.filter((n) => chosen.has(n.id))

  // Drawing. Positions are in the canvas; the scroller moves what it shows.
  const drawn = useRef<unknown[]>([])
  useFrame(() => {
    const s = scroller.current!, c = canvas.current!
    const [w, h] = [s.clientWidth, s.clientHeight]
    const [sx, sy] = [s.scrollLeft, s.scrollTop]
    const head = transport.position - clip.start
    const ratio = devicePixelRatio
    const state = [w, h, sx, sy, head, ratio, clip, chosen, px, grid, bar, marquee, track.color, instrument]
    if (state.every((v, i) => v === drawn.current[i])) return
    drawn.current = state
    if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) {
      c.width = Math.round(w * ratio)
      c.height = Math.round(h * ratio)
      c.style.width = `${w}px`
      c.style.height = `${h}px`
    }
    const g = c.getContext('2d')!
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    const X = (beat: number) => KEYS + beat * px - sx
    const Y = (pitch: number) => RULER + (HIGH - pitch) * ROW - sy
    const floor = h - LANE
    g.fillStyle = '#1b1e21'
    g.fillRect(0, 0, w, h)
    const rows = Array.from({ length: Math.ceil((floor - RULER) / ROW) + 1 }, (_, i) => HIGH - Math.floor(sy / ROW) - i).filter((p) => p >= LOW)
    for (const p of rows) {
      const beyond = p < instrument.range[0] || p > instrument.range[1] || (names && !names[p])
      g.fillStyle = beyond ? '#141618' : isBlack(p) ? '#1f2226' : '#25292d'
      g.fillRect(KEYS, Y(p), w, ROW - 1)
    }
    // Grid, as fine as there is room for.
    const step = [grid, 0.5, 1].find((v) => v >= grid && v * px >= 7) ?? bar
    const first = Math.max(0, Math.floor(sx / px / step))
    const origin = clip.start // bar lines belong to the song, not to the clip
    for (let i = first; X(i * step) < w; i++) {
      const beat = i * step
      const inBar = (((origin + beat) % bar) + 1e-6) % bar
      g.fillStyle = inBar < 2e-5 ? '#5a6067' : inBar % 1 < 2e-5 ? '#3a3f45' : '#2d3135'
      g.fillRect(Math.round(X(beat)), RULER, 1, h - RULER)
    }
    const stop = X(clip.length)
    g.fillStyle = 'rgba(0,0,0,.42)'
    g.fillRect(Math.max(KEYS, stop), RULER, w, h)

    // Notes, then their loudness along the bottom.
    g.save()
    g.beginPath()
    g.rect(KEYS, RULER, w - KEYS, floor - RULER)
    g.clip()
    for (const n of visible) {
      const x = X(n.start - clip.offset), y = Y(n.pitch), wide = Math.max(3, n.length * px - 1)
      if (x > w || x + wide < KEYS || y > floor || y + ROW < RULER) continue
      g.globalAlpha = 0.4 + 0.6 * n.velocity
      g.fillStyle = track.color
      g.fillRect(x, y + 0.5, wide, ROW - 2)
      g.globalAlpha = 1
      if (chosen.has(n.id)) {
        g.strokeStyle = '#fff'
        g.lineWidth = 1.5
        g.strokeRect(x + 0.75, y + 1.25, wide - 1.5, ROW - 3.5)
      }
    }
    if (marquee) {
      g.fillStyle = 'rgba(255,255,255,.08)'
      g.strokeStyle = 'rgba(255,255,255,.6)'
      g.lineWidth = 1
      g.fillRect(marquee.x - sx, marquee.y - sy, marquee.w, marquee.h)
      g.strokeRect(marquee.x - sx, marquee.y - sy, marquee.w, marquee.h)
    }
    g.restore()
    g.fillStyle = '#17191c'
    g.fillRect(0, floor, w, LANE)
    g.fillStyle = '#373b41'
    g.fillRect(0, floor, w, 1)
    g.save()
    g.beginPath()
    g.rect(KEYS, floor, w - KEYS, LANE)
    g.clip()
    for (const n of visible) {
      const x = X(n.start - clip.offset)
      if (x > w || x < KEYS - 6) continue
      const tall = n.velocity * (LANE - 10)
      g.fillStyle = chosen.has(n.id) ? '#fff' : track.color
      g.fillRect(x, h - tall, 2, tall)
      g.fillRect(x - 2, h - tall - 2, 6, 4)
    }
    g.restore()

    // Ruler and keys stay in place.
    g.fillStyle = '#222529'
    g.fillRect(0, 0, w, RULER)
    g.font = '11px system-ui, sans-serif'
    g.textBaseline = 'middle'
    g.fillStyle = '#a3a6aa'
    for (let b = Math.ceil(origin / bar - 1e-6); X(b * bar - origin) < w; b++) {
      const x = X(b * bar - origin)
      if (x >= KEYS - 4) g.fillText(String(b + 1), x + 4, RULER / 2 + 1)
    }
    g.save()
    g.beginPath()
    g.rect(0, RULER, KEYS, floor - RULER)
    g.clip()
    for (const p of rows) {
      const beyond = p < instrument.range[0] || p > instrument.range[1]
      g.fillStyle = names ? (names[p] ? '#2d3136' : '#1b1e21') : isBlack(p) ? '#202225' : beyond ? '#b9b6af' : '#f3f0e8'
      g.fillRect(0, Y(p), KEYS - 1, ROW - 1)
      if (names?.[p]) { g.fillStyle = '#eceae4'; g.fillText(names[p], 6, Y(p) + ROW / 2, KEYS - 12) }
      else if (!names && p % 12 === 0) { g.fillStyle = '#1f1e1b'; g.fillText(`C${p / 12 - 1}`, KEYS - 24, Y(p) + ROW / 2) }
    }
    g.restore()
    g.fillStyle = '#17191c'
    g.fillRect(0, floor + 1, KEYS, LANE)
    g.fillRect(0, 0, KEYS, RULER)
    g.fillStyle = '#a3a6aa'
    g.fillText('Velocity', 6, floor + 14, KEYS - 8)
    if (head >= 0 && X(head) >= KEYS) {
      g.fillStyle = '#fff'
      g.fillRect(X(head), 0, 1.5, h)
    }
    if (transport.state.playing && head >= 0 && head <= clip.length && (X(head) > w - 30 || X(head) < KEYS)) s.scrollLeft = Math.max(0, head * px - 60)
  })

  // What is under the pointer.
  const locate = (e: { clientX: number; clientY: number }) => {
    const s = scroller.current!
    const box = canvas.current!.getBoundingClientRect()
    const x = e.clientX - box.left, y = e.clientY - box.top
    return {
      x, y, sx: s.scrollLeft, sy: s.scrollTop, height: box.height,
      beat: (x - KEYS + s.scrollLeft) / px, // from the visible start of the clip
      pitch: clamp(HIGH - Math.floor((y - RULER + s.scrollTop) / ROW), LOW, HIGH),
      area: y < RULER ? 'ruler' as const : y > box.height - LANE ? 'velocity' as const : x < KEYS ? 'keys' as const : 'notes' as const,
    }
  }
  const noteAt = (at: ReturnType<typeof locate>) => {
    if (at.area !== 'notes') return null
    const beat = at.beat + clip.offset
    const note = visible.findLast((n) => n.pitch === at.pitch && beat >= n.start - 1 / px && beat <= n.start + Math.max(n.length, 4 / px))
    if (!note) return null
    const edge = (n: Note) => (n.start + n.length - beat) * px
    return { note, end: edge(note) < Math.min(8, (note.length * px) / 3) }
  }

  const snap = (beat: number) => Math.round((clip.start + beat) / grid) * grid - clip.start
  const snapDown = (beat: number) => Math.floor((clip.start + beat) / grid + 1e-6) * grid - clip.start

  const press = (e: PointerEvent) => {
    const at = locate(e)
    const gesture = newGesture()
    e.preventDefault()
    ;(document.activeElement as HTMLElement | null)?.blur()
    if (e.button === 2) {
      const hit = noteAt(at)
      if (hit) act('delete_notes', { clipId, noteIds: [hit.note.id] })
      return
    }
    if (e.button !== 0) return
    if (at.area === 'ruler') {
      const to = (m: { clientX: number; clientY: number }) => act('seek', { beat: clip.start + Math.max(0, snap(locate(m).beat)) })
      to(e)
      return drag(e, to)
    }
    if (at.area === 'keys') {
      let pitch = at.pitch
      act('press_key', { pitch })
      return drag(e, (m) => {
        const next = locate(m).pitch
        if (next === pitch) return
        act('release_key', { pitch })
        act('press_key', { pitch: pitch = next })
      }, () => act('release_key', { pitch }))
    }
    if (at.area === 'velocity') {
      const paint = (from: number, m: { clientX: number; clientY: number }) => {
        const now = locate(m)
        const velocity = clamp((now.height - now.y) / (LANE - 10), 0.02, 1)
        const [a, b] = [Math.min(from, now.beat) - 5 / px + clip.offset, Math.max(from, now.beat) + 5 / px + clip.offset]
        let near = visible.filter((n) => n.start >= a && n.start <= b)
        // In a chord, only the selected notes change if any are selected.
        if (near.some((n) => chosen.has(n.id))) near = near.filter((n) => chosen.has(n.id))
        if (near.length) update(near.map(({ id }) => ({ id, velocity })), gesture)
        last.current.velocity = velocity
        return now.beat
      }
      let from = paint(at.beat, e)
      return drag(e, (m) => { from = paint(from, m) })
    }

    const hit = noteAt(at)
    if (hit) {
      const { note } = hit
      let group = chosen
      if (e.shiftKey) {
        const next = new Set(chosen)
        if (!next.delete(note.id)) next.add(note.id)
        setChosen(next)
        return
      }
      if (!group.has(note.id)) setChosen(group = new Set([note.id]))
      const all = clip.notes.filter((n) => group.has(n.id))
      last.current = { length: note.length, velocity: note.velocity }
      transport.preview(note.pitch, note.velocity)
      if (hit.end) {
        drag(e, (m) => {
          const end = snap(note.start - clip.offset + note.length + locate(m).beat - at.beat) + clip.offset
          const by = Math.max(grid * 0.5, end - note.start) - note.length
          last.current.length = Math.max(0.05, note.length + by)
          update(all.map((n) => ({ id: n.id, length: Math.max(0.05, n.length + by) })), gesture)
        })
        return
      }
      let heard = note.pitch
      drag(e, (m) => {
        const now = locate(m)
        const lowest = Math.min(...all.map((n) => n.start)) - clip.offset
        const by = Math.max(-lowest, snap(note.start - clip.offset + now.beat - at.beat) + clip.offset - note.start)
        const up = clamp(now.pitch - at.pitch, LOW - Math.min(...all.map((n) => n.pitch)), HIGH - Math.max(...all.map((n) => n.pitch)))
        update(all.map((n) => ({ id: n.id, start: Math.max(0, n.start + by), pitch: n.pitch + up })), gesture)
        if (note.pitch + up !== heard) transport.preview(heard = note.pitch + up, note.velocity)
      }, (moved) => { if (!moved) setChosen(new Set([note.id])) })
      return
    }

    if (tool === 'draw' && !e.shiftKey) {
      const start = Math.max(0, snapDown(at.beat)) + clip.offset
      const note = { start, pitch: at.pitch, ...last.current }
      const id = act('add_notes', { clipId, notes: [note] }, gesture)?.noteIds[0]
      if (!id) return
      transport.preview(note.pitch, note.velocity)
      drag(e, (m) => {
        const length = Math.max(Math.max(grid, 0.05), snap(locate(m).beat) + clip.offset - start)
        last.current.length = length
        update([{ id, length }], gesture)
      })
      return
    }

    const kept = e.shiftKey ? chosen : new Set<string>()
    setChosen(kept)
    const [x0, y0] = [at.x + at.sx, at.y + at.sy]
    drag(e, (m) => {
      const now = locate(m)
      const [x1, y1] = [now.x + now.sx, now.y + now.sy]
      const area = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
      setMarquee(area)
      const [from, to] = [(area.x - KEYS) / px + clip.offset, (area.x + area.w - KEYS) / px + clip.offset]
      const [top, bottom] = [HIGH - Math.floor((area.y - RULER) / ROW), HIGH - Math.floor((area.y + area.h - RULER) / ROW)]
      setChosen(new Set([...kept, ...visible.filter((n) => n.start < to && n.start + n.length > from && n.pitch <= top && n.pitch >= bottom).map((n) => n.id)]))
    }, () => setMarquee(null))
  }

  const hover = (e: PointerEvent) => {
    if (e.buttons) return
    const at = locate(e)
    const hit = noteAt(at)
    canvas.current!.style.cursor = hit ? (hit.end ? 'ew-resize' : 'move') : at.area === 'notes' ? (tool === 'draw' ? 'crosshair' : 'default')
      : at.area === 'velocity' ? 'ns-resize' : 'pointer'
  }

  const nudge = (beats: number, pitches: number) => {
    const notes = picked()
    if (!notes.length) return
    if (notes.some((n) => n.pitch + pitches < LOW || n.pitch + pitches > HIGH)) return
    act('move_notes', { clipId, beats, semitones: pitches })
    if (pitches) transport.preview(notes[0].pitch + pitches, notes[0].velocity)
  }
  const actions = {
    remove: () => { if (chosen.size) act('delete_notes', { clipId }) },
    all: () => setChosen(new Set(visible.map((n) => n.id))),
    copy: () => { if (chosen.size) act('copy_notes', { clipId }) },
    cut: () => { if (chosen.size) act('cut_notes', { clipId }) },
    paste: () => act('paste_notes', { clipId, at: clip.start + Math.max(0, snap(transport.position - clip.start)) }),
    duplicate: () => { if (chosen.size) act('duplicate_notes', { clipId, grid }) },
    quantize: () => act('quantize_notes', { clipId, grid: grid === 0.01 ? 0.25 : grid }),
    nudge,
  }
  const latest = useRef(actions)
  latest.current = actions
  const gridRef = useRef(grid)
  gridRef.current = grid
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (store.ui.focus !== 'roll' || isTyping(e.target)) return
      const a = latest.current
      const slider = e.target instanceof HTMLInputElement
      const run = isCommand(e)
        ? { a: a.all, c: a.copy, x: a.cut, v: a.paste, d: a.duplicate }[e.key.toLowerCase()]
        : slider ? undefined : {
          Delete: a.remove, Backspace: a.remove, Escape: () => setChosen(new Set()),
          ArrowLeft: () => a.nudge(-gridRef.current, 0), ArrowRight: () => a.nudge(gridRef.current, 0),
          ArrowUp: () => a.nudge(0, e.shiftKey ? 12 : 1), ArrowDown: () => a.nudge(0, e.shiftKey ? -12 : -1),
        }[e.key]
      if (!run) return
      e.preventDefault()
      run()
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [store])

  const zoom = (factor: number) => {
    const next = clamp(px * factor, 8, 400)
    const s = scroller.current!
    const middle = (s.scrollLeft + s.clientWidth / 2 - KEYS) / px
    act('set_view', { rollZoom: next })
    requestAnimationFrame(() => { s.scrollLeft = middle * next + KEYS - s.clientWidth / 2 })
  }
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  useEffect(() => {
    const s = scroller.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomRef.current(Math.exp(-e.deltaY * 0.01))
    }
    s.addEventListener('wheel', wheel, { passive: false })
    return () => s.removeEventListener('wheel', wheel)
  }, [])

  return (
    <div className="roll" onPointerDownCapture={() => { if (store.ui.focus !== 'roll') { act('select', { trackId }); act('set_view', { focus: 'roll' }) } }}>
      <div className="toolbar">
        <div className="choices" role="group" aria-label="Tool">
          <button aria-pressed={tool === 'draw'} onClick={() => act('set_view', { tool: 'draw' })} title="Click to add notes, drag to move them, right-click to delete">Draw</button>
          <button aria-pressed={tool === 'select'} onClick={() => act('set_view', { tool: 'select' })} title="Drag around notes to select them">Select</button>
        </div>
        <label className="field">Grid
          <select value={grid} onChange={(e) => { act('set_view', { grid: Number(e.target.value) }); e.target.blur() }}>
            {GRIDS.map(([name, value]) => <option key={name} value={value}>{name}</option>)}
          </select>
        </label>
        <button className="quantize" onClick={actions.quantize} title="Move the selected notes, or all of them, onto the grid">Quantize</button>
        <span className="roll-status">
          {chosen.size ? `${chosen.size} selected` : `${visible.length} ${visible.length === 1 ? 'note' : 'notes'}`}
          <span className="wide"> · {command('A')} all, {command('D')} repeat, arrows move, right-click deletes</span>
        </span>
        <div className="group push">
          <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.35)}>−</button>
          <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.35)}>+</button>
        </div>
      </div>
      <div className="roll-scroll" ref={scroller}>
        <div style={{ width, height }}>
          <canvas ref={canvas} role="img" aria-label={`Piano roll of ${clip.name}: ${visible.length} notes`}
            onPointerDown={press} onPointerMove={hover} onContextMenu={(e) => e.preventDefault()} />
        </div>
      </div>
    </div>
  )
}
