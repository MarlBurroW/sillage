import { usePhoneLayout } from '../../lib/viewport'

/** Lines added and removed. On a phone a side with nothing to say leaves its place to the path. */
export function ToolCounts({ added, removed, label }: { added: number; removed: number | null; label: string }) {
  const phone = usePhoneLayout()
  return <span className="sg-tool-counts" role="img" aria-label={label} title={label}>
    {phone && !added && removed ? null : <span className="text-positive">+{added}</span>}
    {removed === null || (phone && !removed) ? null : <span className="text-critical">−{removed}</span>}
  </span>
}
