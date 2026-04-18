import { defineConfig, type Options } from 'tsup'

export const baseConfig = (overrides: Options = {}): Options => ({
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: 'es2022',
  ...overrides,
})

export default defineConfig(baseConfig({ entry: ['src/index.ts'] }))
