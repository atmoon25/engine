export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`invariant: ${message}`)
  }
}

export function unreachable(value: never, message = 'unreachable case'): never {
  throw new Error(`${message}: ${String(value)}`)
}
