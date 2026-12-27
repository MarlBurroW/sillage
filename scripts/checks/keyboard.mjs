/**
 * An on-screen keyboard, which Chromium never draws: what it changes for the page is played instead,
 * as on the iPhones that only shorten the visual viewport. For a browser that shortens the page
 * itself, resize the window. Install before the first `goto`; then, inside the page:
 *
 *   keyboard(320)                 // up, over the last 320 pixels
 *   keyboard(320, { slid: 40 })   // with the page slid 40 pixels behind it, as iOS shows a field
 *   keyboard(0)                   // down
 *   slide(20), pinch(2)           // the page dragged behind it, or enlarged with two fingers
 *
 * `emit: false` changes the size without an event, which WebKit sometimes does.
 */
export const installKeyboard = (page) => page.addInitScript(() => {
  const vv = window.visualViewport
  let hidden = 0, top = 0, scale = 1
  const own = (name) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(vv), name).get
  const [realHeight, realTop] = [own('height'), own('offsetTop')]
  Object.defineProperty(vv, 'height', { get: () => (realHeight.call(vv) - hidden) / scale })
  Object.defineProperty(vv, 'offsetTop', { get: () => realTop.call(vv) + top })
  Object.defineProperty(vv, 'scale', { get: () => scale })
  window.keyboard = (px, { slid = 0, emit = true } = {}) => { hidden = px; top = slid; if (emit) vv.dispatchEvent(new Event('resize')) }
  window.slide = (px) => { top = px; vv.dispatchEvent(new Event('scroll')) }
  window.pinch = (value) => { scale = value; vv.dispatchEvent(new Event('resize')) }
})
