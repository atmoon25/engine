import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    // Pure (non-DOM) tests live next to the modules they cover. Browser
    // entrypoints (image upload, canvas readPixels, panel UI) are not
    // unit-tested here.
    include: ['src/**/*.test.ts'],
  },
})
