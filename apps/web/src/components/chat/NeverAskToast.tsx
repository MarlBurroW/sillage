import { ShieldOff } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { dismissToast } from '../../lib/toasts'
import { useUpdateCliOptions } from '../../lib/user-settings'
import { ToastFrame } from '../ToastFrame'
import { Button } from '../ui'

/** One press on a card changed every session: how far it went, and the way back. */
export function NeverAskToast({ id }: { id: string }) {
  const t = useTranslate()
  const update = useUpdateCliOptions()
  const undo = (size: 'sm' | 'low') => (
    <Button size={size} variant="secondary" busy={update.isPending}
      onClick={() => update.mutate({ claude: { neverAskInBypass: false } }, { onSuccess: () => dismissToast(id) })}>
      {t('permission.neverAsk.undo')}
    </Button>
  )
  return (
    <ToastFrame id={id} tone="neutral" icon={<ShieldOff size={18} />} title={t('permission.neverAsk.done')}
      headline={update.error?.message ?? t('permission.neverAsk.done.detail')} answers={undo('sm')}>
      <div className="desk-toast-keys">{undo('low')}</div>
    </ToastFrame>
  )
}
