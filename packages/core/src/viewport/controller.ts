import type { CameraIntent, ViewportConstraints, ViewportState, ViewportTransform } from '../types/viewport.js'
import type { ScreenPoint, Size, Vec2 } from '../types/primitives.js'
import { buildViewportTransform, visibleDocumentRect } from './transform.js'
import { applyPanBounds, clampScale, defaultViewportConstraints } from './constraints.js'

export class ViewportController {
  private state: ViewportState
  private constraints: ViewportConstraints
  /** Snapshot of the view state before fit/size actions — used for restore_view. */
  private _previousView: ViewportState | null = null

  constructor(documentSize: Size, viewportSize: Size = documentSize, devicePixelRatio = 1) {
    this.state = {
      translation: { x: 0, y: 0 },
      scale: 1,
      rotation: 0,
      viewportSize,
      devicePixelRatio,
      documentSize,
    }
    this.constraints = { ...defaultViewportConstraints }
  }

  setSize(viewportSize: Size, devicePixelRatio: number): void {
    this.state = { ...this.state, viewportSize, devicePixelRatio }
    this.state = this.withBoundsApplied(this.state)
  }

  setDocumentSize(documentSize: Size): void {
    this.state = { ...this.state, documentSize }
    this.state = this.withBoundsApplied(this.state)
  }

  configure(c: Partial<ViewportConstraints>): void {
    this.constraints = { ...this.constraints, ...c }
    const scaled = { ...this.state, scale: clampScale(this.state.scale, this.constraints) }
    this.state = this.withBoundsApplied(scaled)
  }

  getConstraints(): ViewportConstraints { return this.constraints }
  getState(): ViewportState { return this.state }
  /** Returns the previous view snapshot used for restore_view. */
  getPreviousView(): ViewportState | null { return this._previousView }
  getTransform(): ViewportTransform { return buildViewportTransform(this.state) }

  private savePreviousView(): void {
    // Deep clone to avoid mutation if state is updated in-place later.
    // Type assertion needed — with exactOptionalPropertyTypes, assigning
    // undefined explicitly to an optional boolean field is a type error.
    this._previousView = {
      translation: { ...this.state.translation },
      scale: this.state.scale,
      rotation: this.state.rotation,
      mirrorX: this.state.mirrorX,
      viewportSize: { ...this.state.viewportSize },
      documentSize: { ...this.state.documentSize },
      devicePixelRatio: this.state.devicePixelRatio,
    } as ViewportState
  }

  /** Axis-aligned document-space rect covering the visible viewport window. */
  getVisibleDocumentRect(): { x: number; y: number; width: number; height: number } {
    return visibleDocumentRect(this.getTransform(), this.state.viewportSize)
  }

  /**
   * Plan section 9 — viewport-mode flat export rect. Clamped to the document
   * extent so we never instruct the renderer to read outside its persistent
   * surfaces; an off-document viewport collapses to a 1x1 rect.
   */
  documentBoundsForExport(): { x: number; y: number; width: number; height: number } {
    const visible = this.getVisibleDocumentRect()
    const docW = this.state.documentSize.width
    const docH = this.state.documentSize.height
    const x = Math.max(0, Math.min(docW, visible.x))
    const y = Math.max(0, Math.min(docH, visible.y))
    const right = Math.max(0, Math.min(docW, visible.x + visible.width))
    const bottom = Math.max(0, Math.min(docH, visible.y + visible.height))
    return {
      x, y,
      width: Math.max(1, right - x),
      height: Math.max(1, bottom - y),
    }
  }

