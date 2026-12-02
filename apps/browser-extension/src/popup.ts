import { readLocal, readSession, type HeldTab, type Status } from './storage.js'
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
}

for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = t(element.dataset.i18n!)

let enabled = false
let instance: string | null = null

$('switch').addEventListener('click', () => {
  void chrome.storage.local.set({ enabled: !enabled })
})
$('open').addEventListener('click', () => {
  if (instance) void chrome.tabs.create({ url: instance })
})
$('scripts-open').addEventListener('click', () => {
  void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })
})
chrome.storage.onChanged.addListener(() => void render())
void render()

async function render(): Promise<void> {
  const local = await readLocal()
  const session = await readSession()
  enabled = local.enabled ?? false
  instance = local.link?.instance ?? null

  $('instance').textContent = instance ? new URL(instance).host : ''
  const status = local.link ? session.status ?? 'connecting' : 'unlinked'
  // The name the user gave this browser in Sillage, so several machines are told apart at a glance.
  const name = local.link && status !== 'refused' ? local.label : undefined
  const heading = $('name')
  heading.textContent = name ?? t('extName')
  heading.title = name ? t('browserNameHint') : ''
  const badge = $('status')
  badge.dataset.state = status
  badge.textContent = t(STATUS_TEXT[status])

  const toggle = $('switch')
  toggle.setAttribute('aria-checked', String(enabled))
  $('switch-hint').textContent = t(enabled ? 'availableOn' : 'availableOff')
  ;($('mark') as HTMLImageElement).src = `icons/${enabled ? 'on' : 'off'}-32.png`
  $('open').hidden = !instance

  // The API only exists while Chrome's switch is on; the popup's own context sees the current state.
  $('scripts').hidden = !local.link || typeof chrome.userScripts !== 'undefined'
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
    hint.className = 'hint'
    hint.textContent = t('ringHint')
    line.append(title, hint)
    return line
  }))
}

async function renderTabs(held: HeldTab[]): Promise<void> {
  const items = await Promise.all(held.map(async (entry) => {
    const tab = await chrome.tabs.get(entry.tabId).catch(() => null)
    const item = document.createElement('li')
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
    back.className = 'ghost'
    back.textContent = t('takeBack')
    back.addEventListener('click', () => void chrome.runtime.sendMessage({ type: 'takeBack', tabId: entry.tabId }))
    item.append(what, back)
    return item
  }))
  $('tab-list').replaceChildren(...items)
  $('no-tabs').hidden = items.length > 0
}
