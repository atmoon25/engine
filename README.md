# Reusable Drawing Engine Workspace

This workspace is a self-contained TypeScript monorepo for a reusable drawing
engine + web host adapters:

- `@drawtopia/engine-core` — headless engine state, stroke pipeline,
  document/history lifecycle, viewport math, and extension hooks.
- `@drawtopia/engine-renderer-webgl` — WebGL2 renderer implementation of the
  core `DrawingRenderer` contract.
- `@drawtopia/engine-web` — browser input adapter (pointer, wheel, gestures)
  that maps DOM events to core input/camera intents.
- `apps/demo` — smoke-test host application that consumes only package exports.

## Requirements

- Node.js `>=20`
- pnpm `9.x` (workspace is pinned to `pnpm@9.15.9`)

## Workspace commands

```sh
pnpm install
pnpm run build
pnpm run test
pnpm run typecheck
pnpm run demo
```

For copy/extraction instructions, see [`EXTRACTION.md`](./EXTRACTION.md).

## Architecture

The canonical model for every paint operation (strokes, fills, region
fills, selected-region brushing) lives in
[`docs/paint-application-pipeline.md`](./docs/paint-application-pipeline.md):

```
Paint Operation = Coverage × PaintSource × Constraint × Composite × History
```

Stage-specific docs:

- [`docs/paint-source-strokes.md`](./docs/paint-source-strokes.md) — brush strokes
- [`docs/fill-operations.md`](./docs/fill-operations.md) — bucket / region fills
- [`docs/constraints.md`](./docs/constraints.md) — `RasterConstraint`, `MaskAsset`
- [`docs/region-maps.md`](./docs/region-maps.md) — region maps
- [`docs/paint-source-qa.md`](./docs/paint-source-qa.md) — QA harness
- [`docs/engine-tuning-wizard.md`](./docs/engine-tuning-wizard.md) — Engine Tuning Wizard (designer-grade tuning + Codex handoff)
