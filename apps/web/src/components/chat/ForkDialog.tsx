import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Banner, ConfirmDialog } from '../ui'

export function ForkDialog({ open, busy, close, confirm, origin, error, disabled }: {
  open: boolean
  busy: boolean
  close: () => void
  confirm: () => void
  origin?: ReactNode
  error?: string | null
  disabled?: boolean
}) {
  const t = useTranslate()
  return (
    <ConfirmDialog open={open} onOpenChange={next => { if (!next) close() }} busy={busy}
      title={t('conversation.fork.confirm.title')} confirmLabel={t('conversation.fork.confirm.action')}
      confirmDisabled={disabled} onConfirm={confirm}>
      {origin}
      <p>
        {t('conversation.fork.confirm.before')} <em>{t('conversation.fork.confirm.emphasis')}</em>
        {t('conversation.fork.confirm.after')}
      </p>
      <p>{t('conversation.fork.confirm.unaffected')}</p>
      {error && <Banner tone="critical">{error}</Banner>}
    </ConfirmDialog>
  )
}
