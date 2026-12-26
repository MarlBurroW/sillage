import { Download, FileCode, Fingerprint, History, PackageX, Package, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { AcpAgentDto, AcpInstall, AcpInstalledVersion } from '@sillage/protocol'
import { isInstalling } from '../../lib/acp-agents'
import { useCancelAcpInstall, useRefreshAcpRegistry, useRollBackAcpAgent } from '../../lib/acp-registry'
import { formatDate, formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Badge, Banner, Button, IconButton } from '../ui'
import { InstallDialog } from './InstallDialog'
import { InstallProgress } from './InstallProgress'

/** What the registry installed for an agent, what is new there, and what became of the last installation. */
export function VersionSection({ agent, install: { registryId, current, previous } }: { agent: AcpAgentDto; install: AcpInstall }) {
  const t = useTranslate()
  const { key, enabled, installState, update } = agent
  const refresh = useRefreshAcpRegistry()
  const cancel = useCancelAcpInstall(key)
  const rollBack = useRollBackAcpAgent(key)
  /** What the confirmation is open for: a version, or the install scripts of these packages. */
  const [installing, setInstalling] = useState<{ scripts?: readonly string[] } | null>(null)

  const busy = isInstalling(agent)
  const failed = installState.status === 'failed'
  // The server installs nothing for an agent that is turned off.
  const free = enabled && !busy
  const action = failed ? t('agent.install.retry') : !current ? t('acp.version.install') : update ? t('cliUpdates.update', update) : null
  const error = refresh.error ?? cancel.error ?? rollBack.error
  const said = ({ ran, packages }: AcpInstalledVersion['scripts']) => t(ran ? 'acp.version.scripts.ran' : 'acp.version.scripts.held', { packages: packages.join(', ') })
  return (
    <SettingsGroup title={t('cliSettings.version.title')} hint={t('acp.version.hint')}
      action={
        <IconButton label={t(refresh.isPending ? 'cliUpdates.checking' : 'cliUpdates.check')} size="sm" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
          <RefreshCw size={15} className={refresh.isPending ? 'animate-spin' : undefined} />
        </IconButton>
      }>
      <SettingsRow icon={<Package size={16} />} title={<>
        <span className="truncate tabular-nums">{current?.version ?? t('cliUpdates.missing')}</span>
        {update ? <Badge tone="caution">{t('cliUpdates.available')}</Badge> : null}
      </>}>
        {busy ? <Button size="sm" variant="ghost" busy={cancel.isPending} onClick={() => cancel.mutate()}>{t('common.cancel')}</Button>
          : free && action ? (
            <Button size="wrap" variant={current ? 'secondary' : 'primary'} icon={<Download size={14} className="shrink-0" />} onClick={() => setInstalling({})}>
              <span className="max-w-56 wrap-anywhere whitespace-normal">{action}</span>
            </Button>
          ) : null}
      </SettingsRow>
      {installState.status === 'idle' ? null : <li className="px-5 py-3"><InstallProgress agent={agent} /></li>}
      {refresh.data?.stale ? <li className="px-5 py-3"><Banner tone="caution">{t('acp.registry.stale', { date: formatDateTime(refresh.data.fetchedAt) })}</Banner></li> : null}
      {error ? <li className="px-5 py-3"><Banner>{error.message}</Banner></li> : null}

      {current?.sha256 ? (
        <SettingsRow icon={<Fingerprint size={16} />} title={t('acp.version.checksum')} detail={<span className="block whitespace-normal">
          {current.verified || !current.consent ? t('acp.version.checksum.published') : t('acp.version.checksum.accepted', { date: formatDate(current.consent.at) })}
          <span className="mt-0.5 block font-mono break-all">{current.sha256}</span>
        </span>} />
      ) : null}
      {current && current.scripts.packages.length > 0 ? (
        <SettingsRow icon={<FileCode size={16} />} title={t('acp.version.scripts')} hint={t('acp.version.scripts.hint')} detail={<span className="block break-words whitespace-normal">
          {said(current.scripts)}
        </span>}>
          {/* The version that installs is the one of the registry: an update comes first. */}
          {free && !update && !current.scripts.ran ? <Button size="sm" variant="secondary" onClick={() => setInstalling({ scripts: current.scripts.packages })}>{t('acp.version.scripts.action')}</Button> : null}
        </SettingsRow>
      ) : null}
      {current && current.leftOut.length > 0 ? (
        <SettingsRow icon={<PackageX size={16} />} title={t('acp.version.leftOut')} hint={t('acp.version.leftOut.hint')} detail={<span className="block break-words whitespace-normal">{current.leftOut.join(', ')}</span>} />
      ) : null}
      {previous ? (
        // Of the same version, one of the two ran its install scripts.
        <SettingsRow icon={<History size={16} />} title={t('acp.version.previous')} detail={previous.version === current?.version ? `${previous.version} · ${said(previous.scripts)}` : previous.version}>
          {busy ? null : <Button size="sm" variant="secondary" busy={rollBack.isPending} onClick={() => rollBack.mutate()}>{t('acp.version.previous.action')}</Button>}
        </SettingsRow>
      ) : null}
      {installing ? <InstallDialog registryId={registryId} agent={agent} scripts={installing.scripts} onClose={() => setInstalling(null)} /> : null}
    </SettingsGroup>
  )
}
