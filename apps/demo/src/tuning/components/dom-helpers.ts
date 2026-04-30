/**
 * Tiny DOM helpers used by the wizard components. Kept as a separate
 * module so each component file stays focused on layout concerns.
 */

export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Partial<Record<string, string>> & { className?: string },
  children?: readonly (HTMLElement | string)[],
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue
      if (k === 'className') node.className = v
      else node.setAttribute(k, v)
    }
  }
  if (children) {
    for (const c of children) {
      node.append(typeof c === 'string' ? document.createTextNode(c) : c)
    }
  }
  return node
}

export const clearChildren = (node: HTMLElement): void => {
  while (node.firstChild) node.removeChild(node.firstChild)
}

export const button = (
  label: string,
  onClick: () => void,
  attrs?: { className?: string; title?: string; disabled?: boolean },
): HTMLButtonElement => {
  const b = el('button', { className: attrs?.className ?? 'tw-btn' }, [label])
  if (attrs?.title) b.title = attrs.title
  if (attrs?.disabled) b.disabled = true
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}
