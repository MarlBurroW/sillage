import { DEFAULT_GROUP_COLOR, GROUP_COLORS } from './groups.js'
import { readLocal, readSession, type HeldTab, type Status } from './storage.js'
import { DEFAULT_THEME, readTheme } from './theme.js'
import type { Owner } from './protocol.js'

/** The popup only reads storage and writes the switch; the worker does the rest. */

const t = (key: string, ...subs: string[]) => chrome.i18n.getMessage(key, subs)
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const STATUS_TEXT: Record<Status, string> = {
  connected: 'statusConnected',
  connecting: 'statusConnecting',
  offline: 'statusOffline',
  unlinked: 'statusUnlinked',
  refused: 'statusRefused',
  outdated: 'statusOutdated',
  sillageOutdated: 'statusSillageOutdated',
}

for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = t(element.dataset.i18n!)

let enabled = false
let instance: string | null = null
/** The switch as last drawn: turning it on while the popup is open plays the wake once. */
let drawnOn: boolean | null = null

$('switch').addEventListener('click', () => {
  void chrome.storage.local.set({ enabled: !enabled })
})
$('open').addEventListener('click', () => {
  if (instance) void chrome.tabs.create({ url: instance })
})
/** Settings › Your browser of a Sillage with its “Link a browser” window open: it finds this extension. */
const openLinkDialog = (origin: string) => {
  void chrome.storage.local.set({ lastInstance: origin })
  void chrome.tabs.create({ url: new URL('/settings/navigateur?link=1', origin).href })
  window.close()
}
/** Looked up once per opening, and only while nothing is linked: the tabs barely change meanwhile. */
let sillagesOpen: Promise<string[]> | null = null
$('mark').addEventListener('animationend', () => $('mark').classList.remove('echo'))
$('find').addEventListener('submit', (event) => {
  event.preventDefault()
  const typed = $<HTMLInputElement>('address').value.trim()
  const origin = sillageOrigin(typed)
  $('address-error').hidden = origin !== null
  if (origin) openLinkDialog(origin)
})
chrome.storage.onChanged.addListener(() => void render())
void render()

async function render(): Promise<void> {
  const local = await readLocal()
  const session = await readSession()
  enabled = local.enabled ?? false
  instance = local.link?.instance ?? null
  const status = local.link ? session.status ?? 'connecting' : 'unlinked'
  // A refused link is as good as none: the switch and the tabs mean nothing until it is redone, or
  // until one side updates to the protocol the other speaks.
  const linked = Boolean(local.link) && status !== 'refused' && status !== 'outdated' && status !== 'sillageOutdated'

  // The look of the Sillage this browser is linked to; Sillage's own until then.
  const theme = linked ? readTheme(local.theme) : DEFAULT_THEME
  const root = document.documentElement
  root.dataset.mode = theme.mode
  root.style.setProperty('--hue', String(theme.hue))
  root.style.setProperty('--tint', String(theme.tint))

  const name = linked ? local.label : undefined
  const heading = $('name')
  heading.textContent = name ?? t('extName')
  heading.title = name ? t('browserNameHint') : ''
  $('instance').textContent = instance && linked ? new URL(instance).host : ''
  $('where').hidden = !linked
  const badge = $('status')
  badge.dataset.state = status
  badge.textContent = t(STATUS_TEXT[status])

  const on = linked && enabled
  const mark = $('mark')
  mark.toggleAttribute('data-on', on)
  if (drawnOn === false && on) mark.classList.add('echo')
  drawnOn = on

  $('linked').hidden = !linked
  $('away').hidden = linked
  $('footer').hidden = !instance || !linked
  if (!linked) {
    const away = status === 'outdated' || status === 'sillageOutdated' || status === 'refused' ? status : 'unlinked'
    $('away-title').textContent = t(`${away}Title`)
    $('away-hint').textContent = t(`${away}Hint`)
    const find = away === 'unlinked' || away === 'refused'
    $('find').hidden = !find
    void renderFound(find)
    const address = $<HTMLInputElement>('address')
    // Filled once per opening, so a storage change does not erase what the user is typing.
    if (find && !address.value && !address.dataset.filled) {
      address.value = local.lastInstance ?? instance ?? ''
      address.dataset.filled = 'true'
    }
    return
  }

  $('switch').setAttribute('aria-checked', String(enabled))
  $('panel').toggleAttribute('data-on', enabled)
  $('switch-hint').textContent = t(enabled ? 'availableOn' : 'availableOff')
  renderRings(enabled ? [] : session.rings ?? [])
  await renderTabs(session.held ?? [])
}

