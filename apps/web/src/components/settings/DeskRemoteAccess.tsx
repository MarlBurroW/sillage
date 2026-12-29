import { REMOTE_ACCESS_HTTPS_PORT, type RemoteAccessState } from '@sillage/protocol'
import { ExternalLink, Network, RefreshCw, Smartphone } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { useQrCode } from '../../lib/qr-code'
import { useRemoteAccess, useSetRemoteAccess } from '../../lib/remote-access'
import { buttonClass, CodeBlock, IconButton, IconLink, PageState, RowCause, Switch, Tag, cx } from '../ui'
import { SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from './SettingsKit'

const DOWNLOAD = 'https://tailscale.com/download'
const DNS = 'https://login.tailscale.com/admin/dns'
const CONSOLE = 'https://login.tailscale.com/admin'

/**
 * Settings › Remote access on larger screens, on Desktop only: the switch, then Tailscale with what
 * blocks it said under its own line, where the reader looks, and the address once it answers.
 */
export function DeskRemoteAccess() {
  const t = useTranslate()
  const query = useRemoteAccess()
  const toggle = useSetRemoteAccess()
  return (
    <>
      <SettingsHeader title={t('remoteAccess.section.title')} description={t('settings.section.remoteAccess.description')} hint={t('remoteAccess.section.description')} />
      <PageState query={query} rows={2} failed={t('remoteAccess.loadError')}>
        {(state) => {
          const { tailscale } = state
          const ready = tailscale.state === 'running' && tailscale.login !== null && tailscale.https
          return (
            <SettingsStack>
              <SettingsGroup>
                <SettingsRow icon={<Smartphone size={16} />} title={t('remoteAccess.toggle.title')} save={toggle}
                  hint={<><p>{t('remoteAccess.toggle.description')}</p><p className="mt-2">{t('remoteAccess.awake')}</p></>}>
                  {/* Turning off always works, even once Tailscale is gone: the acceptance must be revocable. */}
                  <Switch checked={state.enabled} disabled={toggle.isPending || (!state.enabled && !ready)} label={t('remoteAccess.toggle.label')} onCheckedChange={(on) => toggle.mutate(on)} />
                </SettingsRow>
                <TailscaleRow state={state} checking={query.isFetching} onCheck={() => void query.refetch()} />
              </SettingsGroup>
              {state.enabled && state.url ? <Address url={state.url} login={state.login ?? ''} /> : null}
            </SettingsStack>
          )
        }}
      </PageState>
    </>
  )
}

function TailscaleRow({ state: { enabled, hostname, port, serve, serveError, tailscale }, checking, onCheck }: { state: RemoteAccessState; checking: boolean; onCheck: () => void }) {
  const t = useTranslate()
  const running = tailscale.state === 'running' ? tailscale : null
  const [label, tone]: [MessageKey, 'positive' | 'caution' | 'critical'] = tailscale.state === 'missing' ? ['remoteAccess.state.missing', 'critical']
    : tailscale.state === 'stopped' ? ['remoteAccess.state.stopped', 'caution']
      : tailscale.state === 'error' ? ['remoteAccess.state.error', 'critical']
        : tailscale.login === null ? ['remoteAccess.state.tagged', 'caution']
          : !tailscale.https ? ['remoteAccess.state.httpsOff', 'caution'] : ['remoteAccess.state.connected', 'positive']
  const command = { code: `tailscale serve --bg --https=${REMOTE_ACCESS_HTTPS_PORT} ${port}`, label: t('remoteAccess.command') }

  const causes: ReactNode[] = []
  if (tailscale.state === 'missing') causes.push(<RowCause key="missing" tone="critical" action={<Outside href={DOWNLOAD}>{t('remoteAccess.tailscale.download')}</Outside>}>{t('remoteAccess.tailscale.missing')}</RowCause>)
  if (tailscale.state === 'stopped') causes.push(<RowCause key="stopped">{t('remoteAccess.tailscale.stopped')}</RowCause>)
  if (tailscale.state === 'error') causes.push(<RowCause key="error" tone="critical">{t('remoteAccess.tailscale.error', { message: tailscale.message })}</RowCause>)
  if (running?.login === null) causes.push(<RowCause key="tagged">{t('remoteAccess.tailscale.tagged')}</RowCause>)
  if (running && !running.https) causes.push(<RowCause key="https" action={<Outside href={DNS}>{t('remoteAccess.tailscale.httpsOn')}</Outside>}>{t('remoteAccess.tailscale.httpsOff')}</RowCause>)
  if (enabled && running && hostname && hostname !== running.hostname) causes.push(<RowCause key="renamed">{t('remoteAccess.renamed', { recorded: hostname, current: running.hostname })}</RowCause>)
  if (enabled && serve.funnel) causes.push(<RowCause key="funnel" tone="critical">{t('remoteAccess.serve.funnel')}</RowCause>)
  // Serve is Tailscale's, not Sillage's: what it relays elsewhere is said, with the command that brings it here.
  if (enabled && serve.target !== port) causes.push(
    <RowCause key="serve" tone={serveError ? 'critical' : 'caution'} command={command}>
      {serveError ? t('remoteAccess.serve.refused', { message: serveError }) : serve.target === null ? t('remoteAccess.serve.missing') : t('remoteAccess.serve.elsewhere', { port: serve.target })}
    </RowCause>)

  return (
    <SettingsRow icon={<Network size={16} />} title="Tailscale" tag={<Tag tone={tone}>{t(label)}</Tag>}
      detail={running ? [running.hostname, running.login].filter(Boolean).join(', ') : t('remoteAccess.unreachable')}
      below={causes.length > 0 ? causes : undefined}>
      <IconButton size="sm" label={t('remoteAccess.check')} aria-busy={checking || undefined} onClick={onCheck}><RefreshCw size={16} className={cx(checking && 'motion-safe:animate-spin')} /></IconButton>
      {running ? <IconLink size="sm" label={t('remoteAccess.console')} to={CONSOLE} target="_blank" rel="noreferrer"><ExternalLink size={16} /></IconLink> : null}
    </SettingsRow>
  )
}

const Outside = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary', size: 'low' })}>{children}<ExternalLink size={14} aria-hidden /></a>
)

/** The address to open elsewhere, as text and as a code the phone scans. */
function Address({ url, login }: { url: string; login: string }) {
  const t = useTranslate()
  const qr = useQrCode(url, 264)
  return (
    <SettingsGroup plain title={t('remoteAccess.address.title')}>
      <div className="desk-qr">
        <span>{qr ? <img src={qr} alt={t('remoteAccess.address.qr')} width={132} height={132} /> : null}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">{t('remoteAccess.address.scan')}</p>
          <p className="mt-1 max-w-[56ch] text-13 text-ink-soft">{t('remoteAccess.address.explain', { login })}</p>
          <CodeBlock className="mt-4" code={url} label={t('remoteAccess.address')}><a href={url} target="_blank" rel="noreferrer" className="hover:underline">{url}</a></CodeBlock>
        </div>
      </div>
    </SettingsGroup>
  )
}
