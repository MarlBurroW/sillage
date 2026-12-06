import type { Session } from 'electron'
import { cspFramableBy } from '@sillage/protocol/frame-policy'

/** Where Desktop's Preview tab points its frame (`127.0.0.1:<port>`), whatever the port. */
const LOOPBACK = ['http://127.0.0.1/*', 'http://localhost/*', 'http://[::1]/*']

/**
 * Desktop's Preview tab frames the dev server straight from the interface, on another origin than
 * Sillage's, so apps that refuse frames stayed blank. Same rewrite as Server's preview listener:
 * Sillage joins the app's frame-ancestors, the rest of its policy stays.
 *
 * Only loopback frames of an interface window, and never Sillage's own: its raw files and exports
 * keep their policy, and so do third-party frames (a video an app embeds). Electron keeps a single
 * `onHeadersReceived` listener per session: extend this one rather than registering another.
 */
export function allowPreviewFrames(session: Session, interfaceOrigin: () => string): void {
  session.webRequest.onHeadersReceived({ urls: LOOPBACK }, (details, callback) => {
    const origin = interfaceOrigin()
    const headers = details.responseHeaders
    const inInterface = (url: string | undefined) => Boolean(origin && url && URL.canParse(url) && new URL(url).origin === origin)
    if (details.resourceType !== 'subFrame' || !headers || inInterface(details.url) || !inInterface(details.webContents?.getURL())) {
      callback({})
      return
    }
    // Electron keeps the server's header case: look the two up whatever it is.
    const named = (name: string) => Object.keys(headers).filter((key) => key.toLowerCase() === name)
    const value = (name: string) => named(name).flatMap((key) => headers[key] ?? []).join(', ') || undefined
    const csp = cspFramableBy(value('content-security-policy'), value('x-frame-options'), [origin])
    const kept = Object.fromEntries(Object.entries(headers).filter(([key]) => !['content-security-policy', 'x-frame-options'].includes(key.toLowerCase())))
    callback({ responseHeaders: csp === undefined ? kept : { ...kept, 'Content-Security-Policy': [csp] } })
  })
}
