import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { AppWindow, FolderSearch, PanelRight } from 'lucide-react'
import { useState } from 'react'
import type { NativeAppsDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { openNative } from '../../lib/native-open'
import type { WorkspaceScope } from '../../lib/workspace-scope'
import { MenuItem, MenuLabel, MenuSeparator, cx } from '../ui'

export interface OpenWithRequest {
  scope: WorkspaceScope
  path: string
  /** Link position, in viewport coordinates, the menu opens under. */
  rect: DOMRect
  apps: NativeAppsDto
}

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)

/**
 * Choice offered by a click on an office document or PDF link: Sillage's panel first, as before,
 * so Enter keeps the old behaviour, then the machine's applications for this file type.
 */
export function OpenWithMenu({ request, onClose, onOpenInPanel }: {
  request: OpenWithRequest
  onClose: () => void
  onOpenInPanel: () => void
}) {
  const t = useTranslate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { scope, path, rect, apps } = request

  /** Keeps the menu open until the system answers, so a failure shows where the user is looking. */
  const run = (event: Event, options: { app?: string; reveal?: boolean }) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    openNative(scope, path, options).then(onClose, (err: unknown) => {
      setBusy(false)
      setError(err instanceof Error ? err.message : t('openWith.failed'))
    })
  }

  return (
    <DropdownMenu.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <DropdownMenu.Trigger asChild>
        {/* Invisible anchor over the clicked link: the link is markdown HTML, not a React element. */}
        <span aria-hidden className="pointer-events-none fixed"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cx('z-50 min-w-56 max-w-[min(24rem,90vw)] rounded-lg border border-line p-1', 'surface shadow-pop',
            'max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain')}
        >
          <MenuLabel>{t('openWith.label')}</MenuLabel>
          <MenuItem icon={<PanelRight size={14} />} onSelect={onOpenInPanel}>
            {t('openWith.sillage')}
          </MenuItem>
          <MenuSeparator />
          {apps.apps.length === 0 ? (
            <MenuItem icon={<AppWindow size={14} />} disabled={busy} onSelect={(event) => run(event, {})}>
              {t('openWith.systemDefault')}
            </MenuItem>
          ) : apps.apps.map((app) => (
            <MenuItem key={app.path} icon={<AppWindow size={14} />} disabled={busy} onSelect={(event) => run(event, { app: app.path })}>
              <span className="truncate" title={app.path}>{app.isDefault ? t('openWith.default', { name: app.name }) : app.name}</span>
            </MenuItem>
          ))}
          {apps.canReveal ? <>
            <MenuSeparator />
            <MenuItem icon={<FolderSearch size={14} />} disabled={busy} onSelect={(event) => run(event, { reveal: true })}>
              {t(MAC ? 'openWith.revealFinder' : 'openWith.reveal')}
            </MenuItem>
          </> : null}
          {error ? <p role="alert" className="px-2.5 py-1.5 text-xs text-critical">{error}</p> : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
