# Chunk 7: Integration Test for Host Consumption Pattern

## What to Implement

Add a test at `packages/web/test/host-consumption.test.ts` that verifies the
host consumption pattern works — importing from `@drawtopia/engine-web` public
exports and using `buildDocumentPresentation`.

## Test Plan

1. Import `buildDocumentPresentation` from `@drawtopia/engine-web`
2. Import `DocumentPresentation` type from `@drawtopia/engine-web`
3. Create a realistic `ViewportState` and call `buildDocumentPresentation`
4. Verify the returned shape has all expected properties
5. Verify coordinate round-trip: document→screen via `documentToScreenPoint`,
   then screen→document via `screenToDocumentPoint` matches (under mirrorX/rotation)

## Acceptance Criteria

- [ ] Test imports from public @drawtopia/engine-web barrel
- [ ] Test verifies buildDocumentPresentation returns expected DocumentPresentation shape
- [ ] Test verifies round-trip coordinate mapping
- [ ] Test passes in CI alongside existing tests
