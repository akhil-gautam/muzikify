// Adds the HTTP API and MCP to `npm run dev` and `npm run preview`.
import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Plugin, PreviewServer, ViteDevServer } from 'vite'
import { createHandler } from './http.ts'
import { HOME, Library } from './library.ts'

/** Where the running server's address is written, for server/stdio.ts to find it. */
export const ADDRESS = path.join(HOME, 'server.json')

export function api(): Plugin {
  const attach = ({ middlewares, httpServer }: ViteDevServer | PreviewServer) => {
    const handle = createHandler(new Library())
    middlewares.use((req, res, next) => void handle(req, res, next))
    httpServer?.once('listening', () => {
      const { port } = httpServer.address() as AddressInfo
      fs.mkdirSync(HOME, { recursive: true })
      fs.writeFileSync(ADDRESS, JSON.stringify({ url: `http://localhost:${port}` }))
    })
  }
  return { name: 'muzikify-api', configureServer: attach, configurePreviewServer: attach }
}
