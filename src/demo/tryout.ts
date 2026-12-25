// Plays demo pieces on the selected track, to try out its instrument.
import { instrumentOf } from '../project/model.ts'
import type { Store } from '../project/store.ts'
import type { Transport } from '../project/transport.ts'
import { arrangeFor, PIECES } from './pieces.ts'
import { playDemo, type Playback } from './player.ts'

export function createTryout(store: Store, transport: Transport) {
  let playback: Playback | null = null
  const instrument = () => {
    const track = store.project.tracks.find((t) => t.id === store.ui.trackId)
    return track && instrumentOf(track)
  }
  const events = () => {
    const now = instrument()
    return now ? arrangeFor(now, PIECES.find((p) => p.name === store.ui.piece)) : []
  }
  const stop = () => {
    const was = playback
    playback = null
    was?.stop()
    if (store.ui.piecePlaying) store.select({ piecePlaying: false })
  }

  // Another instrument carries on from the same moment.
  let playing = instrument()
  store.subscribe(() => {
    const now = instrument()
    if (now === playing) return
    playing = now
    playback?.switchTo(events())
  })

  return {
    stop,
    async play(name: string) {
      stop()
      // Browsers slow timers in hidden tabs, which would wreck the rhythm.
      if (document.hidden) throw new Error('The Muzikify tab is hidden, and demo pieces need it visible. Bring it to the front, or use add_piece and play.')
      store.select({ piece: name, piecePlaying: true })
      // Assigned before waiting, so stopping also works while audio is starting.
      let cancelled = false
      playback = { stop: () => { cancelled = true }, switchTo: () => {} }
      await transport.engine.resume()
      if (!cancelled) playback = playDemo(events(), transport, stop)
    },
  }
}
