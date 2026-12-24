// Getting songs in and out: downloads, the file picker, export, and autosave
// in the browser's own database.
import { readProject, type Project } from './model.ts'

export const fileName = (p: Project, extension: string) =>
  `${p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled song'}.${extension}`

export function download(name: string, content: BlobPart, type: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

/** Renders in the background, so the song can go on playing. */
export async function exportWav(project: Project, sampleRate: number, progress: (done: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const wasm = await (await fetch('/engine.wasm')).arrayBuffer()
  const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.wav ? resolve(data.wav) : progress(data.progress))
      worker.onerror = (e) => reject(new Error(e.message || 'The export failed.'))
      worker.postMessage({ wasm, project, sampleRate }, [wasm])
    })
  } finally {
    worker.terminate()
  }
}

export interface Saved { id: string; name: string; savedAt: number; project: Project }

let database: Promise<IDBDatabase> | undefined
const open = () => database ??= new Promise((resolve, reject) => {
  const request = indexedDB.open('muzikify', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' })
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await open()).transaction('projects', mode)
  const request = act(transaction.objectStore('projects'))
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = transaction.onerror = () => reject(transaction.error)
  })
}

export const saveProject = (project: Project) =>
  run('readwrite', (s) => s.put({ id: project.id, name: project.name, savedAt: Date.now(), project } satisfies Saved))

/** Songs kept in this browser, latest first. */
export const savedProjects = async (): Promise<Saved[]> =>
  (await run<Saved[]>('readonly', (s) => s.getAll())).sort((a, b) => b.savedAt - a.savedAt)

export const loadLatest = async (): Promise<Project | null> => {
  const [latest] = await savedProjects()
  return latest ? readProject(latest.project) : null
}
