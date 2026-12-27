import { MoreHorizontal } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ActionsLauncher } from '../../components/actions/ActionsLauncher'
import { ConcentrationButton } from '../../components/chat/ConcentrationButton'
import { InstructionsButton } from '../../components/instructions/InstructionsPlace'
import { MoreMenu, PinnedButton } from '../../components/toolbar/MoreMenu'
import { ToolbarSettings } from '../../components/toolbar/ToolbarSettings'
import { IconButton, cx } from '../../components/ui'
import { useConcentration } from '../../lib/concentration'
import { useTranslate } from '../../lib/i18n'
import { setPinned, splitToolbar, useConversationToolbar } from '../../lib/toolbars'
import { TOOL_ICONS, useConversationTools, type ConversationTool, type ConversationToolsProps } from './use-conversation-tools'

/** Icon buttons are 44px with 2px between them. */
const SLOT = 46

/**
 * The conversation's buttons: those the account pinned, then « More » with the rest. Which buttons
 * exist depends on the conversation, as before; where they stand depends on the account
 * (`useConversationToolbar`). On a narrow thread the row gets a line of its own, and the pinned
 * buttons that do not fit wait in the menu rather than scroll out of sight.
 */
export function ConversationToolbar({ conversationId, ...props }: ConversationToolsProps & { conversationId: string }) {
  const t = useTranslate()
  const focused = useConcentration()
  const { items, save } = useConversationToolbar()
  const [customizing, setCustomizing] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const capacity = useCapacity(row)
  const { conversation: { projectId }, windowed } = props
  const entries = useConversationTools(props)

  const { shown, more } = splitToolbar(items, (key) => entries.has(key), capacity)
  const inside = more.map((key) => entries.get(key)!)
  const signals = inside.flatMap((entry) => (entry.indicatorLabel ? [entry.indicatorLabel] : []))
  const moreLabel = signals.length > 0 ? `${t('toolbar.more')} — ${t('toolbar.more.signals', { items: signals.join(', ') })}` : t('toolbar.more')

  const pinned = (entry: ConversationTool) => {
    switch (entry.key) {
      case 'actions': return <ActionsLauncher projectId={projectId!} conversationId={conversationId} />
      case 'concentration': return <ConcentrationButton />
      case 'instructions': if (projectId) return <InstructionsButton projectId={projectId} onOpen={entry.run} />
    }
    return (
      <IconButton label={entry.label} disabled={entry.disabled} onClick={entry.run}
        aria-pressed={entry.key === 'side-question' ? entry.pressed : undefined}>
        <span className={cx('flex', entry.pressed && 'text-accent')}>{entry.icon}</span>
      </IconButton>
    )
  }

  return (
    <div ref={row} data-conversation-toolbar
      className={cx(
        'order-last flex w-full shrink-0 items-center justify-start gap-0.5 overflow-x-auto @min-[56rem]/thread:order-none @min-[56rem]/thread:justify-end @min-[56rem]/thread:w-auto',
        // Held sideways, a phone has the width for one row and no height for two.
        'sideways:order-none sideways:w-auto sideways:min-w-0 sideways:shrink sideways:justify-end',
        // A line of its own folds while typing, with the gap above it.
        'keyboard-glide pointer-coarse:@max-[56rem]/thread:max-h-11 @max-[56rem]/thread:cramped:invisible @max-[56rem]/thread:cramped:-mt-1.5 @max-[56rem]/thread:cramped:max-h-0',
      )}>
      {/* Focus mode hides the rest of the row (concentration.css), so its way out stands alone
          here, a direct child, even when the account keeps it in « More » or entered from the palette. */}
      {focused && !windowed ? <ConcentrationButton /> : <>
      {shown.map((key) => (
        <PinnedButton key={key} onUnpin={() => save(setPinned(items, key, false))} onCustomize={() => setCustomizing(true)}>
          {pinned(entries.get(key)!)}
        </PinnedButton>
      ))}
      <MoreMenu
        trigger={
          <IconButton label={moreLabel} className="relative" data-toolbar-more data-more-holds={more.join(' ')}>
            <MoreHorizontal size={18} />
            {signals.length > 0 ? <span className="absolute top-2 right-1.5 size-2 rounded-full bg-caution ring-2 ring-surface md:top-1" /> : null}
          </IconButton>
        }
        entries={inside}
        nameOf={(key) => t(`toolbar.tool.${key}`)}
        onPin={(key) => save(setPinned(items, key, true))}
        onCustomize={() => setCustomizing(true)}
      />
      <ToolbarSettings open={customizing} onOpenChange={setCustomizing}
        title={t('toolbar.settings.title.conversation')} fixed={t('toolbar.settings.fixed.conversation')}
        items={items} describe={(key) => ({ name: t(`toolbar.tool.${key}`), icon: TOOL_ICONS[key] })} save={save} />
      </>}
    </div>
  )
}

/**
 * How many pinned buttons the row holds beside « More ». Only a row on a line of its own is
 * limited: beside the title, the title gives way. The row's computed `order` says which layout the
 * container query chose, so the breakpoint stays written once, in the class list.
 */
function useCapacity(row: RefObject<HTMLDivElement | null>): number {
  const [capacity, setCapacity] = useState(Number.POSITIVE_INFINITY)
  useLayoutEffect(() => {
    const element = row.current
    if (!element) return
    const measure = () => {
      const ownLine = getComputedStyle(element).order !== '0'
      setCapacity(ownLine ? Math.max(0, Math.floor((element.clientWidth + 2) / SLOT) - 1) : Number.POSITIVE_INFINITY)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (element.parentElement) observer.observe(element.parentElement)
    return () => observer.disconnect()
  }, [row])
  return capacity
}
