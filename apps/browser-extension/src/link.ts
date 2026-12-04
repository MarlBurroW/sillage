import { browserIdentity } from './identity.js'
import { EXTENSION_PATH, PROTOCOL_VERSION, protocolMismatch } from './protocol.js'
import { readLocal, writeLocal, type Link } from './storage.js'
import { DEFAULT_THEME, readTheme } from './theme.js'

/**
 * The page Sillage opens to link this browser (`link.html#instance=…&ticket=…`): an extension
 * installed from the Chrome Web Store carries no stamped address, so Sillage hands one over with a
 * single-use ticket. Any site could open this page too, hence the address shown for the user to
 * confirm, and nothing at all inside a frame, where a site could lure the click.
 */

type Failure = 'expired' | 'refused' | 'unreachable' | 'outdated' | 'sillageOutdated'

class LinkFailure extends Error {
  constructor(readonly reason: Failure) {
    super(reason)
  }
}

const t = (key: string, ...subs: string[]) => chrome.i18n.getMessage(key, subs)
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

void start()

async function start(): Promise<void> {
  if (window.top !== window) return
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = t(element.dataset.i18n!)
  document.title = t('linkTitle')
  const params = new URLSearchParams(location.hash.slice(1))
  // The ticket leaves the address bar and the history at once.
  history.replaceState(null, '', location.pathname)
  const local = await readLocal()
  const theme = local.link ? readTheme(local.theme) : DEFAULT_THEME
  document.documentElement.dataset.mode = theme.mode
  document.documentElement.style.setProperty('--hue', String(theme.hue))
  document.documentElement.style.setProperty('--tint', String(theme.tint))
  document.body.hidden = false

  const instance = origin(params.get('instance'))
  const ticket = params.get('ticket') ?? ''
  if (!instance || !/^[\w-]{16,200}$/.test(ticket)) {
    show('failed', t('linkInvalidTitle'), t('linkInvalidHint'))
    return
  }
  $('host').textContent = new URL(instance).host
  const current = local.link?.instance
  if (current && current !== instance) {
    $('replaces').textContent = t('linkReplaces', new URL(current).host)
    $('replaces').hidden = false
  }
  show('confirm')
  $('cancel').addEventListener('click', () => window.close())
  $('confirm').addEventListener('click', async () => {
    const button = $<HTMLButtonElement>('confirm')
    button.disabled = true
    button.textContent = t('linkWorking')
    try {
      const link = await enroll(instance, ticket, browserIdentity(local.enabled ?? false))
      // Name and look belonged to the previous Sillage: the new one sends its own on connection.
      await chrome.storage.local.remove(['label', 'theme'])
      await writeLocal({ link })
      show('done')
      // Back to the Sillage tab that opened this one, where the new browser gets its name. A tab
      // the user opened by hand cannot close itself and simply stays on this message.
      setTimeout(() => window.close(), 1500)
    } catch (err) {
      const reason = err instanceof LinkFailure ? err.reason : 'unreachable'
      show('failed', t(`linkFailed_${reason}`), t(`linkFailedHint_${reason}`, new URL(instance).host))
    }
  })
}

function show(view: 'confirm' | 'done' | 'failed', title?: string, hint?: string): void {
  for (const name of ['confirm', 'done', 'failed']) $(`${name}-view`).hidden = name !== view
  if (view === 'failed') {
    $('failed-title').textContent = title ?? ''
    $('failed-hint').textContent = hint ?? ''
  }
}

/** The Sillage address, as an origin: anything but a web address is refused. */
function origin(value: string | null): string | null {
  try {
    const url = new URL(value ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch {
    return null
  }
}

/**
 * Spends the ticket for this browser's credentials, over the socket the worker uses afterwards.
 * Nothing is stored unless it succeeds, so a stale ticket leaves an existing link alone.
 */
function enroll(instance: string, ticket: string, identity: ReturnType<typeof browserIdentity>): Promise<Link> {
  return new Promise((resolve, reject) => {
    const url = new URL(EXTENSION_PATH, instance)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    let settled = false
    const settle = (outcome: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      outcome()
    }
    const timer = setTimeout(() => settle(() => {
      socket.close()
      reject(new LinkFailure('unreachable'))
    }), 15_000)
    socket.onmessage = (event) => {
      let message: { event?: string; params?: Record<string, unknown> }
      try {
        message = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (message.event === 'challenge') {
        const mismatch = protocolMismatch(message.params)
        if (mismatch) {
          settle(() => {
            socket.close(1000, 'protocol')
            reject(new LinkFailure(mismatch))
          })
          return
        }
        socket.send(JSON.stringify({ event: 'enroll', params: { protocol: PROTOCOL_VERSION, ticket, ...identity } }))
        return
      }
      const { deviceId, secret } = message.params ?? {}
      if (message.event === 'enrolled' && typeof deviceId === 'string' && typeof secret === 'string') {
        settle(() => {
          socket.close(1000, 'enrolled')
          resolve({ instance, deviceId, secret })
        })
      }
    }
    // 4401: the ticket expired or was spent. 4403: this Sillage refuses the extension. 4426: too old.
    socket.onclose = (event) => settle(() => reject(new LinkFailure(
      event.code === 4401 ? 'expired' : event.code === 4403 ? 'refused' : event.code === 4426 ? 'outdated' : 'unreachable',
    )))
  })
}
