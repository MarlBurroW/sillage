import { useLayoutEffect } from 'react'

/**
 * The way out of a layer React has just removed.
 *
 * Half the app's windows are written `{editing ? <Dialog onClose={…} /> : null}`: the parent drops
 * them at once, and no stylesheet can animate what is gone. So the layer leaves a still picture of
 * itself where it stood, which plays the exit and removes itself. Closing keeps no hold on the app:
 * focus, scrolling and the page behind are back at once, and what the layer showed cannot empty
 * itself on the way out.
 */

/** Longer than any exit in styles/overlays.css: a picture never stays behind. */
const LONGEST_MS = 600

/** What a picture cannot hold: it would load again, or start playing. */
const LIVE_CONTENT = 'iframe, video, audio, object, embed'

/** A still copy of a layer, standing where it stands: for whoever moves it out itself. */
export function picture(node: HTMLElement): HTMLElement {
  const copy = node.cloneNode(true) as HTMLElement
  const from = [node, ...node.querySelectorAll<HTMLElement>('*')]
  const to = [copy, ...copy.querySelectorAll<HTMLElement>('*')]
  const scrolled: [HTMLElement, number, number][] = []
  from.forEach((original, index) => {
    const twin = to[index]
    if (!twin) return
    if (original.scrollTop || original.scrollLeft) scrolled.push([twin, original.scrollTop, original.scrollLeft])
    if (original instanceof HTMLCanvasElement && twin instanceof HTMLCanvasElement && original.width && original.height) twin.getContext('2d')?.drawImage(original, 0, 0)
    if (twin instanceof HTMLInputElement && twin.hasAttribute('value')) {
      // React writes what is typed in the markup too: a secret just saved has no place in a picture.
      twin.value = (original as HTMLInputElement).value
      twin.removeAttribute('value')
    }
    // Two radios of one name in a document would uncheck each other; two ids would confuse labels.
    twin.removeAttribute('id')
    twin.removeAttribute('name')
    twin.removeAttribute('role')
  })
  for (const live of copy.querySelectorAll(LIVE_CONTENT)) {
    const blank = document.createElement('div')
    blank.className = live.className
    blank.style.cssText = (live as HTMLElement).style.cssText
    live.replaceWith(blank)
  }
  // Caught on its way in, or under the finger: it leaves from where it is seen.
  const { translate, opacity, scale, position } = getComputedStyle(node)
  Object.assign(copy.style, { translate, opacity, scale, pointerEvents: 'none' })
  // One in a row of others (a notification): it holds its place without keeping them from closing up.
  if (position === 'static' || position === 'relative') {
    const box = node.offsetParent?.getBoundingClientRect()
    Object.assign(copy.style, {
      position: 'fixed', margin: '0', width: `${node.offsetWidth}px`, height: `${node.offsetHeight}px`,
      left: `${(box?.left ?? 0) + node.offsetLeft}px`, top: `${(box?.top ?? 0) + node.offsetTop}px`,
    })
  }
  copy.dataset.state = 'closed'
  copy.dataset.leaving = ''
  copy.ariaHidden = 'true'
  copy.inert = true
  queueMicrotask(() => { for (const [twin, top, left] of scrolled) { twin.scrollTop = top; twin.scrollLeft = left } })
  return copy
}

/** While the layer's elements are still in the page: the cleanup of a layout effect runs before React takes them out. */
function playExit(nodes: (HTMLElement | null)[]): void {
  for (const node of nodes) {
    if (!node?.isConnected) continue
    const copy = picture(node)
    node.before(copy)
    const remove = () => copy.remove()
    // Radix places a panel through a box around it: the panel inside is what moves.
    const moving = copy.hasAttribute('data-radix-popper-content-wrapper') ? copy.firstElementChild : copy
    copy.addEventListener('animationend', (event) => { if (event.target === moving) remove() })
    setTimeout(remove, LONGEST_MS)
  }
}

/** Plays the exit of a component's own layer when React removes it. `layers` is read once, as it mounts. */
export function useExit(layers: () => (HTMLElement | null)[]): void {
  useLayoutEffect(() => {
    // React's development mode mounts twice in a row: only a layer that was seen has an exit.
    let seen = false
    const frame = requestAnimationFrame(() => { seen = true })
    const nodes = layers()
    return () => {
      cancelAnimationFrame(frame)
      if (seen) playExit(nodes)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The elements it mounted with.
  }, [])
}
