import { useRef, type PointerEvent } from 'react'

const FIRST = 21
const LAST = 108
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const isBlack = (n: number) => NAMES[n % 12].length > 1

let whites = 0
const KEYS = Array.from({ length: LAST - FIRST + 1 }, (_, i) => {
  const note = FIRST + i
  const black = isBlack(note)
  // White keys fill 52 columns. A black key sits on the line before the next one.
  return { note, black, column: black ? whites : whites++ }
})

interface Props {
  range: [number, number]
  names?: Record<number, string>
  active: ReadonlySet<number>
  labels: ReadonlyMap<number, string>
  onDown(note: number, velocity: number): void
  onUp(note: number): void
}

export function Keyboard({ range: [low, high], names, active, labels, onDown, onUp }: Props) {
  const pointers = useRef(new Map<number, number>())

  const move = (e: PointerEvent, starting: boolean) => {
    if (!starting && !pointers.current.has(e.pointerId)) return
    const key = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-note]')
    const note = key ? Number(key.dataset.note) : -1
    const previous = pointers.current.get(e.pointerId)
    if (note === previous) return
    if (previous !== undefined && previous >= 0) onUp(previous)
    pointers.current.set(e.pointerId, note)
    if (key) {
      const box = key.getBoundingClientRect()
      // Striking nearer the front edge of a key plays louder.
      onDown(note, 0.3 + 0.65 * Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)))
    }
  }

  const release = (e: PointerEvent) => {
    const note = pointers.current.get(e.pointerId)
    pointers.current.delete(e.pointerId)
    if (note !== undefined && note >= 0) onUp(note)
  }

  return (
    <div className="keyboard-scroll">
      <div
        className="keyboard"
        role="group"
        aria-label="88-key piano. Play with the letter keys on your keyboard."
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e, true)
        }}
        onPointerMove={(e) => move(e, false)}
        onPointerUp={release}
        onPointerCancel={release}
      >
        {KEYS.map(({ note, black, column }) => (
          <div
            key={note}
            data-note={note}
            title={names?.[note]}
            className={`key ${black ? 'black' : 'white'}${note < low || note > high ? ' beyond' : ''}${active.has(note) ? ' on' : ''}`}
            style={{ left: `${((black ? column - 0.31 : column) / 52) * 100}%` }}
          >
            <span className="hint">{labels.get(note)}</span>
            {note % 12 === 0 && <span className="octave">C{note / 12 - 1}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}
