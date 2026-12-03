import { oklchHex } from './color.js'

/** The Sillage mark, in its 100 × 100 box (`docs/brand/symbol.svg`). */
const WAVES = [
  'M4 79C28 79 20 21 46 21H59C35 21 43 79 17 79Z',
  'M23 79C47 79 39 21 65 21H78C54 21 62 79 36 79Z',
  'M42 79C66 79 58 21 84 21H97C73 21 81 79 55 79Z',
]

/** The mark in the account's wake gradient, drawn since the hue is the user's choice. */
function drawMark(size: number, hue: number): ImageData {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d')!
  context.scale(size / 100, size / 100)
  const gradient = context.createLinearGradient(0, 100, 100, 0)
  // Mid-light colours, so the mark reads on light and dark toolbars alike.
  gradient.addColorStop(0, oklchHex(0.62, 0.19, hue))
  gradient.addColorStop(1, oklchHex(0.64, 0.19, hue + 40))
  context.fillStyle = gradient
  for (const wave of WAVES) context.fill(new Path2D(wave))
  return context.getImageData(0, 0, size, size)
}

let drawn: { hue: number; icons: Record<number, ImageData> } | null = null

/**
 * The toolbar icon carries the state at a glance, like an ad blocker's: grey when Sillage may not
 * touch the browser, in the account's colours when it may, with the number of controlled tabs, and
 * an amber “!” when a session is waiting for the switch.
 */
export async function renderBadge(state: { enabled: boolean; held: number; ringing: boolean; hue: number }): Promise<void> {
  if (!state.enabled) await chrome.action.setIcon({ path: { 16: 'icons/off-16.png', 32: 'icons/off-32.png' } })
  else {
    try {
      if (drawn?.hue !== state.hue) drawn = { hue: state.hue, icons: { 16: drawMark(16, state.hue), 32: drawMark(32, state.hue) } }
      await chrome.action.setIcon({ imageData: drawn.icons })
    } catch {
      await chrome.action.setIcon({ path: { 16: 'icons/on-16.png', 32: 'icons/on-32.png' } })
    }
  }
  if (!state.enabled && state.ringing) {
    await chrome.action.setBadgeBackgroundColor({ color: '#cf7b00' })
    await chrome.action.setBadgeTextColor({ color: '#1a131c' })
    await chrome.action.setBadgeText({ text: '!' })
    return
  }
  await chrome.action.setBadgeBackgroundColor({ color: oklchHex(0.56, 0.19, state.hue) })
  await chrome.action.setBadgeTextColor({ color: '#ffffff' })
  await chrome.action.setBadgeText({ text: state.enabled && state.held > 0 ? String(state.held) : '' })
}
