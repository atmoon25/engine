# Engine Reuse Readiness / Integration Prep

## Feature Overview

Prove the Drawing-Engine can be consumed by an external host application without requiring the host to:
- Copy demo-only code
- Fork or duplicate viewport/camera math
- Hand-roll transform calculations

## Current State Analysis

### Problem Areas Identified

1. **Missing Re-exports**: `buildDocumentPresentation` exists in `@drawtopia/engine-core` but is NOT re-exported from `@drawtopia/engine-web`, forcing host apps to depend directly on core for viewport math utilities.

2. **Documentation Drift**: `docs/document-viewport-gesture-system.md` contains stale claims about rotation being "out of scope for Phase 2A" and limitations that no longer reflect the actual implementation.

3. **Missing Minimal Host Example**: The `examples/minimal-host/` directory exists but only contains built artifacts in `dist/`, with no source files demonstrating proper engine consumption patterns.

4. **Hand-rolled Math in Demo Overlays**: 
   - `apps/demo/src/ui/validation-overlay.ts` contains `vpToPixel` function that manually reconstructs transform matrix elements
   - `apps/demo/src/ui/fx-overlay.ts` duplicates the same hand-rolled transform logic
   - Both should use engine-provided utilities instead

## Goals

1. **Clean Public API**: All viewport/camera utilities needed by host apps are exported from `@drawtopia/engine-web`
2. **Documentation Accuracy**: Technical documentation accurately reflects current implementation capabilities
3. **Working Example**: A minimal host example exists with source files, demonstrating:
   - Proper package imports
   - Document frame overlay without hand-rolled math
   - Export functionality
4. **Internal Dogfooding**: Demo overlays use the same public APIs available to external hosts

## Acceptance Criteria

### Overall Feature Acceptance

- [ ] Host app can be implemented using only `@drawtopia/engine-core`, `@drawtopia/engine-web`, and `@drawtopia/engine-renderer-webgl`
- [ ] Host app does not need to import from internal module paths
- [ ] Host app does not duplicate viewport transform math
- [ ] `examples/minimal-host/` contains source files and builds successfully
- [ ] All documentation claims are verified against implementation

## Dependencies

- `@drawtopia/engine-core` - Core engine types and viewport math
- `@drawtopia/engine-web` - Web input adapter and viewport utilities
- `@drawtopia/engine-renderer-webgl` - WebGL renderer

## Out of Scope

- New engine features (only exposing existing capabilities)
- Changes to core viewport math (only re-exporting existing functions)
- Demo app functionality changes (only refactoring to use public APIs)
