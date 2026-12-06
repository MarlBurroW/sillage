import * as Dialog from '@radix-ui/react-dialog'
import { Check, Copy, ExternalLink, Link2, Loader2, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { USER_BROWSER_LABEL_MAX, USER_BROWSER_STORE_URL, type UserBrowserDeviceDto } from '@sillage/protocol'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { inDesktopWindow, linkBrowserUrl, renameFailure, useExtensionHere, useLinkThisBrowser, usePrepareLinkTicket, useRenameUserBrowser, useUserBrowsers } from '../../lib/user-browser'
import { Button, buttonClass, Field, IconButton, InfoHint } from '../ui'

/**
 * Links a new browser. The extension comes from the Chrome Web Store alone. When the browser
 * showing Sillage has it, its link page takes the address and a single-use ticket; otherwise the
 * store comes first, and back from it the dialog finds the extension and links it the same way.
 * The Desktop app's window is not the user's Chrome: it opens Sillage's link page there, which
 * hands the ticket over. Watches the account's browsers while open, to say as soon as one links.
 * Shared by Settings › Your browser and the agent's offer card.
 */
export function InstallBrowserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const { data: devices } = useUserBrowsers(open)
  // Browsers already linked when the dialog opened: one that appears later is the new one.
  const [known, setKnown] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (!open) setKnown(null)
    else if (devices && known === null) setKnown(new Set(devices.map((device) => device.id)))
  }, [open, devices, known])
  const linked = known ? devices?.find((device) => !known.has(device.id)) : undefined
  // Once the store page is open, the extension may appear at any moment.
  const [storeOpened, setStoreOpened] = useState(false)
  useEffect(() => {
    if (!open) setStoreOpened(false)
  }, [open])
  const here = useExtensionHere(open, storeOpened)
  const linkHere = useLinkThisBrowser()

  const storeStep = (
    <>
      <span>{t(inDesktopWindow ? 'userBrowser.install.storeChrome' : 'userBrowser.install.store')}</span>
      {/* A real link, so it can also be copied to the Chrome of another machine. */}
      <a href={USER_BROWSER_STORE_URL} target="_blank" rel="noreferrer" onClick={() => setStoreOpened(true)} className={buttonClass({ size: 'sm' })} data-user-browser-store>
        <ExternalLink size={14} />
        {t('userBrowser.install.storeButton')}
      </a>
    </>
  )
  const steps = inDesktopWindow ? [
    storeStep,
    <LinkInBrowserStep />,
    <span>{t('userBrowser.install.confirmThere')}</span>,
    <span>{t('userBrowser.install.enable')}</span>,
  ] : here.data ? [
    <>
      <span>{t('userBrowser.install.found')}</span>
      <Button size="sm" icon={<Link2 size={14} />} busy={linkHere.isPending} onClick={() => linkHere.mutate()} data-user-browser-link-here>
        {t('userBrowser.install.linkHere')}
      </Button>
      {linkHere.isError ? <span className="w-full text-xs text-critical">{t('userBrowser.install.linkHereFailed')}</span> : null}
    </>,
    <span>{t('userBrowser.install.confirmThere')}</span>,
    <span>{t('userBrowser.install.enable')}</span>,
  ] : [
    storeStep,
    <span>{t('userBrowser.install.comeBack')}</span>,
  ]
  // A moment while the browser answers whether it has the extension: no install steps flashing by.
  const probing = here.fetchStatus === 'fetching' && here.data === undefined
  const about = inDesktopWindow ? 'aboutDesktop' : here.data ? 'aboutHere' : 'aboutStore'

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined} data-user-browser-install
          className="surface fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(30rem,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-lg border border-line p-4 shadow-pop">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">{t('userBrowser.install.title')}</Dialog.Title>
              <InfoHint label={t(`userBrowser.install.${about}`)}>{t(`userBrowser.install.${about}Text`)}</InfoHint>
            </div>
            <Dialog.Close asChild><IconButton size="sm" label={t('common.close')}><X size={16} /></IconButton></Dialog.Close>
          </div>
          <ol className="flex flex-col gap-3" aria-busy={probing}>
            {(probing ? [] : steps).map((step, index) => (
              <li key={index} className="flex items-start gap-3 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-xs text-ink-soft">{index + 1}</span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pt-0.5">{step}</div>
              </li>
            ))}
          </ol>
          {linked ? (
            <NameLinkedBrowser key={linked.id} device={linked} onDone={() => onOpenChange(false)} />
          ) : (
            <p className="flex items-center gap-2 border-t border-line pt-3 text-sm text-ink-soft" data-user-browser-install-status>
              <Loader2 size={16} className="animate-spin" />
              {t('userBrowser.install.waiting')}
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Right after linking: the moment to name the browser, since agents tell browsers apart by name. */
function NameLinkedBrowser({ device, onDone }: { device: UserBrowserDeviceDto; onDone: () => void }) {
  const t = useTranslate()
  const rename = useRenameUserBrowser()
  // The extension's “Chrome · macOS” until the user types something better.
  const [label, setLabel] = useState(device.label)
  const trimmed = label.trim()
  const failure = renameFailure(rename.error)

  const finish = (event: FormEvent) => {
    event.preventDefault()
    if (trimmed === '' || trimmed === device.label) onDone()
    else rename.mutate({ id: device.id, label: trimmed }, { onSuccess: onDone })
  }

  return (
    <form onSubmit={finish} className="flex flex-col gap-3 border-t border-line pt-3" data-user-browser-install-status>
      <p className="flex items-center gap-2 text-sm text-positive">
        <Check size={16} />
        {t('userBrowser.install.linked', { label: device.label })}
      </p>
      <Field
        label={t('userBrowser.install.name')}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        maxLength={USER_BROWSER_LABEL_MAX}
        error={failure ? t(`userBrowser.rename.${failure}`) : undefined}
        autoFocus
        data-user-browser-install-name
      />
      <div className="flex justify-end">
        <Button type="submit" busy={rename.isPending} data-user-browser-install-done>{t('userBrowser.install.done')}</Button>
      </div>
    </form>
  )
}

/**
 * Desktop app: Sillage's link page with a fresh ticket, to open in the browser to link. The app
 * sends this page to the system browser (`apps/desktop/src/main.ts`); the copy is for another one.
 */
function LinkInBrowserStep() {
  const t = useTranslate()
  const { mutate, data, isError } = usePrepareLinkTicket()
  const { state: copied, copy } = useCopy()
  const started = useRef(false)
  useEffect(() => {
    // Once per opening: a ticket works once.
    if (started.current) return
    started.current = true
    mutate()
  }, [mutate])

  if (isError) {
    return (
      <>
        <span className="text-critical">{t('userBrowser.install.ticketFailed')}</span>
        <Button size="sm" variant="ghost" onClick={() => mutate()}>{t('userBrowser.install.retry')}</Button>
      </>
    )
  }
  if (!data) {
    return (
      <span className="flex items-center gap-2 text-ink-soft">
        <Loader2 size={14} className="animate-spin" />
        {t('userBrowser.install.preparing')}
      </span>
    )
  }
  const url = linkBrowserUrl(data)
  return (
    <>
      <span>{t('userBrowser.install.linkInBrowser')}</span>
      <Button size="sm" icon={<ExternalLink size={14} />} onClick={() => window.open(url, '_blank')} data-user-browser-link-open>
        {t('userBrowser.install.openInBrowser')}
      </Button>
      <Button size="sm" variant="ghost" icon={copied === 'copied' ? <Check size={14} /> : <Copy size={14} />} onClick={() => copy(url)} data-user-browser-link-copy>
        {t('userBrowser.install.copyLink')}
      </Button>
    </>
  )
}
