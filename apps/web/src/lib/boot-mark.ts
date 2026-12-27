import { hexOf } from './theme'

/**
 * The startup mark of `index.html` covers the wait before anything can render: the bundle,
 * the language catalog, the session check. Remove it once a first screen takes its place.
 */
export function dismissBootMark(): void {
  const boot = document.getElementById('boot')
  if (!boot) return
  if (document.documentElement.dataset.boot !== 'app') return boot.remove()
  // An installed app covers the page with it, and uncovers the first screen in one short fade.
  boot.classList.add('leaving')
  setTimeout(() => boot.remove(), 200)
}

/** Height iOS takes from an installed app's page for its status bar, which the mark is centred without. */
const STATUS_BAR = 62

/**
 * What iOS shows from the tap on the icon to the first frame, a blank screen unless the page
 * declares a picture of exactly the device's size: the startup mark, at its place and in the
 * colours of the theme, so that the start is one picture. Drawn here rather than shipped, which
 * would take one file per model of iPhone and iPad, direction and theme. The system keeps the one
 * it found when the app was added to the Home Screen.
 */
export function declareLaunchPicture(): void {
  const mark = document.querySelector('#boot svg')
  // Only iOS has the property, installed or not.
  if (!mark || !('standalone' in navigator)) return
  const accent = hexOf(getComputedStyle(mark).fill)
  const shape = new Path2D()
  for (const path of mark.querySelectorAll('path')) shape.addPath(new Path2D(path.getAttribute('d') ?? ''))
  // Well after the start it is meant for, which has better to do.
  setTimeout(() => draw(shape, accent), 5_000)
}

function draw(shape: Path2D, accent: string): void {
  const [short, long] = [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)]
  const ratio = window.devicePixelRatio
  for (const orientation of ['portrait', 'landscape'] as const) {
    const [width, height] = orientation === 'portrait' ? [short, long] : [long, short]
    const picture = document.createElement('canvas')
    picture.width = width * ratio
    picture.height = height * ratio
    const pen = picture.getContext('2d')
    if (!pen) return
    pen.fillStyle = hexOf(getComputedStyle(document.documentElement).backgroundColor)
    pen.fillRect(0, 0, picture.width, picture.height)
    // 72 px of a square of 100, its middle 20 px above that of the page.
    pen.translate((width / 2 - 36) * ratio, ((height - (orientation === 'portrait' ? STATUS_BAR : 0)) / 2 - 56) * ratio)
    pen.scale(0.72 * ratio, 0.72 * ratio)
    pen.fillStyle = accent
    pen.fill(shape)
    const link = document.createElement('link')
    link.rel = 'apple-touch-startup-image'
    link.media = `(device-width: ${short}px) and (device-height: ${long}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: ${orientation})`
    link.href = picture.toDataURL('image/png')
    document.head.append(link)
  }
}
