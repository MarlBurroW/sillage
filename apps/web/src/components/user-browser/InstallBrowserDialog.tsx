import * as Dialog from '@radix-ui/react-dialog'
import { Check, Copy, Download, Loader2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { downloadExtension, useUserBrowsers } from '../../lib/user-browser'
import { Button, IconButton, InfoHint, cx } from '../ui'

const EXTENSIONS_PAGE = 'chrome://extensions'

/**
 * Links a new browser: the download carries this address and a single-use ticket, so loading it
 * is all it takes. Watches the account's browsers while open, to say as soon as one links.
 * Shared by Settings › Browser and the agent's offer card.
 */
export function InstallBrowserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const { data: devices } = useUserBrowsers(open)
  const { state: copied, copy } = useCopy()
  // Browsers already linked when the dialog opened: one that appears later is the new one.
  const [known, setKnown] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (!open) setKnown(null)
    else if (devices && known === null) setKnown(new Set(devices.map((device) => device.id)))
  }, [open, devices, known])
  const linked = known ? devices?.find((device) => !known.has(device.id)) : undefined

  const steps = [
    <>
      <span>{t('userBrowser.install.download')}</span>
      <Button size="sm" icon={<Download size={14} />} onClick={downloadExtension} data-user-browser-download>
        {t('userBrowser.install.downloadButton')}
      </Button>
    </>,
    <span>{t('userBrowser.install.unzip')}</span>,
    <>
      <span>{t('userBrowser.install.load')}</span>
      <button type="button" onClick={() => copy(EXTENSIONS_PAGE)} className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 font-mono text-xs hover:border-accent">
        {EXTENSIONS_PAGE} {copied === 'copied' ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </>,
    <span>{t('userBrowser.install.enable')}</span>,
  ]

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined} data-user-browser-install
          className="surface fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(30rem,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-lg border border-line p-4 shadow-pop">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">{t('userBrowser.install.title')}</Dialog.Title>
              <InfoHint label={t('userBrowser.install.about')}>{t('userBrowser.install.aboutText')}</InfoHint>
            </div>
            <Dialog.Close asChild><IconButton size="sm" label={t('common.close')}><X size={16} /></IconButton></Dialog.Close>
          </div>
          <ol className="flex flex-col gap-3">
            {steps.map((step, index) => (
              <li key={index} className="flex items-start gap-3 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-xs text-ink-soft">{index + 1}</span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pt-0.5">{step}</div>
              </li>
            ))}
          </ol>
          <p className={cx('flex items-center gap-2 border-t border-line pt-3 text-sm', linked ? 'text-positive' : 'text-ink-soft')} data-user-browser-install-status>
            {linked ? <Check size={16} /> : <Loader2 size={16} className="animate-spin" />}
            {linked ? t('userBrowser.install.linked', { label: linked.label }) : t('userBrowser.install.waiting')}
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
