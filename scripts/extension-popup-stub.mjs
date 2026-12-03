// Shared by the popup check and the what's new captures: both render the extension's built popup
// outside Chrome. Passed to `page.addInitScript`, so it must stay self-contained.

/** Just enough of `chrome` for the popup: storage, i18n with placeholders, tabs, runtime. */
export function popupChromeStub({ state, messages, tabs }) {
  const listeners = []
  const pick = (area, keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((key) => key in area).map((key) => [key, area[key]]))
  const area = (name) => ({
    get: async (keys) => pick(state[name], keys),
    set: async (values) => { Object.assign(state[name], values); for (const listener of listeners) listener({}, name) },
  })
  window.__sent = []
  window.chrome = {
    i18n: {
      getMessage(key, subs = []) {
        const entry = messages[key]
        if (!entry) return ''
        let text = entry.message
        for (const [name, { content }] of Object.entries(entry.placeholders ?? {})) text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), content)
        return text.replace(/\$(\d)/g, (_, index) => subs[Number(index) - 1] ?? '')
      },
    },
    storage: { local: area('local'), session: area('session'), onChanged: { addListener: (listener) => listeners.push(listener) } },
    tabs: { get: async (id) => tabs[id] ?? Promise.reject(new Error('gone')), create: async () => ({}) },
    runtime: { id: 'ceikhhddhfbfekbdpckfjbckjmpennff', sendMessage: async (message) => { window.__sent.push(message) }, getURL: (path) => path, getManifest: () => ({ version: '0.4.0' }) },
    ...(state.userScripts ? { userScripts: {} } : {}),
  }
}
