# Chunk 2: Fix stale rotation claims in documentation

## What to Change

`docs/document-viewport-gesture-system.md` contains stale sections that claim rotation is
unsupported. PR 76 merged full rotation support — these claims are wrong.

### Section 1: "Rotation Limitation" (lines 114-118)

**Current text:**
> ## Rotation Limitation
>
> The `fromEngineViewport()` function assumes `rotation === 0`. When rotation is 0,
> `translation.x/y` equals the document top-left in screen pixels, and `scale` equals
> the zoom factor. Default viewport constraints have `rotationEnabled: false`, so this
> is safe. If rotation support is added later, the document-frame overlay and
> `screenToDocumentPoint` must switch to full affine transforms.

**Replace with:**
A brief note that `fromEngineViewport()` is a convenience for unrotated views and
for exact geometry under rotation, use `buildDocumentPresentation()` from
`@drawtopia/engine-web`.

### Section 2: "Rotation" in Phase 2A (lines 289-291)

**Current text:**
> Rotation is **out of scope** for Phase 2A. The `composeViewportMatrix` function
> supports `mirrorX` for the `rotation=0` case. `fromEngineViewport` explicitly
> notes this limitation. Adding rotation support requires updating
> `screenToDocumentPoint` and the document-frame overlay to use full affine transforms.

**Replace with:**
A paragraph stating rotation IS supported via `buildDocumentPresentation()` and that
`screenToDocumentPoint` / `documentToScreenPoint` both use the affine transform so
they are rotation-safe.

## Instructions

1. Delete the entire "Rotation Limitation" section (## heading + paragraph + blank lines)
2. Replace the "Rotation" paragraph in Phase 2A section with an accurate one

## Verification

Read the doc after changes to confirm no stale rotation claims remain.

## Acceptance Criteria

- [ ] The "Rotation Limitation" section is removed
- [ ] The "Rotation" subsection under Phase 2A no longer says rotation is "out of scope"
- [ ] The doc accurately states that rotation is supported via `buildDocumentPresentation`
- [ ] No other content in the doc was modified
