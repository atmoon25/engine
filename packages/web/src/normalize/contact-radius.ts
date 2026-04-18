/**
 * Compute contact radius (in CSS pixels) from a PointerEvent's width/height.
 * Returns undefined when the browser doesn't report contact size (mouse,
 * older drivers, or when both dimensions are zero).
 *
 * Used by palm rejection policies and propagated into normalized samples so
 * downstream consumers (brush dynamics, future touch filters) have access
 * without re-reading DOM events.
 */
export const computeContactRadius = (event: PointerEvent): number | undefined => {
  const w = event.width
  const h = event.height
  if (typeof w !== 'number' || typeof h !== 'number') return undefined
  if (w <= 0 && h <= 0) return undefined
  return Math.max(w, h) / 2
}
