import type { LockedStrokeConfig, StrokePhase, StrokeSession } from '../types/stroke.js'
import type { StrokeId } from '../types/ids.js'
import { StampGenerator } from './stamp-generator.js'

export type ManagedSession = {
  readonly session: StrokeSession
  readonly generator: StampGenerator
}

export class StrokeSessionManager {
  private readonly sessions = new Map<StrokeId, ManagedSession>()

  begin(input: { strokeId: StrokeId; pointerId: number; config: LockedStrokeConfig; startedAt: number }): ManagedSession {
    const session: StrokeSession = {
      id: input.strokeId,
      pointerId: input.pointerId,
      config: input.config,
      startedAt: input.startedAt,
      phase: 'active',
    }
    const managed: ManagedSession = {
      session,
      generator: new StampGenerator(input.config),
    }
    this.sessions.set(input.strokeId, managed)
    return managed
  }

  get(id: StrokeId): ManagedSession | null {
    return this.sessions.get(id) ?? null
  }

  setPhase(id: StrokeId, phase: StrokePhase): void {
    const m = this.sessions.get(id)
    if (m) m.session.phase = phase
  }

  finalize(id: StrokeId): void {
    this.sessions.delete(id)
  }

  cancel(id: StrokeId): void {
    this.sessions.delete(id)
  }

  hasActive(): boolean {
    for (const m of this.sessions.values()) {
      if (m.session.phase === 'active' || m.session.phase === 'finalizing') return true
    }
    return false
  }

  list(): readonly ManagedSession[] {
    return Array.from(this.sessions.values())
  }

  clear(): void {
    this.sessions.clear()
  }
}
