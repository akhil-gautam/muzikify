// The HTTP API, MCP over HTTP, and the connection to open tabs.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { CommandError, type Command, type OutFile } from '../src/api/command.ts'
import { COMMANDS } from '../src/api/index.ts'
import type { Saved } from '../src/project/files.ts'
import { readProject } from '../src/project/model.ts'
import { Hub } from './hub.ts'
import type { Library } from './library.ts'
import { createMcp } from './mcp.ts'

const LIMIT = 1024 ** 3
const commands = Object.entries(COMMANDS) as [string, Command][]
const schemaOf = (c: Command) => z.toJSONSchema(c.input, { io: 'input' })

/**
 * Only programs on this computer, and Muzikify's own page. Without this, any
 * website open in the browser could send commands to localhost.
 */
function allowed({ headers }: IncomingMessage) {
  const host = headers.host ?? ''
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false
  if (headers.origin && headers.origin.replace(/^https?:\/\//, '') !== host) return false
  const site = headers['sec-fetch-site']
  return !site || site === 'same-origin' || site === 'none'
}

async function read(req: IncomingMessage): Promise<Buffer<ArrayBuffer>> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req as AsyncIterable<Buffer>) {
    if ((size += part.length) > LIMIT) throw new CommandError('That is too big.')
    parts.push(part)
  }
  return Buffer.concat(parts)
}
function parse(body: Buffer): unknown {
  if (!body.length) return {}
  try { return JSON.parse(body.toString()) } catch { throw new CommandError('The body must be JSON.') }
}

const openApi = (url: string) => ({
  openapi: '3.1.0',
  info: { title: 'Muzikify', version: '0.1.0', description: 'Everything the Muzikify studio can do. Times are in beats, pitches are MIDI note numbers.' },
  servers: [{ url }],
  paths: Object.fromEntries(commands.map(([name, c]) => [`/api/commands/${name}`, { post: {
    operationId: name, description: c.description,
    requestBody: { content: { 'application/json': { schema: schemaOf(c) } } },
    responses: {
      200: { description: c.file === 'out' ? 'The file' : 'The result', content: { [c.file === 'out' ? 'application/octet-stream' : 'application/json']: {} } },
      400: { description: 'What was wrong', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } } },
    },
  } }])),
})

export function createHandler(library: Library) {
  const hub = new Hub(library)
  const mcp = createMcpHandler(() => createMcp((name, input) => hub.run(name, input)))

  const serveMcp = async (req: IncomingMessage, res: ServerResponse) => {
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    const headers = new Headers(Object.entries(req.headers).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)] as [string, string]])))
    const body = req.method === 'POST' ? await read(req) : undefined
    const answer = await mcp.fetch(new Request(`http://${req.headers.host}/mcp`, { method: req.method, headers, body, signal: gone.signal }))
    res.writeHead(answer.status, Object.fromEntries(answer.headers))
    if (answer.body) Readable.fromWeb(answer.body as ReadableStream).on('error', () => res.destroy()).pipe(res)
    else res.end()
  }

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')
    if (pathname !== '/mcp' && pathname !== '/api' && !pathname.startsWith('/api/')) return next()
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body ?? null))
    }
    if (!allowed(req)) return send(403, { error: 'The API only answers programs on this computer.' })
    const route = `${req.method} ${pathname}`
    const last = pathname.split('/').at(-1)!
    try {
      if (pathname === '/mcp') return await serveMcp(req, res)
      if (route === 'GET /api') return send(200, { app: 'muzikify', commands: commands.map(([name, c]) => ({ name, description: c.description, input: schemaOf(c) })) })
      if (route === 'GET /api/openapi.json') return send(200, openApi(`http://${req.headers.host}`))
      if (/^POST \/api\/commands\/\w+$/.test(route)) {
        if (!Object.hasOwn(COMMANDS, last)) return send(404, { error: `There is no command "${last}". GET /api lists them.` })
        const result = await hub.run(last, parse(await read(req)))
        if (COMMANDS[last as keyof typeof COMMANDS as 'export_audio'].file !== 'out') return send(200, result)
        const { name, type, bytes } = result as OutFile
        res.writeHead(200, { 'content-type': type, 'content-length': bytes.length, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` })
        return void res.end(bytes)
      }

      // For open tabs (src/api/bridge.ts).
      if (route === 'GET /api/bridge') return hub.connect(searchParams.get('tab') ?? '', res)
      if (route === 'POST /api/bridge/focus') { hub.focus(searchParams.get('tab') ?? ''); return send(200, null) }
      if (route.startsWith('POST /api/bridge/reply/')) {
        const body = await read(req)
        const file = req.headers['x-file-name']
        hub.reply(last, file ? { result: { name: decodeURIComponent(String(file)), type: req.headers['content-type'] ?? '', bytes: body } satisfies OutFile }
          : parse(body) as { result?: unknown; error?: string })
        return send(200, null)
      }
      if (route === 'GET /api/bridge/songs') return send(200, library.list())
      if (route.startsWith('GET /api/bridge/songs/')) {
        const saved = library.read(last)
        return saved ? send(200, saved) : send(404, { error: 'There is no such song.' })
      }
      if (route.startsWith('PUT /api/bridge/songs/')) {
        const { savedAt, project: data } = parse(await read(req)) as Saved
        const project = readProject(data)
        if (project.id !== last || !Number.isFinite(savedAt)) throw new CommandError('This is not a saved song.')
        library.write({ id: project.id, name: project.name, savedAt, project })
        return send(200, null)
      }
      send(404, { error: 'There is nothing here. GET /api lists the commands.' })
    } catch (e) {
      if (!(e instanceof CommandError)) console.error(e)
      if (res.headersSent) res.destroy()
      else send(400, { error: (e as Error).message })
    }
  }
}
