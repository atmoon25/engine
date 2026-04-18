type Handler<T> = (payload: T) => void

export class EventBus<EventMap extends Record<string, unknown>> {
  private readonly handlers = new Map<keyof EventMap, Set<Handler<EventMap[keyof EventMap]>>>()

  on<K extends keyof EventMap>(event: K, handler: Handler<EventMap[K]>): () => void {
    let bucket = this.handlers.get(event)
    if (!bucket) {
      bucket = new Set()
      this.handlers.set(event, bucket)
    }
    bucket.add(handler as Handler<EventMap[keyof EventMap]>)
    return () => {
      const b = this.handlers.get(event)
      if (b) b.delete(handler as Handler<EventMap[keyof EventMap]>)
    }
  }

  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
    const bucket = this.handlers.get(event)
    if (!bucket) return
    for (const handler of bucket) {
      try {
        ;(handler as Handler<EventMap[K]>)(payload)
      } catch {
        // Swallow handler errors so the engine never crashes on a bad listener.
      }
    }
  }

  clear(): void {
    this.handlers.clear()
  }
}
