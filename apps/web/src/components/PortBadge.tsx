import { MonitorPlay } from 'lucide-react'
import { useOpenPreviewInTab, usePreviews } from '../lib/previews'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { Badge, Tooltip } from './ui'

/**
 * A port, with a preview link when this account may preview it. The link signs in afresh at each
 * click, so it is opened from the click rather than written in an href.
 */
export function PortBadge({ port }: { port: number }) {
  const t = useTranslate()
  const { data } = usePreviews()
  const open = useOpenPreviewInTab()
  const phone = usePhoneLayout()
  const previewable = data && data.mode !== 'unconfigured' && (data.mode === 'direct' || data.targets.some((target) => target.port === port))
  const label = t('services.preview', { port })
  if (!phone) return previewable
    ? <Tooltip label={label}><button type="button" className="run-port" aria-label={label} aria-disabled={open.pending || undefined} onClick={() => { if (!open.pending) open.open(port) }}>:{port}</button></Tooltip>
    : <span className="run-port">:{port}</span>
  if (!previewable) return <Badge tone="accent">:{port}</Badge>
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={open.pending}
      onClick={() => open.open(port)}
      className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent hover:bg-accent/25"
    >
      :{port}<MonitorPlay size={11} />
    </button>
  )
}

/** Those of one line, side by side; past `max`, how many more there are, and which on a tooltip. */
export function Ports({ ports, max = ports.length }: { ports: readonly number[]; max?: number }) {
  const t = useTranslate()
  if (ports.length === 0) return null
  const shown = ports.length > max ? ports.slice(0, Math.max(1, max - 1)) : ports
  const more = ports.slice(shown.length)
  return (
    <span role="group" aria-label={t('services.ports')} className="run-ports">
      {shown.map((port) => <PortBadge key={port} port={port} />)}
      {more.length > 0 ? <Tooltip label={more.map((port) => `:${port}`).join(' ')}><span tabIndex={0} aria-label={more.join(', ')} className="run-port">+{more.length}</span></Tooltip> : null}
    </span>
  )
}
