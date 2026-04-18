import type { HistoryBudget, HistoryEntry, HistoryPayload } from '../types/history.js'
import type { LayerId, TransactionId } from '../types/ids.js'
import { historyEntryId, transactionId } from '../types/ids.js'
import { nextId } from '../util/id.js'
import { now } from '../util/clock.js'

export type HistoryRecordInput = {
  readonly kind: string
  readonly affectedLayerIds: readonly LayerId[]
  readonly undoPayload: HistoryPayload
  readonly redoPayload: HistoryPayload
  readonly approxBytes: number
  readonly metadata?: Readonly<Record<string, unknown>>
}

const DEFAULT_BUDGET: HistoryBudget = { maxBytes: 64 * 1024 * 1024 }

type Transaction = {
  readonly id: TransactionId
  readonly label: string
  readonly entries: HistoryEntry[]
}

export class HistoryStore {
  private readonly undoStack: HistoryEntry[] = []
  private readonly redoStack: HistoryEntry[] = []
  private activeTx: Transaction | null = null
  private bytes = 0
  private readonly budget: HistoryBudget

  constructor(budget: HistoryBudget = DEFAULT_BUDGET) {
    this.budget = budget
  }

  record(input: HistoryRecordInput): HistoryEntry {
    const tx = this.activeTx
    const entry: HistoryEntry = (() => {
      const base: {
        id: ReturnType<typeof historyEntryId>
        kind: string
        timestamp: number
        affectedLayerIds: readonly LayerId[]
        undoPayload: HistoryPayload
        redoPayload: HistoryPayload
        approxBytes: number
        metadata?: Readonly<Record<string, unknown>>
        transactionId?: TransactionId
      } = {
        id: historyEntryId(nextId('hist')),
        kind: input.kind,
        timestamp: now(),
        affectedLayerIds: input.affectedLayerIds,
        undoPayload: input.undoPayload,
        redoPayload: input.redoPayload,
        approxBytes: input.approxBytes,
      }
      if (input.metadata !== undefined) base.metadata = input.metadata
      if (tx) base.transactionId = tx.id
      return base as HistoryEntry
    })()
    if (tx) {
      tx.entries.push(entry)
    } else {
      this.pushUndo(entry)
      this.clearRedo()
      this.evict()
    }
    return entry
  }

  beginTransaction(label: string): TransactionId {
    if (this.activeTx) return this.activeTx.id
    const id = transactionId(nextId('tx'))
    this.activeTx = { id, label, entries: [] }
    return id
  }

  commitTransaction(id: TransactionId): boolean {
    if (!this.activeTx || this.activeTx.id !== id) return false
    const tx = this.activeTx
    this.activeTx = null
    if (tx.entries.length === 0) return true
    for (const entry of tx.entries) this.pushUndo(entry)
    this.clearRedo()
    this.evict()
    return true
  }

  rollbackTransaction(id: TransactionId): readonly HistoryEntry[] {
    if (!this.activeTx || this.activeTx.id !== id) return []
    const tx = this.activeTx
    this.activeTx = null
    return tx.entries.reverse()
  }

  undo(): HistoryEntry | null {
    if (this.activeTx) return null
    const entry = this.undoStack.pop()
    if (!entry) return null
    this.bytes -= entry.approxBytes
    this.redoStack.push(entry)
    return entry
  }

  redo(): HistoryEntry | null {
    if (this.activeTx) return null
    const entry = this.redoStack.pop()
    if (!entry) return null
    this.pushUndo(entry)
    return entry
  }

  hasUndo(): boolean { return this.undoStack.length > 0 }
  hasRedo(): boolean { return this.redoStack.length > 0 }
  inTransaction(): boolean { return this.activeTx !== null }

  clearRedo(): void {
    this.redoStack.length = 0
  }

  clear(): void {
    this.undoStack.length = 0
    this.redoStack.length = 0
    this.activeTx = null
    this.bytes = 0
  }

  size(): number { return this.undoStack.length + this.redoStack.length }
  byteUsage(): number { return this.bytes }

  private pushUndo(entry: HistoryEntry): void {
    this.undoStack.push(entry)
    this.bytes += entry.approxBytes
  }

  private evict(): void {
    while (this.undoStack.length > 0 &&
           (this.bytes > this.budget.maxBytes ||
            (this.budget.maxEntries !== undefined && this.undoStack.length > this.budget.maxEntries))) {
      const removed = this.undoStack.shift()
      if (!removed) break
      this.bytes -= removed.approxBytes
    }
  }
}
