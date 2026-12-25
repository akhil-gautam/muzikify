// Decides where a command runs: in the tab used last, or here if none is open.
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { CommandError } from '../src/api/command.ts'
import { command } from '../src/api/index.ts'
import { Headless } from './headless.ts'
import type { Library } from './library.ts'

interface Pending { tab: string; resolve(result: unknown): void; reject(e: Error): void }

export class Hub {
  /** Connected tabs. The one used last comes last. */
  private tabs = new Map<string, ServerResponse>()
  private pending = new Map<string, Pending>()
  private headless: Headless

  constructor(library: Library) { this.headless = new Headless(library) }

  /** Keeps a stream open to a tab, to send it commands. */
  connect(tab: string, res: ServerResponse) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    res.write('retry: 1000\n\n')
    this.tabs.set(tab, res)
    const alive = setInterval(() => res.write(':\n\n'), 20_000)
    res.on('close', () => {
      clearInterval(alive)
      if (this.tabs.get(tab) !== res) return
      this.tabs.delete(tab)
      for (const [id, p] of this.pending) {
        if (p.tab === tab) this.settle(id, () => p.reject(new CommandError('The Muzikify tab was closed or reloaded before it finished. The change may or may not have been made.')))
      }
    })
  }

  focus(tab: string) {
    const res = this.tabs.get(tab)
    if (!res) return
    this.tabs.delete(tab)
    this.tabs.set(tab, res)
  }

  private settle(id: string, act: () => void) {
    this.pending.delete(id)
    act()
  }

  /** A tab's answer to a command. */
  reply(id: string, answer: { result?: unknown; error?: string }) {
    const p = this.pending.get(id)
    if (p) this.settle(id, () => (answer.error === undefined ? p.resolve(answer.result) : p.reject(new CommandError(answer.error))))
  }

  async run(name: string, input: unknown): Promise<unknown> {
    const { file } = command(name)
    const last = [...this.tabs].at(-1)
    if (!last) return this.headless.run(name, input)
    const [tab, res] = last
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.settle(id, () => reject(new CommandError('The Muzikify tab did not answer. The browser may have put it to sleep: bring it to the front and try again.'))),
        file === 'out' ? 15 * 60_000 : 30_000)
      this.pending.set(id, {
        tab,
        resolve: (result) => { clearTimeout(timer); resolve(result) },
        reject: (e) => { clearTimeout(timer); reject(e) },
      })
      res.write(`data: ${JSON.stringify({ id, name, input })}\n\n`)
    })
  }
}
