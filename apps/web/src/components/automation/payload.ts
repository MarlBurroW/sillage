import type { AutomationEvent } from '@sillage/protocol'

/** What an object or a list holds, one level down. */
export function childrenOf(value: unknown): [string, unknown][] {
  if (Array.isArray(value)) return value.map((item, index) => [String(index), item])
  if (value && typeof value === 'object') return Object.entries(value)
  return []
}

const MAX_PREVIEW = 120

/** A value on one line: what a text says, how many things a branch holds. */
export function valuePreview(value: unknown): string {
  if (Array.isArray(value)) return `[${value.length}]`
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).length}}`
  if (typeof value === 'string') return JSON.stringify(value.length > MAX_PREVIEW ? `${value.slice(0, MAX_PREVIEW)}…` : value)
  return String(value)
}

/** More would make a list nobody reads: past it, one writes. */
const MAX_PATHS = 300

/** Every field of a call that holds a value, to propose while a path is typed. */
export function leafPaths(event: Pick<AutomationEvent, 'headers' | 'payload'>): string[] {
  const found: string[] = []
  const walk = (value: unknown, path: string) => {
    if (found.length >= MAX_PATHS) return
    const inside = childrenOf(value)
    if (inside.length === 0) found.push(path)
    else for (const [key, child] of inside) walk(child, `${path}.${key}`)
  }
  if (event.payload !== null) walk(event.payload, 'payload')
  walk(event.headers, 'headers')
  return found
}
