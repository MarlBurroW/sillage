import { useTranslate } from '../lib/i18n'
import { SHORTCUTS, setShortcutHelpOpen, useShortcutHelpOpen } from '../lib/shortcuts'
import * as Sheet from './ui/Sheet'

/** Every keyboard shortcut on one card, opened with ? or from the palette. */
export function ShortcutsDialog() {
  const t = useTranslate()
  const open = useShortcutHelpOpen()
  return <Sheet.Root open={open} onOpenChange={setShortcutHelpOpen}>
    <Sheet.Content width="26rem" data-shortcuts-dialog
      onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}>
      <Sheet.Header title={t('shortcuts.title')} />
      <Sheet.Body className="py-2">
        <dl className="flex flex-col">
          {SHORTCUTS.map((shortcut) => <div key={shortcut.id} className="flex items-center justify-between gap-4 border-t border-line py-2 first:border-t-0">
            <dt className="text-sm text-ink-soft">{t(shortcut.label)}</dt>
            <dd className="flex shrink-0 gap-1">
              {shortcut.keys.map((key) => <kbd key={key} className="min-w-6 rounded border border-line bg-surface-high px-1.5 py-0.5 text-center font-sans text-xs text-ink">{key}</kbd>)}
            </dd>
          </div>)}
        </dl>
      </Sheet.Body>
    </Sheet.Content>
  </Sheet.Root>
}
