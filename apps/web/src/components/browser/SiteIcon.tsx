import { Globe } from 'lucide-react'
import { useState } from 'react'
import { faviconUrl } from '../../lib/browsers'
import { cx } from '../ui'

/**
 * A site's icon, as the daemon fetched it; the globe while there is none (blank page, a site
 * without one, an icon that failed). Decorative: the host or title beside it says which site.
 */
export function SiteIcon({ host, size = 16, className }: { host: string | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!host || failed === host) return <Globe size={size} aria-hidden className={cx('shrink-0 text-ink-faint', className)} />
  return (
    <img
      src={faviconUrl(host)}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(host)}
      className={cx('shrink-0 object-contain', className)}
      style={{ width: size, height: size }}
    />
  )
}
