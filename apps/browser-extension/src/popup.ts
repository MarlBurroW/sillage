import { DEFAULT_GROUP_COLOR, GROUP_COLORS } from './groups.js'
import { changeProfile, readLocal, readStates, disableAll, usable, type HeldTab, type Profile, type Status } from './storage.js'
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

document.documentElement.lang = chrome.i18n.getUILanguage()
for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = t(element.dataset.i18n!)

let current: Profile | undefined
let selection: string | null = null
let adding = false
let revision = 0
let drawnOn: boolean | null = null

$('switch').addEventListener('click', () => {
  if (current) void changeProfile(current.link, { enabled: !current.enabled })
})
$('stop').addEventListener('click', () => {
  void disableAll()
})
$('open').addEventListener('click', () => {
  if (current) void chrome.tabs.create({ url: current.link.instance })
})
$('back').addEventListener('click', () => {
  selection = null
  adding = false
  void render().then(() => ($('instances').querySelector('button') ?? $('add')).focus())
})
$('add').addEventListener('click', () => {
  adding = true
  $<HTMLInputElement>('address').value = ''
  $('address-error').hidden = true
  $('address').removeAttribute('aria-invalid')
  delete $('address').dataset.filled
  void render().then(() => $('address').focus())
})
const confirmation = $<HTMLDialogElement>('confirmation')
$('forget').addEventListener('click', () => {
  const profile = current
  if (!profile) return
  $('forget-address').textContent = profile.link.instance
  confirmation.returnValue = ''
  confirmation.onclose = () => {
    if (confirmation.returnValue === 'forget') {
      selection = null
      void changeProfile(profile.link, null)
    }
  }
  confirmation.showModal()
})
/** Settings › Your browser of a Sillage with its “Link a browser” window open: it finds this extension. */
const openLinkDialog = (origin: string) => {
  void chrome.storage.local.set({ lastInstance: origin })
  void chrome.tabs.create({ url: new URL('/settings/navigateur?link=1', origin).href })
  window.close()
}
/** Looked up once per opening, when looking for a new address: the tabs barely change meanwhile. */
let sillagesOpen: Promise<string[]> | null = null
$('mark').addEventListener('animationend', () => $('mark').classList.remove('echo'))
$('find').addEventListener('submit', (event) => {
  event.preventDefault()
  const typed = $<HTMLInputElement>('address').value.trim()
  const origin = sillageOrigin(typed)
  $('address-error').hidden = origin !== null
  $('address').setAttribute('aria-invalid', String(!origin))
  if (origin) openLinkDialog(origin)
})
chrome.storage.onChanged.addListener(() => void render())
void render()

function host(instance: string): string {
  const url = new URL(instance)
  return url.protocol === 'https:' ? url.host : url.origin
}

async function render(): Promise<void> {
  const version = ++revision
  const { profiles, lastInstance } = await readLocal()
  const states = await readStates(profiles)
  if (version !== revision) return
  if (!profiles.length) adding = false
  if (profiles.length < 2 || !profiles.some((p) => p.link.instance === selection)) selection = null
  const overview = !adding && profiles.length > 1 && !selection
  current = adding || overview ? undefined : profiles.find((p) => !selection || p.link.instance === selection)
  const state = current && states[profiles.indexOf(current)]
  const status = state?.status ?? 'unlinked'
  const instance = current?.link.instance
  const enabled = current?.enabled ?? false
  const linked = Boolean(current) && usable(status)
  const theme = current ? readTheme(current.theme) : DEFAULT_THEME
  const root = document.documentElement
  root.dataset.mode = theme.mode
  root.style.setProperty('--hue', String(theme.hue))
  root.style.setProperty('--tint', String(theme.tint))

  const name = current?.label
  $('name').textContent = name ?? t('extName')
  $('name').title = name ? t('browserNameHint') : ''
  $('instance').textContent = instance ? host(instance) : ''
  $('instance').title = instance ?? ''
  $('where').hidden = !current
  $('status').dataset.state = status
  $('status').textContent = t(STATUS_TEXT[status])
  const on = overview ? profiles.some((p, i) => p.enabled && usable(states[i]!.status)) : linked && enabled
  $('mark').toggleAttribute('data-on', on)
  if (drawnOn === false && on) $('mark').classList.add('echo')
  drawnOn = on
  $('stop').hidden = !overview
  $<HTMLButtonElement>('stop').disabled = !profiles.some((p) => p.enabled)
  $('back').hidden = !selection && !adding
  $('back').textContent = t(adding ? 'back' : 'allInstances')
  $('linked').hidden = !linked && !overview
  $('panel').hidden = !linked
  $('instances').hidden = !overview
  $('away').hidden = linked || overview
  $('footer').hidden = adding || !profiles.length
  $('open').hidden = !current
  $('forget').hidden = !current
  $('add').hidden = Boolean(selection)
  if (!overview) $('instances').replaceChildren()
  if (overview) {
    renderInstances(profiles, states.map((s) => s.status))
    renderRings(states.flatMap((s, i) => s.rings.map((owner) => ({ ...owner, origin: profiles[i]!.link.instance }))))
    await renderTabs(states.flatMap((s, i) => s.held.map((tab) => ({ ...tab, origin: profiles[i]!.link.instance }))), version)
    return
  }
  if (!linked) {
    const away = status === 'outdated' || status === 'sillageOutdated' || status === 'refused' ? status : 'unlinked'
    $('away-title').textContent = t(adding ? 'addInstance' : away + 'Title')
    $('away-hint').hidden = adding
    $('away-hint').textContent = t(away + 'Hint')
    const find = away === 'unlinked' || away === 'refused'
    $('find').hidden = !find
    void renderFound(find, profiles.filter((_, i) => usable(states[i]!.status)).map((p) => p.link.instance), version)
    const address = $<HTMLInputElement>('address')
    if (find && !adding && address.dataset.filled !== (instance ?? '')) {
      address.value = instance ?? lastInstance ?? ''
      address.dataset.filled = instance ?? ''
    }
    return
  }
  $('switch').setAttribute('aria-checked', String(enabled))
  $('panel').toggleAttribute('data-on', enabled)
  const hint = profiles.length > 1 ? 'instance' : 'available'
  $('switch-hint').textContent = t(hint + (enabled ? 'On' : 'Off'))
  renderRings(enabled ? [] : state!.rings)
  await renderTabs(state!.held, version)
}

