// MCP over stdio, for programs that start their own servers: `node server/stdio.ts`.
// Uses the running app if there is one, and works by itself if not.
import fs from 'node:fs'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { command } from '../src/api/index.ts'
import type { OutFile } from '../src/api/command.ts'
import { Headless } from './headless.ts'
import { Library } from './library.ts'
import { createMcp } from './mcp.ts'
import { ADDRESS } from './plugin.ts'

const headless = new Headless(new Library())

/** The running app's address, or null. Looked up each time, as it can start or stop at any moment. */
async function running(): Promise<string | null> {
  try {
    const { url } = JSON.parse(fs.readFileSync(ADDRESS, 'utf8')) as { url: string }
    const { app } = await (await fetch(`${url}/api`, { signal: AbortSignal.timeout(2000) })).json() as { app?: string }
    return app === 'muzikify' ? url : null
  } catch { return null }
}

async function run(name: string, input: unknown): Promise<unknown> {
  const url = await running()
  if (!url) return headless.run(name, input)
  const response = await fetch(`${url}/api/commands/${name}`, { method: 'POST', body: JSON.stringify(input) })
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
  if (command(name).file !== 'out') return response.json()
  const [, file] = /filename\*=UTF-8''(.+)$/.exec(response.headers.get('content-disposition') ?? '') ?? []
  return { name: decodeURIComponent(file), type: response.headers.get('content-type') ?? '', bytes: new Uint8Array(await response.arrayBuffer()) } satisfies OutFile
}

serveStdio(() => createMcp(run))
