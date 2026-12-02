import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { SHORTCUTS, setShortcutHelpOpen, useShortcutHelpOpen } from '../lib/shortcuts'
import { IconButton } from './ui'

/** Every keyboard shortcut on one card, opened with ? or from the palette. */
export function ShortcutsDialog() {
  const t = useTranslate()
  const open = useShortcutHelpOpen()
  return <Dialog.Root open={open} onOpenChange={setShortcutHelpOpen}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
      {/* Focus the card, not its close button: a focused button shows its tooltip over the title. */}
      <Dialog.Content aria-describedby={undefined} data-shortcuts-dialog tabIndex={-1}
        onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}
        className="surface fixed top-1/2 outline-none left-1/2 z-50 flex max-h-[85dvh] w-[min(26rem,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-lg border border-line p-4 shadow-pop">
        <div className="flex items-center justify-between gap-3">
          <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">{t('shortcuts.title')}</Dialog.Title>
          <Dialog.Close asChild><IconButton size="sm" label={t('common.close')}><X size={16} /></IconButton></Dialog.Close>
        </div>
        <dl className="flex flex-col">
          {SHORTCUTS.map((shortcut) => <div key={shortcut.id} className="flex items-center justify-between gap-4 border-t border-line py-2 first:border-t-0">
            <dt className="text-sm text-ink-soft">{t(shortcut.label)}</dt>
            <dd className="flex shrink-0 gap-1">
              {shortcut.keys.map((key) => <kbd key={key} className="min-w-6 rounded border border-line bg-surface-high px-1.5 py-0.5 text-center font-sans text-xs text-ink">{key}</kbd>)}
            </dd>
          </div>)}
        </dl>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
