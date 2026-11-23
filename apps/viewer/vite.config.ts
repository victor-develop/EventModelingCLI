import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const apiProxyTarget = `http://127.0.0.1:${process.env.EM_API_PORT ?? '5198'}`

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: [
      'event-modeling-spec-cli/viewer-contract/lanePolicy',
      'event-modeling-spec-cli/viewer-contract/redaction',
    ],
  },
  test: {
    environment: 'jsdom',
  },
  server: {
    fs: {
      allow: ['../..'],
    },
    proxy: {
      '/api': apiProxyTarget,
    },
  },
})
