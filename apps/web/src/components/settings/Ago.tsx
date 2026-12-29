import { formatDateTime, relativeDate } from '../../lib/dates'
import { useNow } from '../../lib/now'
import { Tooltip } from '../ui'

/** When something last changed, in the middle of a line: « modifié il y a 17 jours », and the date itself on hover. */
export function Ago({ at, children }: { at: number; children: (when: string) => string }) {
  useNow(60_000)
  return <Tooltip label={formatDateTime(at)}><time dateTime={new Date(at).toISOString()}>{children(relativeDate(at))}</time></Tooltip>
}
