import { useState, type ReactNode } from 'react'
import { ContextMenu } from '../ui'

/**
 * The menu of the lines of a list, by right click, ⇧F10 or a held finger. One for all of them, like
 * the file tree's: a menu per line is what makes a long list slow to open. The line is remembered by
 * its name rather than by its node, which a list read again meanwhile may have replaced.
 */
export function LinesMenu({ line, menu, disabled, children }: {
  /** The attribute that names a line. */
  line: `data-${string}`
  /** Its entries, of the `context` kind (components/menu-kits.ts). */
  menu: (name: string) => ReactNode
  disabled?: boolean
  children: ReactNode
}) {
  const [on, setOn] = useState<string | null>(null)
  const lineAt = (target: EventTarget) => (target instanceof Element ? target.closest(`[${line}]`) : null)
  return (
    <ContextMenu disabled={disabled} itemAt={lineAt} trigger={
      <div className="contents" onContextMenuCapture={(event) => {
        const name = lineAt(event.target)?.getAttribute(line)
        // Between the lines, a search or an address: the browser's menu, which pastes and copies.
        if (name == null || (event.target as Element).closest('input, a[href]')) event.stopPropagation()
        else setOn(name)
      }}>{children}</div>
    }>{on === null ? null : menu(on)}</ContextMenu>
  )
}
