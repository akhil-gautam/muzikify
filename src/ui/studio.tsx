// Shared pieces of the interface: access to the song, dragging, icons, menus.
import { createContext, use, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react'
import type { Act } from '../api/index.ts'
import type { Project } from '../project/model.ts'
import { useStore, type State, type StoreView } from '../project/store.ts'
import type { TransportState, TransportView } from '../project/transport.ts'

/**
 * What the interface works with. The song and playback can only be read here:
 * every change goes through `act`, which runs a command from src/api. That is
 * what keeps everything the interface can do available over the API and MCP.
 */
export interface Studio { store: StoreView; transport: TransportView; act: Act }
export const StudioContext = createContext<Studio | null>(null)
export const useStudio = () => use(StudioContext)!

export const useSong = <T,>(pick: (p: Project) => T) => useStore(useStudio().store, (s) => pick(s.project))
export const useUi = <T,>(pick: (ui: State['ui']) => T) => useStore(useStudio().store, (s) => pick(s.ui))
export function useTransport<T>(pick: (s: TransportState) => T) {
  const { transport } = useStudio()
  return useSyncExternalStore(transport.subscribe, () => pick(transport.state))
}

/** Runs before every screen refresh, for things that move without re-rendering. */
export function useFrame(draw: () => void) {
  const latest = useRef(draw)
  latest.current = draw
  useEffect(() => {
    let frame = 0
    const tick = () => { latest.current(); frame = requestAnimationFrame(tick) }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [])
}

/** Follows the pointer from a press until it is let go, wherever it goes. */
export function drag(e: PointerEvent, move: (e: globalThis.PointerEvent) => void, end: (moved: boolean) => void = () => {}) {
  const { pointerId, clientX, clientY } = e
  let moved = false
  const onMove = (m: globalThis.PointerEvent) => {
    if (m.pointerId !== pointerId) return
    // Ignore the tiny movements of a plain click.
    if (!moved && Math.hypot(m.clientX - clientX, m.clientY - clientY) < 3) return
    moved = true
    move(m)
  }
  const onEnd = (u: globalThis.PointerEvent) => {
    if (u.pointerId !== pointerId) return
    removeEventListener('pointermove', onMove)
    removeEventListener('pointerup', onEnd)
    removeEventListener('pointercancel', onEnd)
    end(moved)
  }
  addEventListener('pointermove', onMove)
  addEventListener('pointerup', onEnd)
  addEventListener('pointercancel', onEnd)
}

let gestures = 0
/** A name for one drag, so that all of it undoes together. */
export const newGesture = () => `drag ${++gestures}`

/** Typing in a field, where keys must not act as shortcuts. */
export const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ? !['range', 'checkbox', 'button'].includes(target.type)
    : target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
export const command = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`)
export const isCommand = (e: KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey)

const PATHS = {
  start: 'M4 3h2v10H4zM13 3v10L6.5 8z',
  play: 'M4 2.5v11L13.5 8z',
  stop: 'M3.5 3.5h9v9h-9z',
  record: 'M8 3a5 5 0 1 1 0 10A5 5 0 0 1 8 3z',
  loop: 'M5 3h6a4 4 0 0 1 0 8H8v2.5L4 10.2 8 7v2.4h3a2.4 2.4 0 0 0 0-4.8H5a2.4 2.4 0 0 0-1.9 3.9l-1.2 1A4 4 0 0 1 5 3z',
  metronome: 'M6 2h4l3 12H3zm1.2 1.6L5 12.4h6l-1-4L7.6 11 6.5 10l3.1-3.3-.8-3.1z',
  undo: 'M6 3 2 6.5 6 10V7.6h4a2.2 2.2 0 0 1 0 4.4H6v1.6h4a3.8 3.8 0 0 0 0-7.6H6z',
  redo: 'm10 3 4 3.5L10 10V7.6H6A2.2 2.2 0 0 0 6 12h4v1.6H6A3.8 3.8 0 0 1 6 6h4z',
  more: 'M3 6.8a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zm5 0a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zm5 0a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z',
}
export const Icon = ({ name }: { name: keyof typeof PATHS }) =>
  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true"><path d={PATHS[name]} fillRule="evenodd" /></svg>

/** A button that opens a list. `children` is only made while it is open. */
export function Menu({ label, title, children }: { label: ReactNode; title: string; children: () => ReactNode }) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(null) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null) }
    addEventListener('pointerdown', away, true)
    addEventListener('wheel', away, true)
    addEventListener('keydown', key)
    return () => {
      removeEventListener('pointerdown', away, true)
      removeEventListener('wheel', away, true)
      removeEventListener('keydown', key)
    }
  }, [open])
  return (
    <div className="menu" ref={root}>
      <button aria-haspopup="menu" aria-expanded={!!open} title={title} aria-label={title}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          setOpen(open ? null : { x: Math.min(box.left, innerWidth - 270), y: Math.min(box.bottom + 4, innerHeight - 180) })
        }}>
        {label}
      </button>
      {open && (
        <div className="menu-list" role="menu" style={{ left: open.x, top: open.y, maxHeight: innerHeight - open.y - 10 }} onClick={() => setOpen(null)}>
          {children()}
        </div>
      )}
    </div>
  )
}
export const MenuItem = ({ onClick, hint, disabled, children }: { onClick(): void; hint?: string; disabled?: boolean; children: ReactNode }) =>
  <button role="menuitem" onClick={onClick} disabled={disabled}><span>{children}</span>{hint && <kbd>{hint}</kbd>}</button>

/** A text or number field that applies on Enter or when left. Escape puts the old value back. */
export function Field({ value, onCommit, className, label, type = 'text', width }: {
  value: string; onCommit(value: string): void; className?: string; label: string; type?: 'text' | 'number'; width?: number
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const done = () => {
    if (draft !== null && draft.trim() && draft !== value) onCommit(draft.trim())
    setDraft(null)
  }
  return (
    <input className={className} type="text" inputMode={type === 'number' ? 'decimal' : 'text'} aria-label={label} title={label} style={{ width }}
      value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()} onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') { setDraft(null); const el = e.currentTarget; setTimeout(() => el.blur()) }
        if (type === 'number' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault()
          setDraft(null)
          onCommit(String(Number(draft ?? value) + (e.key === 'ArrowUp' ? 1 : -1)))
        }
      }} />
  )
}

export const toPercent = (peak: number) =>
  Math.max(0, Math.min(100, ((20 * Math.log10(Math.max(peak, 1e-6)) + 60) / 60) * 100))

/** Fader travel, 0 to 1, against gain. Three quarters of the way up is 0 dB. */
export const toGain = (fader: number) => (fader / 0.75) ** 3
export const toFader = (gain: number) => 0.75 * Math.cbrt(gain)
export const showDb = (gain: number) => (gain < 0.001 ? '−∞' : (20 * Math.log10(gain)).toFixed(1).replace('-', '−').replace(/^−0\.0$/, '0.0'))
