import { defineConfig } from 'vite'
import path from 'node:path'

export default defineConfig({
  server: { port: 5175, host: true },
  build: { target: 'es2022' },
  resolve: {
    alias: {
      '@drawtopia/engine-core': path.resolve(__dirname, '../../packages/core/src/index.ts'),
      '@drawtopia/engine-web': path.resolve(__dirname, '../../packages/web/src/index.ts'),
      '@drawtopia/engine-renderer-webgl': path.resolve(__dirname, '../../packages/renderer-webgl/src/index.ts'),
    },
  },
})
