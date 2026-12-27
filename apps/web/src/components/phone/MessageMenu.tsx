import { Check, Copy, GitBranch, TextCursorInput } from 'lucide-react'
import { useCallback, useState, type ReactNode } from 'react'
import { useCopy } from '../../lib/clipboard'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { MessageMenuContext, type HeldMessage } from '../../lib/message-menu'
import { Markdown } from '../chat/Markdown'
import { ContextMenuItem, HeldMenu } from '../ui/ContextMenu'
import * as Sheet from '../ui/Sheet'

/**
 * The one menu of a phone's thread, for whichever message a finger holds or whose « … » it presses:
 * one per thread rather than one per message, so two hundred of them cost nothing.
 */
export function MessageMenu({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const t = useTranslate()
  // Kept once closed: the menu leaves from there, with what it said.
  const [held, setHeld] = useState<{ message: HeldMessage; at: DOMRect } | null>(null)
  const [open, setOpen] = useState(false)
  const [selecting, setSelecting] = useState<string | null>(null)
  const { state, copy } = useCopy()
  const show = useCallback((message: HeldMessage, at: DOMRect) => {
    setHeld({ message, at })
    setOpen(true)
  }, [])
  const message = held?.message

  return (
    <MessageMenuContext value={enabled ? show : null}>
      {children}
      {enabled && held && message ? (
        <HeldMenu box={held.at} open={open} onOpenChange={setOpen}
          title={[formatDateTime(message.ts), message.summarized ? t('message.summarized') : ''].filter(Boolean).join(' · ')}>
          <ContextMenuItem icon={<Copy size={16} />} onSelect={() => copy(message.text)}>{t('common.copy')}</ContextMenuItem>
          <ContextMenuItem icon={<TextCursorInput size={16} />} onSelect={() => setSelecting(message.text)}>{t('message.selectText')}</ContextMenuItem>
          {message.onFork ? <ContextMenuItem icon={<GitBranch size={16} />} onSelect={message.onFork}>{t('message.fork.action')}</ContextMenuItem> : null}
        </HeldMenu>
      ) : null}
      {state !== 'idle' ? (
        // The menu has gone with the tap: something has to say that it worked.
        <p role="status" className="sg-copied pill-surface glass type-14">
          {state === 'copied' ? <Check size={16} className="text-positive" /> : null}
          {t(state === 'copied' ? 'common.copied' : 'common.failed')}
        </p>
      ) : null}
      {selecting !== null ? (
        <Sheet.Root open onOpenChange={(next) => { if (!next) setSelecting(null) }}>
          <Sheet.Content size="full" dirty={false} aria-describedby={undefined}>
            <Sheet.Header title={t('message.selectText')} />
            <Sheet.Body><Markdown text={selecting} /></Sheet.Body>
          </Sheet.Content>
        </Sheet.Root>
      ) : null}
    </MessageMenuContext>
  )
}
