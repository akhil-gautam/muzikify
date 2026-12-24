// General MIDI programs, and the closest instrument for each.
const GROUPS: [string, number][] = [
  ['Grand piano', 4], ['Electric piano', 2], ['Harpsichord', 1], ['Electric piano', 1],
  ['Celesta', 1], ['Glockenspiel', 1], ['Music box', 1], ['Vibraphone', 1], ['Marimba', 1], ['Xylophone', 1], ['Tubular bells', 1], ['Hammered dulcimer', 1],
  ['Tonewheel organ', 3], ['Pipe organ', 2], ['Accordion', 1], ['Harmonica', 1], ['Accordion', 1],
  ['Classical guitar', 1], ['Steel-string guitar', 1], ['Electric guitar', 6],
  ['Double bass', 1], ['Electric bass', 5], ['Synth bass', 2],
  ['Violin', 1], ['Viola', 1], ['Cello', 1], ['Double bass', 1], ['String ensemble', 2], ['Harp', 1], ['Timpani', 1],
  ['String ensemble', 4], ['Choir', 3], ['String ensemble', 1],
  ['Trumpet', 1], ['Trombone', 1], ['Tuba', 1], ['Trumpet', 1], ['French horn', 1], ['Trumpet', 1], ['Trombone', 2],
  ['Alto saxophone', 2], ['Tenor saxophone', 2], ['Oboe', 1], ['English horn', 1], ['Bassoon', 1], ['Clarinet', 1],
  ['Piccolo', 1], ['Flute', 1], ['Recorder', 1], ['Pan flute', 2], ['Shakuhachi', 1], ['Recorder', 2],
  ['Synth lead', 8], ['Synth pad', 16],
  ['Sitar', 1], ['Banjo', 1], ['Shamisen', 1], ['Koto', 1], ['Kalimba', 1], ['Bansuri', 1], ['Violin', 1], ['Oboe', 1],
  ['Glockenspiel', 1], ['Hand percussion', 1], ['Steelpan', 1], ['Hand percussion', 1], ['Drum kit', 4], ['Synth pad', 8],
]
export const GM: string[] = GROUPS.flatMap(([name, count]) => Array<string>(count).fill(name))

/** Instruments General MIDI does not have, as the program most like them. */
const NEAREST: Record<string, number> = {
  Erhu: 110, Ukulele: 24, Mandolin: 25, Oud: 24, Pipa: 107, Duduk: 68, Handpan: 114, Theremin: 80, Tabla: 116,
}

export const programOf = (instrument: string) => {
  const found = GM.indexOf(instrument)
  return found >= 0 ? found : NEAREST[instrument] ?? 0
}
