import { RotateCw } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { Logo } from './Logo'
import { Button } from './ui'

/**
 * A start with no server and nothing kept on this device to show meanwhile. The startup mark stays
 * where it was and the page says why it waits; the session is asked again by itself
 * (`useCurrentUser`), the button is for whoever just switched the tunnel on.
 */
export function ServerUnreachable({ trying, retry }: { trying: boolean; retry: () => void }) {
  const t = useTranslate()
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-6 text-ink" data-server-unreachable>
      {/* The size and offset of the startup mark in index.html, which this one replaces. */}
      <div className="relative mb-10">
        <Logo size={72} className="text-accent" />
        <div role="status" className="absolute top-full left-1/2 mt-6 flex w-72 -translate-x-1/2 flex-col items-center gap-1 text-center">
          <p className="font-medium">{t('server.unreachable.title')}</p>
          <p className="text-sm text-ink-soft">{t('server.unreachable.detail', { host: window.location.host })}</p>
          <Button variant="secondary" className="mt-4" busy={trying} icon={<RotateCw size={15} className="roomy:size-4" />} onClick={retry}>{t('editor.retry')}</Button>
        </div>
      </div>
    </main>
  )
}
