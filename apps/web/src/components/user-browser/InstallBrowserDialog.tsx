import * as Dialog from '@radix-ui/react-dialog'
import { Check, Copy, Download, FolderOpen, Link2, Loader2, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { USER_BROWSER_LABEL_MAX, type UserBrowserDeviceDto } from '@sillage/protocol'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { desktopExtension, downloadExtension, renameFailure, useExtensionHere, useLinkThisBrowser, usePrepareExtensionFolder, useRenameUserBrowser, useUserBrowsers } from '../../lib/user-browser'
import { Button, Field, IconButton, InfoHint } from '../ui'

const EXTENSIONS_PAGE = 'chrome://extensions'

/**
 * Links a new browser. When the browser showing Sillage already has the extension (installed from
 * the Chrome Web Store), its link page takes the address and a single-use ticket; otherwise the
 * download carries both, so loading it is all it takes. Watches the account's browsers while open,
 * to say as soon as one links. Shared by Settings › Your browser and the agent's offer card.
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
  const here = useExtensionHere(open)
  const linkHere = useLinkThisBrowser()

  // The Desktop app writes the folder itself: nothing to download or unzip.
  const fetchSteps = desktopExtension ? [<ExtensionFolderStep reveal={desktopExtension.reveal} />] : [
    <>
      <span>{t('userBrowser.install.download')}</span>
      <Button size="sm" icon={<Download size={14} />} onClick={downloadExtension} data-user-browser-download>
        {t('userBrowser.install.downloadButton')}
      </Button>
    </>,
    <span>{t('userBrowser.install.unzip')}</span>,
  ]
  const steps = here.data ? [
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
    ...fetchSteps,
    <>
      <span>{t('userBrowser.install.load')}</span>
      <button type="button" onClick={() => copy(EXTENSIONS_PAGE)} className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 font-mono text-xs hover:border-accent">
        {EXTENSIONS_PAGE} {copied === 'copied' ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </>,
    <span>{t('userBrowser.install.enable')}</span>,
  ]
  // A moment while the browser answers whether it has the extension: no download steps flashing by.
  const probing = here.fetchStatus === 'fetching' && here.data === undefined

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined} data-user-browser-install
          className="surface fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(30rem,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-lg border border-line p-4 shadow-pop">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">{t('userBrowser.install.title')}</Dialog.Title>
              {desktopExtension
                ? <InfoHint label={t('userBrowser.install.aboutFolder')}>{t('userBrowser.install.aboutFolderText')}</InfoHint>
                : here.data
                  ? <InfoHint label={t('userBrowser.install.aboutHere')}>{t('userBrowser.install.aboutHereText')}</InfoHint>
                  : <InfoHint label={t('userBrowser.install.about')}>{t('userBrowser.install.aboutText')}</InfoHint>}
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

/** Desktop app: the extension written to its data folder as the window opens, then shown. */
function ExtensionFolderStep({ reveal }: { reveal: () => Promise<boolean> }) {
  const t = useTranslate()
  const { mutate, data, isError } = usePrepareExtensionFolder()
  const { state: copied, copy } = useCopy()
  const started = useRef(false)
  useEffect(() => {
    // Once per opening: each call stamps a new ticket into the folder.
    if (started.current) return
    started.current = true
    mutate()
  }, [mutate])

  if (isError) {
    return (
      <>
        <span className="text-critical">{t('userBrowser.install.prepareFailed')}</span>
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
  return (
    <>
      <span>{t('userBrowser.install.ready')}</span>
      <button type="button" onClick={() => copy(data.path)} title={t('userBrowser.install.copyPath')} data-user-browser-folder
        className="inline-flex max-w-full items-center gap-1 rounded border border-line px-1.5 py-0.5 text-left font-mono text-xs break-all hover:border-accent">
        {data.path} {copied === 'copied' ? <Check size={12} className="shrink-0" /> : <Copy size={12} className="shrink-0" />}
      </button>
      <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => void reveal()} data-user-browser-reveal>
        {t('userBrowser.install.reveal')}
      </Button>
    </>
  )
}
