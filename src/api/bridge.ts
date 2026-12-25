// Connects this tab to the server that offers the HTTP API and MCP
// (server/plugin.ts), so that their commands run here, on the open song.
import { putSaved, savedProjects, saveProject, type Saved } from '../project/files.ts'
import { newId, readProject, type Project } from '../project/model.ts'
import type { Store } from '../project/store.ts'
import type { Host, OutFile, SongInfo } from './command.ts'
import { command, run } from './index.ts'

/** Off when built for hosting without the server. */
const enabled = __API__

const push = (saved: Saved) => fetch(`/api/bridge/songs/${saved.id}`, { method: 'PUT', body: JSON.stringify(saved) })

/** Saves in this browser, and with the server so that the song is there when no tab is open. */
export async function saveSong(project: Project) {
  const saved = await saveProject(project)
  // The server may have been stopped. The next time it is there, syncSongs catches up.
  if (enabled) push(saved).catch(() => {})
}

/** Makes this browser and the server have the same songs: the newer version of each. Gives back what was new here. */
export async function syncSongs(): Promise<Saved[]> {
  if (!enabled) return []
  const response = await fetch('/api/bridge/songs')
  if (!response.ok) return []
  const there = new Map((await response.json() as SongInfo[]).map((s) => [s.id, s.savedAt]))
  const here = new Map((await savedProjects()).map((s) => [s.id, s]))
  const pulled: Saved[] = []
  for (const [id, savedAt] of there) {
    if (savedAt <= (here.get(id)?.savedAt ?? 0)) continue
    const saved = await (await fetch(`/api/bridge/songs/${id}`)).json() as Saved
    await putSaved(saved)
    pulled.push(saved)
  }
  void (async () => {
    for (const saved of here.values()) if (saved.savedAt > (there.get(saved.id) ?? 0)) await push(saved)
  })().catch(() => {})
  return pulled
}

export function connectBridge(host: Host, store: Store) {
  if (!enabled) return
  const tab = newId()
  const opened = () => {
    if (!document.hidden) focus()
    // The open song may have been changed while this tab was not connected.
    syncSongs().then((pulled) => {
      const newer = pulled.find((s) => s.id === store.project.id)
      if (newer) store.edit(() => readProject(newer.project))
    }).catch(() => {})
  }
  const message = async ({ data }: MessageEvent<string>) => {
    const { id, name, input } = JSON.parse(data) as { id: string; name: string; input: unknown }
    const reply = (body: BodyInit, headers: HeadersInit = {}) => fetch(`/api/bridge/reply/${id}`, { method: 'POST', body, headers })
    try {
      const result = await run(host, name, input)
      if (command(name).file === 'out') {
        const file = result as OutFile
        await reply(file.bytes, { 'content-type': file.type, 'x-file-name': encodeURIComponent(file.name) })
      } else await reply(JSON.stringify({ result }))
    } catch (e) { await reply(JSON.stringify({ error: (e as Error).message })).catch(() => {}) }
  }
  // With several tabs open, commands go to the one used last.
  const focus = () => void fetch(`/api/bridge/focus?tab=${tab}`, { method: 'POST' }).catch(() => {})
  addEventListener('focus', focus)

  let events: EventSource
  const connect = () => {
    events = new EventSource(`/api/bridge?tab=${tab}`)
    events.onopen = opened
    events.onmessage = message
  }
  connect()
  // A page that was left can stay frozen in memory, for the Back button. It must not be sent commands.
  addEventListener('pagehide', () => events.close())
  addEventListener('pageshow', (e) => { if (e.persisted) connect() })
}
