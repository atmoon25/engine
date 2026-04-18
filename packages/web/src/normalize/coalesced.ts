type CoalescedSource = {
  getCoalescedEvents?: () => readonly PointerEvent[]
}

export const extractCoalescedSamples = (event: PointerEvent): readonly PointerEvent[] => {
  const src = event as PointerEvent & CoalescedSource
  if (typeof src.getCoalescedEvents === 'function') {
    const list = src.getCoalescedEvents()
    if (list.length > 0) return list
  }
  return [event]
}
