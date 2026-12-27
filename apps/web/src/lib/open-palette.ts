/**
 * Opens the search palette from a page. The shell holds it (components/AppShell.tsx) and pages do
 * not import it: it reaches every corner of the app.
 */
const listeners = new Set<() => void>()

export function openPalette(): void {
  for (const listener of listeners) listener()
}

export function onOpenPalette(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
