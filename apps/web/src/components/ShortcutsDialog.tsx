import { useTranslate, type MessageKey } from '../lib/i18n'
import { capOf, SHORTCUTS, setShortcutHelpOpen, useShortcutHelpOpen, type Shortcut, type ShortcutId, type ShortcutPlace } from '../lib/shortcuts'
import { usePhoneLayout } from '../lib/viewport'
import * as Sheet from './ui/Sheet'

const PLACES: Record<ShortcutPlace, MessageKey> = {
  everywhere: 'shortcuts.place.everywhere',
  conversation: 'shortcuts.place.conversation',
  terminal: 'shortcuts.place.terminal',
  lists: 'shortcuts.place.lists',
  windows: 'shortcuts.place.windows',
}
/** Side by side, about as tall as each other. */
const COLUMNS: ShortcutPlace[][] = [['everywhere'], ['conversation', 'terminal'], ['lists', 'windows']]

/** What only the pages of larger screens answer to. */
const LARGER_ONLY: ReadonlySet<ShortcutId> = new Set(['openAside', 'save'])

/** Every keyboard shortcut in one window, by place. Opened with ?, which also closes it, or from the palette. */
export function ShortcutsDialog() {
  const t = useTranslate()
  const open = useShortcutHelpOpen()
  const phone = usePhoneLayout()
  return <Sheet.Root open={open} onOpenChange={setShortcutHelpOpen}>
    <Sheet.Content width={phone ? '26rem' : 'browse'} data-shortcuts-dialog
      onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}>
      <Sheet.Header title={t('shortcuts.title')} />
      <Sheet.Body className={phone ? 'py-2' : undefined}>
        {phone ? (
          <dl className="flex flex-col">
            {SHORTCUTS.filter(({ id, place }) => place !== 'terminal' && !LARGER_ONLY.has(id)).map((shortcut) => <div key={shortcut.id} className="flex items-center justify-between gap-4 border-t border-line py-2 first:border-t-0">
              <dt className="text-sm text-ink-soft">{t(shortcut.label)}</dt>
              <dd className="flex shrink-0 gap-1"><Keys of={shortcut} className="min-w-6 rounded border border-line bg-surface-high px-1.5 py-0.5 text-center font-sans text-xs text-ink" /></dd>
            </div>)}
          </dl>
        ) : (
          <div className="shortcuts">
            {COLUMNS.map((places) => (
              <div key={places[0]}>
                {places.map((place) => (
                  <section key={place}>
                    <h3>{t(PLACES[place])}</h3>
                    <dl>
                      {SHORTCUTS.filter((shortcut) => shortcut.place === place).map((shortcut) => (
                        <div key={shortcut.id}><dt>{t(shortcut.label)}</dt><dd className="desk-caps"><Keys of={shortcut} /></dd></div>
                      ))}
                    </dl>
                  </section>
                ))}
              </div>
            ))}
          </div>
        )}
      </Sheet.Body>
    </Sheet.Content>
  </Sheet.Root>
}

function Keys({ of, className }: { of: Shortcut; className?: string }) {
  // By place: one of them is the same key twice.
  return <>{of.keys.map((key, index) => <kbd key={index} className={className}>{capOf(key)}</kbd>)}</>
}
