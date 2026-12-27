import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Button } from './Button'
import * as Sheet from './Sheet'

/**
 * Confirmation for actions with nonobvious consequences. Explain what happens rather than merely
 * repeating the button. Obvious Close actions need none; consequential actions deserve more than
 * Are you sure.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  confirmLabel,
  onConfirm,
  tone = 'accent',
  busy = false,
  confirmDisabled = false,
  size = 'default',
  showCancel = true,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  confirmLabel: string
  onConfirm: () => void
  /** Use critical for destructive actions so color reinforces the label. */
  tone?: 'accent' | 'critical'
  busy?: boolean
  /** The action cannot apply as things stand; the body says why. */
  confirmDisabled?: boolean
  /** Wide holds a list: the body scrolls, and the sheet takes all the height on phones. */
  size?: 'default' | 'wide'
  /** Hide Cancel once there is nothing left to cancel, such as on a result summary. */
  showCancel?: boolean
  children: ReactNode
}) {
  const t = useTranslate()
  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <Sheet.Question
        title={title}
        busy={busy}
        wide={size === 'wide'}
        cancelLabel={showCancel ? t('dialog.cancel') : undefined}
        action={
          <Button variant={tone === 'critical' ? 'danger' : 'primary'} busy={busy} disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        }
      >
        {children}
      </Sheet.Question>
    </Sheet.Root>
  )
}