/** Reuse the controls so a status update does not steal keyboard focus. */
function renderInstances(profiles: Profile[], statuses: Status[]): void {
  const list = $('instances')
  profiles.forEach(({ link, enabled, label }, i) => {
    const status = statuses[i]!
    const row = list.children[i] ?? document.createElement('div')
    if (!row.parentNode) {
      row.className = 'instance-row'
      const details = document.createElement('button')
      details.className = 'details'
      const where = document.createElement('span')
      where.className = 'where'
      where.append(document.createElement('span'), document.createElement('span'))
      where.lastElementChild!.className = 'status'
      details.append(document.createElement('strong'), where)
      const toggle = document.createElement('button')
      toggle.className = 'toggle'
      toggle.setAttribute('role', 'switch')
      toggle.append(document.createElement('span'))
      row.append(details, toggle)
      list.append(row)
    }
    const details = row.querySelector<HTMLButtonElement>('.details')!
    details.title = link.instance
    details.querySelector('strong')!.textContent = host(link.instance)
    details.querySelector('.where span')!.textContent = label ?? ''
    const badge = details.querySelector<HTMLElement>('.status')!
    badge.dataset.state = status === 'connected' && !enabled ? 'off' : status
    badge.textContent = status === 'connected' ? t(enabled ? 'accessOn' : 'accessOff') : t(STATUS_TEXT[status])
    details.onclick = () => {
      selection = link.instance
      void render().then(() => $('back').focus())
    }
    const toggle = row.querySelector<HTMLButtonElement>('.toggle')!
    toggle.disabled = !usable(status)
    toggle.setAttribute('aria-label', t('available') + ' · ' + host(link.instance))
    toggle.setAttribute('aria-checked', String(usable(status) && enabled))
    toggle.onclick = () => void changeProfile(link, { enabled: !enabled })
  })
  while (list.children.length > profiles.length) list.lastElementChild!.remove()
}

function renderRings(rings: (Owner & { origin?: string })[]): void {
  const box = $('rings')
  box.hidden = rings.length === 0
  box.replaceChildren(...rings.map((owner) => {
    const line = document.createElement('p')
    const title = document.createElement('strong')
    title.textContent = t('ringTitle', `« ${owner.title || t('untitledSession')} »`)
    const hint = document.createElement('span')
    hint.textContent = owner.origin ? host(owner.origin) : t('ringHint')
    line.append(title, hint)
    return line
  }))
}

async function renderTabs(held: (HeldTab & { origin?: string })[], version: number): Promise<void> {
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
    owner.title = owner.textContent
    what.append(title, owner)
    if (entry.origin) {
      const address = document.createElement('span')
      address.className = 'owner'
      address.textContent = host(entry.origin)
      address.title = entry.origin
      what.append(address)
    }
    const back = document.createElement('button')
    back.type = 'button'
    back.className = 'quiet'
    back.textContent = t('takeBack')
    back.addEventListener('click', () => void chrome.runtime.sendMessage({ type: 'takeBack', tabId: entry.tabId }))
    item.append(icon(tab), what, back)
    return item
  }))
  if (version !== revision) return
  $('tab-list').replaceChildren(...items)
  $('no-tabs').hidden = items.length > 0
}

/** One button per Sillage open in this browser, each opening its “Link a browser” window. */
async function renderFound(show: boolean, linked: string[], version: number): Promise<void> {
  const origins = show ? (await (sillagesOpen ??= openSillages())).filter((origin) => !linked.includes(origin)) : []
  if (version !== revision) return
  $('find').querySelector('label')!.textContent = t(origins.length ? 'addressLabel' : 'addressOnly')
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
