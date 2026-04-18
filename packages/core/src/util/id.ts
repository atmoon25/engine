/**
 * Generates a short, unique id with a prefix. Uses `crypto.getRandomValues`
 * when available, with a `Math.random` fallback for non-secure contexts.
 */
export const nextId = (prefix: string): string => {
  const bytes = new Uint8Array(8)
  const g: { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } } =
    globalThis as unknown as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }
  if (g.crypto?.getRandomValues) {
    g.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0
    hex += byte.toString(16).padStart(2, '0')
  }
  return `${prefix}_${hex}`
}
