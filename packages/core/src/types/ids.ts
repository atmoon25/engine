type Brand<K, T> = K & { readonly __brand: T }

export type LayerId = Brand<string, 'LayerId'>
export type StrokeId = Brand<string, 'StrokeId'>
export type HistoryEntryId = Brand<string, 'HistoryEntryId'>
export type DocumentId = Brand<string, 'DocumentId'>
export type TransactionId = Brand<string, 'TransactionId'>

export const layerId = (s: string): LayerId => s as LayerId
export const strokeId = (s: string): StrokeId => s as StrokeId
export const historyEntryId = (s: string): HistoryEntryId => s as HistoryEntryId
export const documentId = (s: string): DocumentId => s as DocumentId
export const transactionId = (s: string): TransactionId => s as TransactionId
