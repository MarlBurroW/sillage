// Shared by the popup check and the what's new captures: both render the extension's built popup
// outside Chrome. Passed to `page.addInitScript`, so it must stay self-contained.

/**
 * Just enough of `chrome` for the popup: storage, i18n with placeholders, tabs, runtime. `openTabs`
 * are the browser's tabs, and `instances` answers the public description of the Sillage instances
 * among them (by origin), as the popup looks them up when not linked.
 */
export function popupChromeStub({ state, messages, tabs, openTabs = [], instances = {} }) {
  if (state.local.link) {
    const { instance, deviceId } = state.local.link
    state.session = { ['live:' + instance]: { deviceId, held: [], rings: [], ...state.session } }
  }
  const listeners = []
  const pick = (area, keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((key) => key in area).map((key) => [key, area[key]]))
  const area = (name) => ({
    get: async (keys) => pick(state[name], keys),
    remove: async (keys) => { for (const key of keys) delete state[name][key] },
    set: async (values) => { Object.assign(state[name], values); for (const listener of listeners) listener({}, name) },
  })
  window.__sent = []
  window.chrome = {
    i18n: {
      getUILanguage: () => 'en',
      getMessage(key, subs = []) {
        const entry = messages[key]
        if (!entry) return ''
        let text = entry.message
        for (const [name, { content }] of Object.entries(entry.placeholders ?? {})) text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), content)
        return text.replace(/\$(\d)/g, (_, index) => subs[Number(index) - 1] ?? '')
      },
    },
    storage: { local: area('local'), session: area('session'), onChanged: { addListener: (listener) => listeners.push(listener) } },
    tabs: { get: async (id) => tabs[id] ?? Promise.reject(new Error('gone')), query: async () => openTabs, create: async ({ url }) => { (window.__created ??= []).push(url); return {} } },
    runtime: { id: 'jlbaifpkndkgaefdmfojadbonjdlmpjd', sendMessage: async (message) => { window.__sent.push(message) }, getURL: (path) => path, getManifest: () => ({ version: '0.4.0' }) },
  }
  const realFetch = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(String(input), location.href)
    if (url.pathname !== '/api/system/instance') return realFetch(input, init)
    if (!(url.origin in instances)) throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify(instances[url.origin]), { headers: { 'content-type': 'application/json' } })
  }
}
