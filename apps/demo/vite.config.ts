import { defineConfig } from 'vite'

export default defineConfig({
  server: { port: 5174, host: true },
  build: { target: 'es2022', rollupOptions: { input: ['index.html', 'substrate-qa.html'] } },
})
