# Engine Workspace Extraction Guide

This guide is for copying `/engine` into another repository for smoke testing.

## What to copy

Copy the full `engine/` directory contents:

- `package.json`
- `pnpm-workspace.yaml`
- `pnpm-lock.yaml`
- `tsconfig.base.json`
- `tsup.config.base.ts`
- `packages/**`
- `apps/demo/**`

> Copying the full workspace is the fastest path because all package references
> use `workspace:*` and are already wired.

## Required toolchain

- Node.js `>=20`
- pnpm `9.x` (tested with `9.15.9`)

## Commands to run after copying

From the copied workspace root:

```sh
pnpm install
pnpm run build
pnpm run test
pnpm run typecheck
pnpm --filter @drawtopia/engine-demo run build
```

## What success looks like

- `pnpm run build` succeeds for all packages.
- `pnpm run test` passes for core/web/renderer packages.
- `pnpm run typecheck` passes for packages and `apps/demo`.
- Demo build emits `apps/demo/dist/*` with no build errors.

## Readiness checklist

- [x] Standalone install passes
- [x] Standalone build passes
- [x] Standalone test passes
- [x] Standalone typecheck passes
- [x] Demo build passes
- [x] Taper removed from v1 public API
- [x] Demo consumes package entrypoints only (no deep internal imports)
- [x] Extraction guide present
- [x] Non-blocking follow-ups documented

## Notes / known limitations

- The demo is intentionally a host app smoke path (not a production shell).
- Package scopes remain `@drawtopia/*`; renaming is optional and only needed if
  your target repo/publishing flow requires a different namespace.
- The renderer package is WebGL2-only for v1.

## Optional follow-ups after extraction (non-blocking)

- Rename package scopes for your org if publishing externally.
- Add CI for `install/build/test/typecheck` in the destination repo.
- Add a minimal host integration test that boots the engine with your app shell.
