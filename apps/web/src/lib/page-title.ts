import { useEffect, useSyncExternalStore } from 'react'

/**
 * What the page on the screen is called, as its bar says it (`components/ui/PageBar`): the browser's
 * tab repeats it (lib/tab-title.ts), and so does whoever announces a change of page. The last bar
 * mounted speaks; one that leaves gives the word back to the one before.
 */
export interface PageName {
  title: string
  /** Where it belongs: a project, « Réglages ». */
  context?: string
}

const names: { of: symbol; name: PageName }[] = []
const listeners = new Set<() => void>()
const tell = () => { for (const listener of listeners) listener() }

export function currentPageName(): PageName | null {
  return names.at(-1)?.name ?? null
}

export function usePageName(): PageName | null {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener) }, currentPageName, () => null)
}

/** `null` for a bar that is not the page's own: a window over it, a panel beside it. */
export function useNamePage(title: string | null, context?: string): void {
  useEffect(() => {
    if (!title) return
    const entry = { of: Symbol(title), name: { title, context } }
    names.push(entry)
    tell()
    return () => {
      names.splice(names.findIndex(({ of }) => of === entry.of), 1)
      tell()
    }
  }, [title, context])
}
