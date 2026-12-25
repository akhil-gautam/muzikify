// Saved songs as files, so that they are there whether or not a tab is open.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SongInfo } from '../src/api/command.ts'
import type { Saved } from '../src/project/files.ts'
import { isId } from '../src/project/model.ts'

/** Where songs and exports are kept. */
export const HOME = process.env.MUZIKIFY_HOME ?? path.join(os.homedir(), '.muzikify')

export class Library {
  private dir = path.join(HOME, 'songs')
  /** What each file held when last read, by when it was written. */
  private known = new Map<string, { written: number; info: SongInfo }>()

  private file(id: string) {
    if (!isId(id)) throw new Error('This is not a valid song id.')
    return path.join(this.dir, `${id}.json`)
  }

  /** Latest first. */
  list(): SongInfo[] {
    if (!fs.existsSync(this.dir)) return []
    const songs: SongInfo[] = []
    for (const name of fs.readdirSync(this.dir).filter((n) => n.endsWith('.json'))) {
      const file = path.join(this.dir, name)
      try {
        const written = fs.statSync(file).mtimeMs
        let known = this.known.get(name)
        if (known?.written !== written) {
          const { id, name: title, savedAt } = JSON.parse(fs.readFileSync(file, 'utf8')) as Saved
          this.known.set(name, known = { written, info: { id, name: title, savedAt } })
        }
        songs.push(known.info)
      } catch (e) { console.error(`Muzikify could not read ${file}: ${(e as Error).message}`) }
    }
    return songs.sort((a, b) => b.savedAt - a.savedAt)
  }

  read(id: string): Saved | null {
    const file = this.file(id)
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as Saved : null
  }

  /** Keeps a song, unless a newer version is already here. */
  write(saved: Saved) {
    const file = this.file(saved.id)
    if ((this.read(saved.id)?.savedAt ?? 0) >= saved.savedAt) return
    fs.mkdirSync(this.dir, { recursive: true })
    // Written beside it and moved over, so a crash never leaves half a song.
    const part = `${file}.${process.pid}.part`
    fs.writeFileSync(part, JSON.stringify(saved))
    fs.renameSync(part, file)
  }
}
