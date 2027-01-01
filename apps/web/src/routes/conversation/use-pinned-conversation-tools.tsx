import { useState } from 'react'
import { MoreItems, PinItems } from '../../components/toolbar/MoreMenu'
import { ToolbarSettings } from '../../components/windows'
import type { BarKey } from '../../components/ui'
import { useTranslate } from '../../lib/i18n'
import { shortcutKeys } from '../../lib/shortcuts'
import { setPinned, splitToolbar, useConversationToolbar, type ConversationToolKey } from '../../lib/toolbars'
import { TOOL_ICONS, type ConversationTool } from './use-conversation-tools'

/** One saved arrangement, restricted to controls this conversation can actually offer. */
export function usePinnedConversationTools(
  entries: Map<ConversationToolKey, ConversationTool>, findOpen: boolean, onFind: () => void,
) {
  const t = useTranslate()
  const { items, save } = useConversationToolbar()
  const [customizing, setCustomizing] = useState(false)
  const keyOf = (entry: ConversationTool): BarKey => {
    const plain: BarKey = {
      id: entry.key, icon: entry.icon, label: entry.name ?? entry.label, disabled: entry.disabled, onSelect: entry.run, pinned: true, afterClose: entry.afterClose,
      contextMenu: <PinItems onUnpin={() => save(setPinned(items, entry.key, false))} onCustomize={() => setCustomizing(true)} />,
    }
    switch (entry.key) {
      case 'find': return { ...plain, pressed: findOpen, onSelect: onFind, shortcut: shortcutKeys('find') }
      case 'side-question': case 'card': return { ...plain, pressed: entry.pressed }
      case 'concentration': return { ...plain, data: { 'data-concentration-toggle': '' } }
    }
    return plain
  }

  const { shown, more } = splitToolbar(items, (entry) => entries.has(entry))
  const inside = more.map((entry) => entries.get(entry)!)
  const signals = inside.flatMap((entry) => (entry.indicatorLabel ? [entry.indicatorLabel] : []))
  return {
    shown: shown.map(entry => entries.get(entry)!),
    keyOf, signals,
    more: <MoreItems entries={inside} nameOf={(entry) => t(`toolbar.tool.${entry}`)}
      onPin={(entry) => save(setPinned(items, entry, true))} onCustomize={() => setCustomizing(true)} />,
    settings: <ToolbarSettings open={customizing} onOpenChange={setCustomizing}
      title={t('toolbar.settings.title.conversation')} fixed={t('toolbar.settings.fixed.conversation')}
      items={items} describe={(entry) => ({ name: t(`toolbar.tool.${entry}`), icon: TOOL_ICONS[entry] })} save={save} />,
  }
}
