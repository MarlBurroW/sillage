/**
 * The parts of `document` that display preferences write: `<html>`'s `data-*` attributes and CSS
 * variables, and the font loader. A function rather than installed on import: `lib/i18n` starts
 * loading a catalog when it finds a page at load, so tests install this once their modules are in.
 */
export interface FakePage {
  dataset: Record<string, string>
  /** Inline CSS variables on `<html>`. */
  style: Map<string, string>
}

export function installPage(): FakePage {
  const dataset: Record<string, string> = {}
  const style = new Map<string, string>()
  const documentElement = {
    dataset,
    style: {
      setProperty: (name: string, value: string) => {
        style.set(name, value)
      },
      removeProperty: (name: string) => {
        style.delete(name)
      },
      getPropertyValue: (name: string) => style.get(name) ?? '',
    },
  }
  Object.assign(globalThis, { document: { documentElement, fonts: { load: async () => [] } } })
  return { dataset, style }
}