  apply(intent: CameraIntent): void {
    switch (intent.kind) {
      case 'pan_by': {
        const next: ViewportState = {
          ...this.state,
          translation: { x: this.state.translation.x + intent.dx, y: this.state.translation.y + intent.dy },
        }
        this.state = this.withBoundsApplied(next)
        return
      }
      case 'zoom_by': {
        const nextScale = clampScale(this.state.scale * intent.factor, this.constraints)
        const actualFactor = nextScale / this.state.scale
        const translation = scaleAboutOrigin(this.state.translation, intent.origin, actualFactor)
        this.state = this.withBoundsApplied({ ...this.state, scale: nextScale, translation })
        return
      }
      case 'zoom_to': {
        const nextScale = clampScale(intent.scale, this.constraints)
        const origin = intent.origin ?? viewportCenter(this.state.viewportSize)
        const factor = this.state.scale > 0 ? nextScale / this.state.scale : 1
        const translation = scaleAboutOrigin(this.state.translation, origin, factor)
        this.state = this.withBoundsApplied({ ...this.state, scale: nextScale, translation })
        return
      }
      case 'rotate_by': {
        if (!this.constraints.rotationEnabled) return
        let next = this.state.rotation + intent.delta
        next = applyRotationSnap(next, this.constraints.rotationSnapAngle)
        const delta = next - this.state.rotation
        const translation = rotateAboutOrigin(this.state.translation, intent.origin, delta)
        this.state = this.withBoundsApplied({ ...this.state, rotation: next, translation })
        return
      }
      case 'rotate_to': {
        if (!this.constraints.rotationEnabled) return
        const next = applyRotationSnap(intent.rotation, this.constraints.rotationSnapAngle)
        const delta = next - this.state.rotation
        const origin = intent.origin ?? viewportCenter(this.state.viewportSize)
        const translation = rotateAboutOrigin(this.state.translation, origin, delta)
        this.state = this.withBoundsApplied({ ...this.state, rotation: next, translation })
        return
      }
      case 'reset': {
        this.savePreviousView()
        this.state = this.withBoundsApplied({
          ...this.state,
          translation: { x: 0, y: 0 },
          scale: clampScale(1, this.constraints),
          rotation: 0,
        })
        return
      }
      case 'zoom_to_fit': {
        this.savePreviousView()
        const sx = this.state.viewportSize.width / Math.max(1, this.state.documentSize.width)
        const sy = this.state.viewportSize.height / Math.max(1, this.state.documentSize.height)
        const fit = clampScale(Math.min(sx, sy), this.constraints)
        const tx = (this.state.viewportSize.width - this.state.documentSize.width * fit) / 2
        const ty = (this.state.viewportSize.height - this.state.documentSize.height * fit) / 2
        this.state = this.withBoundsApplied({
          ...this.state,
          scale: fit,
          rotation: 0,
          mirrorX: false,
          translation: { x: tx, y: ty },
        })
        return
      }
      case 'actual_size': {
        this.savePreviousView()
        const scale = clampScale(1, this.constraints)
        const tx = (this.state.viewportSize.width - this.state.documentSize.width * scale) / 2
        const ty = (this.state.viewportSize.height - this.state.documentSize.height * scale) / 2
        this.state = this.withBoundsApplied({
          ...this.state,
          scale,
          translation: { x: tx, y: ty },
        })
        return
      }
      case 'toggle_mirror': {
        this.state = { ...this.state, mirrorX: !this.state.mirrorX }
        return
      }
      case 'set_mirror': {
        this.state = { ...this.state, mirrorX: intent.mirrorX }
        return
      }
      case 'reset_rotation': {
        if (this.state.rotation === 0) return
        // Preserve the document point under the viewport center.
        // This is consistent with rotate_by/rotate_to: the point under
        // the rotation origin stays fixed.
        const origin = viewportCenter(this.state.viewportSize)
        const delta = -this.state.rotation
        const translation = rotateAboutOrigin(this.state.translation, origin, delta)
        this.state = this.withBoundsApplied({ ...this.state, rotation: 0, translation })
        return
      }
      case 'restore_view': {
        const prev = this._previousView
        if (!prev) return
        // Restore only the camera fields onto the current viewport/document size.
        // Restoring viewportSize/documentSize/devicePixelRatio from a stale snapshot
        // would cause mis-match after window resize.
        const restored: ViewportState = {
          ...this.state,
          translation: { ...prev.translation },
          scale: prev.scale,
          rotation: prev.rotation,
          mirrorX: prev.mirrorX,
        } as ViewportState
        this.state = this.withBoundsApplied(restored)
        return
      }
      case 'focus_bounds': {
        const sx = this.state.viewportSize.width / Math.max(1, intent.bounds.width)
        const sy = this.state.viewportSize.height / Math.max(1, intent.bounds.height)
        const next = clampScale(Math.min(sx, sy), this.constraints)
        const tx = -intent.bounds.x * next + (this.state.viewportSize.width - intent.bounds.width * next) / 2
        const ty = -intent.bounds.y * next + (this.state.viewportSize.height - intent.bounds.height * next) / 2
        this.state = this.withBoundsApplied({ ...this.state, scale: next, translation: { x: tx, y: ty } })
        return
      }
    }
  }

  private withBoundsApplied(s: ViewportState): ViewportState {
    if (this.constraints.boundsMode === 'none') return s
    const clamped = applyPanBounds(s, this.constraints)
    return clamped === s.translation ? s : { ...s, translation: clamped }
  }
}

const viewportCenter = (size: Size): ScreenPoint => ({ x: size.width / 2, y: size.height / 2 })

const scaleAboutOrigin = (t: Vec2, origin: ScreenPoint, factor: number): Vec2 => ({
  x: origin.x + (t.x - origin.x) * factor,
  y: origin.y + (t.y - origin.y) * factor,
})

const rotateAboutOrigin = (t: Vec2, origin: ScreenPoint, delta: number): Vec2 => {
  if (delta === 0) return t
  const c = Math.cos(delta), s = Math.sin(delta)
  const dx = t.x - origin.x
  const dy = t.y - origin.y
  return { x: origin.x + dx * c - dy * s, y: origin.y + dx * s + dy * c }
}

const applyRotationSnap = (next: number, snap?: number): number => {
  if (!snap || snap <= 0) return next
  const snapped = Math.round(next / snap) * snap
  return Math.abs(next - snapped) < snap * 0.1 ? snapped : next
}
