# Chunk 1: Re-export buildDocumentPresentation from engine-web

## What to Implement

Add a re-export line in `@drawtopia/engine-web` (packages/web) to expose `buildDocumentPresentation` and `DocumentPresentation` from `@drawtopia/engine-core`.

This enables consumers of the web package to access document presentation utilities without importing directly from the core package.

## Implementation Notes

**File:** `packages/web/src/index.ts`

Add the following line at the end of the file (after line 17):

```typescript
export { buildDocumentPresentation, type DocumentPresentation } from '@drawtopia/engine-core'
```

This mirrors the existing export pattern from core:
- `buildDocumentPresentation` is exported from `packages/core/src/index.ts` lines 77-78
- `DocumentPresentation` is exported as a type from the same location

## Test Plan

**File:** `packages/web/test/index-exports.test.ts`

1. Import `buildDocumentPresentation` from `'@drawtopia/engine-web'`
2. Import `DocumentPresentation` type from `'@drawtopia/engine-web'`
3. Verify `buildDocumentPresentation` is a function
4. Verify `DocumentPresentation` type can be used (compile-time check)

The tests MUST fail on the current codebase since the re-export does not yet exist.

## Acceptance Criteria

- [ ] `packages/web/src/index.ts` re-exports `buildDocumentPresentation` and `DocumentPresentation` from `@drawtopia/engine-core`
- [ ] `packages/web/test/index-exports.test.ts` passes and verifies the exports exist
- [ ] TypeScript compilation succeeds for the web package
- [ ] No other changes to source files (only index.ts and test file modified)
