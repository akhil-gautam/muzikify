export interface MidiHandlers {
  noteOn(note: number, velocity: number): void
  noteOff(note: number): void
  sustain(down: boolean): void
  devices(names: string[]): void
}

export async function connectMidi(on: MidiHandlers) {
  if (!navigator.requestMIDIAccess) {
    throw new Error('This browser does not support MIDI. Try Chrome, Edge or Firefox.')
  }
  const access = await navigator.requestMIDIAccess()
  const refresh = () => {
    const inputs = [...access.inputs.values()].filter((i) => i.state === 'connected')
    for (const input of inputs) {
      input.onmidimessage = ({ data }) => {
        if (!data || data.length < 3) return
        const [status, a, b] = data
        const kind = status & 0xf0
        if (kind === 0x90 && b > 0) on.noteOn(a, b / 127)
        else if (kind === 0x80 || kind === 0x90) on.noteOff(a)
        else if (kind === 0xb0 && a === 64) on.sustain(b >= 64)
      }
    }
    on.devices(inputs.map((i) => i.name ?? 'MIDI device'))
  }
  access.onstatechange = refresh
  refresh()
}
