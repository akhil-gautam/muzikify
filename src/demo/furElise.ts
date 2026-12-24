// Beethoven, "Für Elise" (WoO 59), opening eight bars with their repeat.
// Public domain. The score is written in sixteenth notes, then shaped into a
// performance: rubato, phrased dynamics, legato fingers and overlapping pedal.
import type { DemoEvent, Piece } from './pieces.ts'

const E2 = 40, A2 = 45, E3 = 52, Gs3 = 56, A3 = 57, C4 = 60, E4 = 64, Gs4 = 68
const A4 = 69, B4 = 71, C5 = 72, D5 = 74, Ds5 = 75, E5 = 76

const PASS = 48 // sixteenths in one time through
const END = PASS * 2
const BASE_MS = 212

/** How long each sixteenth lasts, relative to the base tempo. */
function stretch(step: number): number {
  const s = step % PASS
  const last = step >= PASS
  // Each theme starts hesitantly, flows, then leans into the bar it leads to.
  const theme = [0.26, 0.12, 0.04, 0, -0.03, -0.03, 0, 0.05]
  if (s < 8) return 1 + theme[s]
  if (s >= 24 && s < 32) return 1 + theme[s - 24] * 0.7
  if (s >= 21 && s < 24) return 1 + (s - 20) * 0.05 // breathe before the theme returns
  if (s >= 41 && s < 44) return 1 + (s - 40) * (last ? 0.16 : 0.06)
  if (s >= 44) return last ? 1.55 : 1.08 + (s - 44) * 0.04
  return 1 + 0.03 * Math.sin(((s - 8) / 6) * Math.PI * 2)
}

const STARTS = [0]
for (let s = 0; s < END + 12; s++) STARTS.push(STARTS[s] + BASE_MS * stretch(Math.min(s, END - 1)))

function toMs(step: number): number {
  const whole = Math.floor(step)
  return STARTS[whole] + (step - whole) * (STARTS[whole + 1] - STARTS[whole])
}

function build(): DemoEvent[] {
  const events: DemoEvent[] = []

  /** `velocities` shapes the line; `until` is when the last finger lifts. */
  const melody = (start: number, notes: number[], velocities: number[], level: number, until?: number) =>
    notes.forEach((note, i) => {
      const at = toMs(start + i)
      // Legato: each finger lifts a little after the next key goes down.
      const end = i === notes.length - 1 && until ? until : start + i + 1.2
      events.push({ at, type: 'on', note, velocity: velocities[i] * level })
      events.push({ at: toMs(end), type: 'off', note })
    })

  /** The left hand rolls under the melody, a touch behind it and quieter. */
  const bass = (start: number, notes: number[], level: number, until: number) =>
    notes.forEach((note, i) => {
      events.push({ at: toMs(start + i) + 14 - i * 4, type: 'on', note, velocity: [0.37, 0.29, 0.32][i] * level, bass: true })
      events.push({ at: toMs(until), type: 'off', note, bass: true })
    })

  /** Changed just after the new harmony sounds, so there is never a gap. */
  const pedal = (from: number, to: number) => {
    events.push({ at: toMs(from + 0.55), type: 'pedal', down: true })
    events.push({ at: toMs(to + 0.2), type: 'pedal', down: false })
  }

  const theme = [E5, Ds5, E5, Ds5, E5, B4, D5, C5]
  const themeShape = [0.44, 0.40, 0.45, 0.41, 0.50, 0.42, 0.48, 0.45]
  const rising = [0.35, 0.39, 0.45]
  const aMinor = [A2, E3, A3]
  const eMajor = [E2, E3, Gs3]

  for (const t of [0, PASS]) {
    const level = t === 0 ? 1 : 0.88 // the repeat is more inward
    for (const [phrase, answer, shape] of [
      [t, [E4, Gs4, B4], rising],
      [t + 24, [E4, C5, B4], [0.36, 0.47, 0.41]],
    ] as const) {
      melody(phrase, theme, themeShape, level)
      melody(phrase + 8, [A4], [0.53], level, phrase + 10.8)
      bass(phrase + 8, aMinor, level, phrase + 11.5)
      melody(phrase + 11, [C4, E4, A4], rising, level)
      pedal(phrase + 8, phrase + 14)
      melody(phrase + 14, [B4], [0.52], level, phrase + 16.8)
      bass(phrase + 14, eMajor, level, phrase + 17.5)
      melody(phrase + 17, [...answer], [...shape], level)
      pedal(phrase + 14, phrase + 20)
    }
    melody(t + 20, [C5], [0.55], level, t + 22.8)
    bass(t + 20, aMinor, level, t + 23.5)
    melody(t + 23, [E4], [0.35], level)
    pedal(t + 20, t + 24)

    const last = t === PASS
    const release = last ? END + 6 : t + 47.8
    melody(t + 44, [A4], [last ? 0.4 : 0.46], level, release)
    bass(t + 44, aMinor, level * (last ? 0.85 : 1), release)
    pedal(t + 44, last ? END + 7 : t + 48)
  }
  return events.sort((a, b) => a.at - b.at)
}

/** Rubato aside, a sixteenth is a quarter of a beat. */
function toBeat(ms: number) {
  const step = STARTS.findLastIndex((start) => start <= ms)
  const span = (STARTS[step + 1] ?? STARTS[step] + BASE_MS) - STARTS[step]
  return (step + (ms - STARTS[step]) / span) / 4
}

export const FUR_ELISE: Piece = {
  name: 'Für Elise', score: build(), toBeat, grid: 1 / 4, bpm: Math.round(60_000 / (BASE_MS * 4)), beatsPerBar: 3, length: END / 4 + 3,
}
