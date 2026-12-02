import { serverOrigin } from './cdp.js'

const $ = (selector) => document.querySelector(selector)
const t = (key, substitutions) => chrome.i18n.getMessage(key, substitutions) || chrome.i18n.getMessage('genericError')
document.documentElement.lang = chrome.i18n.getUILanguage()
for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n)
for (const [attribute, property] of [['data-i18n-title', 'title'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-label', 'aria-label']]) {
  for (const element of document.querySelectorAll(`[${attribute}]`)) element.setAttribute(property, t(element.getAttribute(attribute)))
}

let state = null
let actionError = null
let busy = false
let refreshTimer = null

async function request(message) {
  const result = await chrome.runtime.sendMessage(message)
  if (!result?.ok) throw new Error(result?.error ?? 'genericError')
  return result.state
}

async function refresh() {
  try { state = await request({ type: 'state' }); render() } catch { showError('connectionFailed') }
}

function showError(error) {
  const node = $('#error')
  node.hidden = !error
  node.textContent = error ? t(error) : ''
}

function render() {
  if (!state) return
  $('#pairing').hidden = state.paired
  $('#paired').hidden = !state.paired
  showError(actionError ?? state.error)
  if (!state.paired) {
    $('#quick-connection').hidden = !state.candidate
    $('#open-conversation').hidden = !!state.candidate
    $('#quick-connect').disabled = busy || !state.candidate
    $('#quick-connect').textContent = t(busy ? 'connecting' : 'connectConversation')
    $('#pair-button').disabled = busy
    $('#pair-button').textContent = t(busy ? 'connecting' : 'pairButton')
    if (state.candidate) {
      $('#candidate-title').textContent = state.candidate.title
      $('#candidate-title').title = state.candidate.title
      $('#candidate-host').textContent = new URL(state.candidate.origin).host
    }
    return
  }
  $('#connection').classList.toggle('active', state.connected && state.available)
  $('#status').textContent = t(!state.connected ? (state.connecting ? 'statusConnecting' : 'statusDisconnected') : state.controlling ? 'controlledTab' : state.available ? 'statusActive' : 'statusPaused')
  $('#browser-name').textContent = state.name
  $('#instance').textContent = new URL(state.origin).host
  $('#availability').checked = state.available
}

async function act(message) {
  actionError = null
  try { state = await request(message) } catch (error) { actionError = error.message }
  render()
}

$('#pair-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  if (busy) return
  busy = true
  actionError = null
  $('#pair-button').disabled = true
  $('#pair-button').textContent = t('connecting')
  try {
    const origin = serverOrigin($('#server').value.trim())
    // Permission requests must originate in the click's call stack, before any asynchronous work.
    if (!await chrome.permissions.request({ origins: [`${origin}/*`] })) throw new Error('permissionDenied')
    state = await request({ type: 'pair', origin, code: $('#code').value, name: $('#device-name').value })
    $('#code').value = ''
  } catch (error) { actionError = error.message }
  busy = false
  $('#pair-button').disabled = false
  $('#pair-button').textContent = t('pairButton')
  render()
})
$('#quick-connect').addEventListener('click', async () => {
  if (busy || !state.candidate) return
  const { tabId, origin, pathname } = state.candidate
  busy = true
  actionError = null
  render()
  try {
    // Keep the permission request in the click's call stack, before calling the worker.
    if (!await chrome.permissions.request({ origins: [`${origin}/*`] })) throw new Error('permissionDenied')
    state = await request({ type: 'pair-tab', tabId, origin, pathname, name: $('#device-name').value })
  } catch (error) { actionError = error.message }
  busy = false
  render()
})
$('#availability').addEventListener('change', (event) => act({ type: 'availability', available: event.target.checked }))
$('#forget').addEventListener('click', () => $('#forget-dialog').showModal())
$('#forget-cancel').addEventListener('click', () => $('#forget-dialog').close())
$('#forget-accept').addEventListener('click', async () => { $('#forget-dialog').close(); await act({ type: 'forget' }) })
$('#open-window').addEventListener('click', () => chrome.runtime.openOptionsPage())
chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== 'changed') return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(refresh, 60)
})
void refresh()
