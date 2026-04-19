import type { ColorRGBA } from '@drawtopia/engine-core'

/**
 * Native color picker plus a 16-swatch palette grid. Either updates the
 * current color; the active swatch is outlined for clarity.
 */
export type ColorPaletteHandles = {
  getColor: () => ColorRGBA
  setColor: (hex: string) => void
  onChange: (handler: (color: ColorRGBA) => void) => () => void
}

const PALETTE: readonly string[] = [
  '#000000', '#444444', '#888888', '#ffffff',
  '#e63946', '#f4a261', '#ffd166', '#a8dadc',
  '#457b9d', '#1d3557', '#06d6a0', '#118ab2',
  '#7b2cbf', '#ef476f', '#073b4c', '#8d6e63',
]

export const wireColorPalette = (): ColorPaletteHandles => {
  const picker = document.getElementById('color-picker') as HTMLInputElement | null
  const grid = document.getElementById('color-palette')
  if (!picker || !grid) throw new Error('color-palette: missing DOM elements')

  let currentHex = picker.value || '#222222'
  let color = hexToRgba(currentHex)
  const handlers: ((c: ColorRGBA) => void)[] = []

  const buttons: HTMLButtonElement[] = []

  const refreshActive = (): void => {
    for (const b of buttons) {
      b.classList.toggle('active', normalizeHex(b.dataset.hex ?? '') === normalizeHex(currentHex))
    }
  }

  const setColor = (hex: string): void => {
    currentHex = normalizeHex(hex)
    color = hexToRgba(currentHex)
    picker.value = currentHex
    refreshActive()
    for (const h of handlers) h(color)
  }

  for (const hex of PALETTE) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'swatch-btn'
    btn.style.background = hex
    btn.dataset.hex = hex
    btn.title = hex
    btn.setAttribute('aria-label', `Select color ${hex}`)
    btn.addEventListener('click', () => setColor(hex))
    grid.appendChild(btn)
    buttons.push(btn)
  }

  picker.addEventListener('input', () => setColor(picker.value))
  refreshActive()

  return {
    getColor: () => color,
    setColor,
    onChange: handler => {
      handlers.push(handler)
      return () => {
        const idx = handlers.indexOf(handler)
        if (idx >= 0) handlers.splice(idx, 1)
      }
    },
  }
}

const normalizeHex = (hex: string): string => {
  let v = hex.trim()
  if (!v.startsWith('#')) v = `#${v}`
  return v.toLowerCase()
}

const hexToRgba = (hex: string): ColorRGBA => {
  const v = normalizeHex(hex)
  const r = parseInt(v.slice(1, 3), 16) / 255
  const g = parseInt(v.slice(3, 5), 16) / 255
  const b = parseInt(v.slice(5, 7), 16) / 255
  return { r, g, b, a: 1 }
}
