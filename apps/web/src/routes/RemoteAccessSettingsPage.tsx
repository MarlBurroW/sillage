import { Check, Copy, Radio, ShieldCheck, Smartphone } from 'lucide-react'
import { REMOTE_ACCESS_HTTPS_PORT, type RemoteAccessState } from '@sillage/protocol'
import { Badge, Banner, EmptyState, IconButton, InfoHint, Switch } from '../components/ui'
import { AdminOnly } from '../components/settings/AdminOnly'
import { DeskRemoteAccess } from '../components/settings/DeskRemoteAccess'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useCopy } from '../lib/clipboard'
import { useQrCode } from '../lib/qr-code'
import { useTranslate } from '../lib/i18n'
import { useRemoteAccess, useSetRemoteAccess } from '../lib/remote-access'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Desktop remote access: the server stays on 127.0.0.1 and Tailscale Serve lends it the
 * machine's private HTTPS address. The page reads the Tailscale client's state, flips the
 * acceptance on the server and shows the address to open on the other devices.
 */
export function RemoteAccessSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()

  if (!phone) return me?.isAdmin ? <DeskRemoteAccess /> : <AdminOnly page={t('remoteAccess.section.title')} text={t('remoteAccess.adminOnly.description')} />
  if (me?.isAdmin !== true) {
    return <EmptyState icon={<ShieldCheck size={22} />} title={t('remoteAccess.adminOnly.title')} description={t('remoteAccess.adminOnly.description')} />
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('remoteAccess.section.title')} description={t('settings.section.remoteAccess.description')} hint={t('remoteAccess.section.description')} />
      <RemoteAccessCard />
    </div>
  )
}

/**
 * The switch with everything it depends on: Tailscale's state, the address once enabled, and what
 * to run when Serve does not lead here, as one settings line with its state underneath. Shared
 * with the welcome conversation, which offers the same setting on its own card; administrators
 * only, as the routes are.
 */
export function RemoteAccessCard() {
  const t = useTranslate()
  const { data: state, error } = useRemoteAccess()
  const toggle = useSetRemoteAccess()
  const tailscale = state?.tailscale
  const ready = tailscale?.state === 'running' && tailscale.login !== null && tailscale.https
  const running = tailscale?.state === 'running' ? tailscale : null
  // Mirrors the conditions of the notices below, so a healthy disabled line carries no empty band.
  const notices = !!state && (!ready || (state.enabled && (!!state.url || state.serve.funnel || state.serve.target !== state.port
    || (!!state.hostname && state.hostname !== running?.hostname))))

  return (
    <SettingsGroup>
      <SettingsRow
        icon={<Radio size={16} />}
        title={<>
          <span className="min-w-0">{t('remoteAccess.toggle.title')}</span>
          {running ? <Badge tone="positive">{t('remoteAccess.tailscale.connected')}</Badge> : null}
        </>}
        hintLabel={t('remoteAccess.toggle.title')}
        hint={<><p>{t('remoteAccess.toggle.description')}</p><p className="mt-2">{t('remoteAccess.awake')}</p></>}
        detail={running ? (
          <>
            <span className="font-mono">{running.hostname}</span>
            {running.login ? ` · ${t('remoteAccess.tailscale.login', { login: running.login })}` : null}
          </>
        ) : null}
      >
        <Switch
          checked={state?.enabled === true}
          // Turning off always works, even once Tailscale is gone: the acceptance must be revocable.
          disabled={state === undefined || toggle.isPending || (!state.enabled && !ready)}
          label={t('remoteAccess.toggle.label')}
          onCheckedChange={(checked) => toggle.mutate(checked)}
        />
      </SettingsRow>
      {/* What blocks the switch or what the address needs: state, under the line it concerns. */}
      {error instanceof ApiRequestError || toggle.error instanceof ApiRequestError || notices ? (
        <li className="flex flex-col gap-3 px-5 py-4">
          {error instanceof ApiRequestError ? <Banner tone="critical">{error.message}</Banner> : null}
          {toggle.error instanceof ApiRequestError ? <Banner tone="critical">{toggle.error.message}</Banner> : null}
          {state ? <TailscaleNotices state={state} /> : null}
          {state?.enabled && state.url ? <Address state={state} /> : null}
          {state?.enabled ? <ServeNotices state={state} /> : null}
        </li>
      ) : null}
    </SettingsGroup>
  )
}

