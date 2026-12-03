import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

const demo = process.env.VITE_CINEMA_DEMO === '1'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@helix/shared': resolve(__dirname, '../shared/src/index.ts'),
      '@cinema-entry': resolve(__dirname, demo ? 'src/cinema/entry.tsx' : 'src/cinema/entryDisabled.ts'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.HELIX_API_TARGET ?? 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
