import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// SharedArrayBuffer only exists on cross-origin isolated pages.
// Production hosting must send these same two headers.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [react()],
  server: { headers },
  preview: { headers },
})