function renderRings(rings: Owner[]): void {
  const box = $('rings')
  box.hidden = rings.length === 0
  box.replaceChildren(...rings.map((owner) => {
    const line = document.createElement('p')
    const title = document.createElement('strong')
    title.textContent = t('ringTitle', `« ${owner.title || t('untitledSession')} »`)
    const hint = document.createElement('span')
    hint.textContent = t('ringHint')
    line.append(title, hint)
    return line
  }))
}

async function renderTabs(held: HeldTab[]): Promise<void> {
  const items = await Promise.all(held.map(async (entry) => {
    const tab = await chrome.tabs.get(entry.tabId).catch(() => null)
    const item = document.createElement('li')
    // The colour of the tab's group in the tab strip, so the two are matched at a glance.
    item.dataset.group = GROUP_COLORS[entry.owner.agent ?? ''] ?? DEFAULT_GROUP_COLOR
    const what = document.createElement('span')
    what.className = 'what'
    const title = document.createElement('span')
    title.className = 'title'
    title.textContent = tab?.title || tab?.url || String(entry.tabId)
    const owner = document.createElement('span')
    owner.className = 'owner'
    owner.textContent = entry.owner.title || t('untitledSession')
    what.append(title, owner)
    const back = document.createElement('button')
    back.type = 'button'
    back.className = 'quiet'
    back.textContent = t('takeBack')
    back.addEventListener('click', () => void chrome.runtime.sendMessage({ type: 'takeBack', tabId: entry.tabId }))
    item.append(icon(tab), what, back)
    return item
  }))
  $('tab-list').replaceChildren(...items)
  $('no-tabs').hidden = items.length > 0
}

/** One button per Sillage open in this browser, each opening its “Link a browser” window. */
async function renderFound(show: boolean): Promise<void> {
  const origins = show ? await (sillagesOpen ??= openSillages()) : []
  const list = $('found-list')
  list.replaceChildren(...origins.map((origin) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'primary'
    button.textContent = t('foundLink', new URL(origin).host)
    button.addEventListener('click', () => openLinkDialog(origin))
    return button
  }))
  $('found').hidden = origins.length === 0
}

/**
 * The Sillage instances open in this browser: tabs whose title ends with “Sillage”, as Sillage's
 * pages do, confirmed by the instance's public description. The Desktop app's Sillage is left
 * out: this browser has no session there, so it links from the app's own window.
 */
async function openSillages(): Promise<string[]> {
  const origins = new Set<string>()
  for (const tab of await chrome.tabs.query({})) {
    if (!tab.url || !(tab.title ?? '').endsWith('Sillage')) continue
    try {
      const url = new URL(tab.url)
      if (url.protocol === 'https:' || url.protocol === 'http:') origins.add(url.origin)
    } catch {
      // An address Chrome shows but URL cannot parse is no Sillage.
    }
  }
  const confirmed = await Promise.all([...origins].map(async (origin) => {
    try {
      const response = await fetch(new URL('/api/system/instance', origin), { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(3000) })
      const info = (await response.json()) as { profile?: unknown; capabilities?: unknown }
      return info.profile === 'server' && typeof info.capabilities === 'object' && info.capabilities !== null ? origin : null
    } catch {
      return null
    }
  }))
  return confirmed.filter((origin): origin is string => origin !== null)
}

/** The origin of what the user typed: `sillage.example.com` gets https, anything but http(s) is refused. */
function sillageOrigin(typed: string): string | null {
  if (!typed) return null
  try {
    const url = new URL(/^[a-z][\w+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname ? url.origin : null
  } catch {
    return null
  }
}

/** The site's icon when the page has a loadable one, else its first letter. */
function icon(tab: chrome.tabs.Tab | null): HTMLElement {
  const url = tab?.favIconUrl ?? ''
  if (/^(https?|data):/.test(url)) {
    const image = document.createElement('img')
    image.className = 'favicon'
    image.alt = ''
    image.src = url
    return image
  }
  const letter = document.createElement('span')
  letter.className = 'letter'
  let host = ''
  try {
    host = new URL(tab?.url ?? '').hostname.replace(/^www\./, '')
  } catch {
    // An unloaded tab has no address yet.
  }
  letter.textContent = (host[0] ?? '·').toUpperCase()
  return letter
}
