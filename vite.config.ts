import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { api } from './server/plugin.ts'

// SharedArrayBuffer only exists on cross-origin isolated pages.
// Production hosting must send these same two headers.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// The HTTP API and MCP come with `npm run dev` and `npm run preview`. Build with
// MUZIKIFY_API=off for hosting the files somewhere without that server.
const withApi = process.env.MUZIKIFY_API !== 'off'

export default defineConfig({
  plugins: [react(), withApi && api()],
  define: { __API__: withApi },
  server: { headers },
  preview: { headers },
})
