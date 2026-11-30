import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // Scanner tests use placeholder files; stream probing is exercised by the
    // dedicated playback-engine suite, which enables it explicitly.
    env: { HELIX_PROBE_ON_SCAN: 'false' },
  },
  resolve: {
    alias: {
      '@helix/shared': resolve(__dirname, '../shared/src/index.ts'),
    },
  },
})
