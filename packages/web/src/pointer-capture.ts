type CaptureCapable = {
  setPointerCapture?: (pointerId: number) => void
  releasePointerCapture?: (pointerId: number) => void
  hasPointerCapture?: (pointerId: number) => boolean
}

export const capturePointer = (target: Element, pointerId: number): void => {
  const t = target as Element & CaptureCapable
  try { t.setPointerCapture?.(pointerId) } catch { /* ignore */ }
}

export const releasePointer = (target: Element, pointerId: number): void => {
  const t = target as Element & CaptureCapable
  try {
    if (t.hasPointerCapture?.(pointerId)) t.releasePointerCapture?.(pointerId)
  } catch { /* ignore */ }
}
