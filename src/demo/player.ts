import type { DemoEvent } from './pieces.ts'

interface Output {
  noteOn(note: number, velocity: number): void
  noteOff(note: number): void
  sustain(down: boolean): void
}

export interface Playback {
  /** Stops and releases everything. */
  stop(): void
  /** Carries on from the same moment with another arrangement. */
  switchTo(events: DemoEvent[]): void
}

/** Plays events in real time. */
export function playDemo(events: DemoEvent[], out: Output, onEnd: () => void): Playback {
  const sounding = new Set<number>()
  const start = performance.now() + 50
  let index = 0
  let timer = 0

  const tick = () => {
    // Measured from the start, so late timers never add up to tempo drift.
    const now = performance.now() - start
    while (index < events.length && events[index].at <= now) {
      const e = events[index++]
      if (e.type === 'pedal') out.sustain(e.down)
      else if (e.type === 'on') {
        sounding.add(e.note)
        out.noteOn(e.note, e.velocity)
      } else {
        sounding.delete(e.note)
        out.noteOff(e.note)
      }
    }
    if (index < events.length) timer = window.setTimeout(tick, events[index].at - now)
    else onEnd()
  }
  tick()

  const release = () => {
    clearTimeout(timer)
    sounding.forEach((note) => out.noteOff(note))
    sounding.clear()
    out.sustain(false)
  }

  return {
    stop: release,
    switchTo(next) {
      release()
      events = next
      const now = performance.now() - start
      index = events.findIndex((e) => e.at > now)
      if (index < 0) index = events.length
      tick()
    },
  }
}
