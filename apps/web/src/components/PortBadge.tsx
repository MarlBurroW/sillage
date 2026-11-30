import { MonitorPlay } from 'lucide-react'
import { Badge } from './ui'
import { useOpenPreviewInTab, usePreviews } from '../lib/previews'
import { useTranslate } from '../lib/i18n'

/**
 * A port, with a preview link when this account may preview it. The link signs in afresh at each
 * click, so it is opened from the click rather than written in an href.
 */
export function PortBadge({ port }: { port: number }) {
  const t = useTranslate()
  const { data } = usePreviews()
  const open = useOpenPreviewInTab()
  const previewable = data && data.mode !== 'unconfigured' && (data.mode === 'direct' || data.targets.some((target) => target.port === port))
  if (!previewable) return <Badge tone="accent">:{port}</Badge>
  return (
    <button
      type="button"
      title={t('services.preview', { port })}
      aria-label={t('services.preview', { port })}
      disabled={open.pending}
      onClick={() => open.open(port)}
      className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent hover:bg-accent/25"
    >
      :{port}<MonitorPlay size={11} />
    </button>
  )
}
