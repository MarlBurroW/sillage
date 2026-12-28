import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { AppWindow, FolderSearch, PanelRight } from 'lucide-react'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NativeAppsDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { desktopFiles, openNative, openOnDisk, revealLabel, showOnDisk } from '../../lib/native-open'
import type { WorkspaceScope } from '../../lib/workspace-scope'
import { screenPadding } from '../../lib/screen-padding'
import { MenuItem, MenuLabel, MenuSeparator, cx } from '../ui'

export interface OpenWithRequest {
  scope: WorkspaceScope
  path: string
  anchor: HTMLElement
  apps: NativeAppsDto
  external?: boolean
}

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)

/**
 * Keep the panel first for office documents. For an external package, show its real
 * name before offering a launch: the link's author controls the visible caption.
 */
export function OpenWithMenu({ request, onClose, onOpenInPanel }: {
  request: OpenWithRequest
  onClose: () => void
  onOpenInPanel: () => void
}) {
  const t = useTranslate()
  const firstFocus = useRef(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { scope, path, anchor, apps, external } = request
  const rect = anchor.getBoundingClientRect()

  /** Keeps the menu open until the system answers, so a failure shows where the user is looking. */
  const run = (event: Event, options: { app?: string; reveal?: boolean }) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    if (options.reveal && desktopFiles()) {
      showOnDisk(path, scope)
      onClose()
      return
    }
    if (external) {
      void openOnDisk(scope, path).then(ok => {
        if (ok) onClose()
        else { setBusy(false); setError(t('native.failed')) }
      })
      return
    }
    openNative(scope, path, options).then(onClose, (err: unknown) => {
      setBusy(false)
      setError(err instanceof ApiRequestError ? err.message : t('error.native_open_failed'))
    })
  }

  return (
    <DropdownMenu.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      {/* Thread rows can be transformed. Keep the viewport anchor outside their containing block. */}
      {createPortal(<DropdownMenu.Trigger asChild>
        {/* Invisible anchor over the clicked link: the link is markdown HTML, not a React element. */}
        <span aria-hidden className="pointer-events-none fixed"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />
      </DropdownMenu.Trigger>, document.body)}
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          aria-labelledby={undefined}
          aria-label={t('openWith.label')}
          onFocus={(event) => {
            // The menu mounts after the opening keystroke, so Radix missed it.
            if (!firstFocus.current) return
            firstFocus.current = false
            event.currentTarget.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            anchor.focus({ preventScroll: true })
          }}
          align="start"
          sideOffset={4}
          collisionPadding={screenPadding()}
          className={cx('sg-menu z-50 min-w-56 max-w-[min(24rem,90vw)] rounded-lg border border-line p-1', 'surface shadow-pop',
            'max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain')}
        >
          {external ? <MenuLabel><span className="block break-all normal-case">{path.split(/[\\/]/).at(-1)}</span></MenuLabel> : <>
            <MenuLabel>{t('openWith.label')}</MenuLabel>
            <MenuItem icon={<PanelRight size={14} />} onSelect={onOpenInPanel}>
              {t('openWith.sillage')}
            </MenuItem>
            <MenuSeparator />
          </>}
          {apps.apps.length === 0 ? (
            <MenuItem icon={<AppWindow size={14} />} disabled={busy} onSelect={(event) => run(event, {})}>
              {t(external ? 'native.open' : 'openWith.systemDefault')}
            </MenuItem>
          ) : apps.apps.map((app) => (
            <MenuItem key={app.path} icon={<AppWindow size={14} />} disabled={busy} onSelect={(event) => run(event, { app: app.path })}>
              <span className="truncate" title={app.path}>{app.isDefault ? t('openWith.default', { name: app.name }) : app.name}</span>
            </MenuItem>
          ))}
          {apps.canReveal || desktopFiles() ? <>
            <MenuSeparator />
            <MenuItem icon={<FolderSearch size={14} />} disabled={busy} onSelect={(event) => run(event, { reveal: true })}>
              {t(desktopFiles() ? revealLabel() : MAC ? 'openWith.revealFinder' : 'openWith.reveal')}
            </MenuItem>
          </> : null}
          {error ? <p role="alert" className="px-2.5 py-1.5 text-xs text-critical">{error}</p> : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
