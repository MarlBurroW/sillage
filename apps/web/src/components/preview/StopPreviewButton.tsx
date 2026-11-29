import { LoaderCircle, Square } from 'lucide-react'
import type { PreviewTargetDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useStopPreview } from '../../lib/previews'
import { IconButton } from '../ui'

/**
 * Stops a dev server, shown only when the account may (`stopId`). No confirmation, as in Services:
 * the agent starts it again on request, and clearing several forgotten demos must stay quick.
 */
export function StopPreviewButton({ target, onStopped, onError }: {
  target: PreviewTargetDto
  onStopped?: () => void
  onError: (message: string | null) => void
}) {
  const t = useTranslate()
  const stop = useStopPreview()
  if (!target.stopId) return null
  return (
    <IconButton label={stop.isPending ? t('preview.stopping') : t('preview.stop')} size="sm" className="hover:text-critical" disabled={stop.isPending}
      onClick={() => {
        onError(null)
        stop.mutate(target, { onSuccess: () => onStopped?.(), onError: (error) => onError(error.message) })
      }}>
      {stop.isPending ? <LoaderCircle size={14} className="motion-safe:animate-spin" /> : <Square size={12} fill="currentColor" />}
    </IconButton>
  )
}