/** What still blocks enabling, as the Tailscale client reports it. The connected state sits on the row. */
function TailscaleNotices({ state }: { state: RemoteAccessState }) {
  const t = useTranslate()
  const { tailscale } = state
  if (tailscale.state === 'missing') {
    return (
      <Banner tone="info">
        {t('remoteAccess.tailscale.missing')}{' '}
        <a href="https://tailscale.com/download" target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
          {t('remoteAccess.tailscale.download')}
        </a>
      </Banner>
    )
  }
  if (tailscale.state === 'stopped') return <Banner tone="caution">{t('remoteAccess.tailscale.stopped')}</Banner>
  if (tailscale.state === 'error') return <Banner tone="critical">{t('remoteAccess.tailscale.error', { message: tailscale.message })}</Banner>
  return (
    <>
      {tailscale.login === null ? <Banner tone="caution">{t('remoteAccess.tailscale.tagged')}</Banner> : null}
      {!tailscale.https ? (
        <Banner tone="caution">
          {t('remoteAccess.tailscale.httpsOff')}{' '}
          <a href="https://login.tailscale.com/admin/dns" target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
            {t('remoteAccess.tailscale.httpsEnable')}
          </a>
        </Banner>
      ) : null}
      {state.enabled && state.hostname && state.hostname !== tailscale.hostname ? (
        <Banner tone="caution">{t('remoteAccess.renamed', { recorded: state.hostname, current: tailscale.hostname })}</Banner>
      ) : null}
    </>
  )
}

/** The address to open elsewhere, as text and as a code the phone scans. */
function Address({ state }: { state: RemoteAccessState }) {
  const t = useTranslate()
  const { state: copied, copy } = useCopy()
  const url = state.url ?? ''
  const qr = useQrCode(url)

  return (
    <div className="flex flex-wrap items-start gap-4 rounded-lg border border-line bg-surface p-4">
      {qr ? <img src={qr} alt={t('remoteAccess.address.qr')} width={112} height={112} className="size-28 shrink-0 rounded-md" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Smartphone size={15} className="roomy:size-4" /> {t('remoteAccess.address.title')}
          <InfoHint label={t('remoteAccess.address.title')} size={13}>{t('remoteAccess.address.explain', { login: state.login ?? '' })}</InfoHint>
        </h3>
        <div className="flex items-center gap-2">
          <a href={url} target="_blank" rel="noreferrer" className="min-w-0 break-all font-mono text-sm text-accent underline-offset-2 hover:underline">
            {url}
          </a>
          <IconButton label={t(copied === 'copied' ? 'remoteAccess.address.copied' : 'remoteAccess.address.copy')} size="sm" onClick={() => copy(url)}>
            {copied === 'copied' ? <Check size={14} /> : <Copy size={14} />}
          </IconButton>
        </div>
      </div>
    </div>
  )
}

/** Serve is Tailscale's, not Sillage's: say when the mapping does not lead here and how to fix it. */
function ServeNotices({ state }: { state: RemoteAccessState }) {
  const t = useTranslate()
  const command = `tailscale serve --bg --https=${REMOTE_ACCESS_HTTPS_PORT} ${state.port}`
  const mismatch = state.serve.target !== state.port
  return (
    <>
      {state.serve.funnel ? <Banner tone="critical">{t('remoteAccess.serve.funnel')}</Banner> : null}
      {mismatch ? (
        <Banner tone="caution">
          <span className="block">
            {state.serveError
              ? t('remoteAccess.serve.refused', { message: state.serveError })
              : state.serve.target === null
                ? t('remoteAccess.serve.missing')
                : t('remoteAccess.serve.elsewhere', { port: state.serve.target })}
          </span>
          <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-sunken px-3 py-2 font-mono text-xs leading-relaxed text-ink-soft">{command}</pre>
        </Banner>
      ) : null}
    </>
  )
}
