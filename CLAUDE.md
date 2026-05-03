# Drawing-Engine

## Architecture: Document Viewport Model

See [docs/document-viewport-gesture-system.md](docs/document-viewport-gesture-system.md) for full documentation.

Key points:
- Single full-viewport canvas with transparent pasteboard clear
- Engine viewport/camera is source of truth for coordinate mapping
- Input adapter maps client points to document coordinates; null = outside document
- One finger draws inside document; two fingers always pan/zoom
- Document-frame overlay is `pointer-events: none; background: transparent`
- Export is document-only: `engine.exportFlat({ region: { kind: 'document' } })`