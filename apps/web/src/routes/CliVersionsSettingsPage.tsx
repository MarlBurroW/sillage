import { Download, RefreshCw } from 'lucide-react'
import { compareCliVersions, type AgentAvailabilityDto, type AgentKind } from '@sillage/protocol'
import { AGENT_LABELS, AgentIcon } from '../components/AgentIcon'
import { AgentInstallProgress } from '../components/AgentInstallProgress'
import { Badge, Banner, Button } from '../components/ui'
import { cliNeedsUpdate, useAgentAvailability, useAgentInstall, useCancelAgentInstall, useRefreshAgentAvailability } from '../lib/agents'
import { useTranslate } from '../lib/i18n'
import { useInstance } from '../lib/instance'
import { useCurrentUser } from '../lib/session'
import { SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'

export function CliVersionsSettingsPage() {
  const t = useTranslate()
  const { data, isPending, error } = useAgentAvailability()
  const refresh = useRefreshAgentAvailability()
  const { data: instance } = useInstance()
  const { data: user } = useCurrentUser()
  const failure = refresh.error ?? error

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('cliUpdates.title')}
        description={t(instance?.profile === 'desktop' ? 'cliUpdates.description.desktop' : 'cliUpdates.description.server')}
        hint={t('cliUpdates.explanation')}
        action={
          <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} disabled={refresh.isPending || isPending} onClick={() => refresh.mutate()}>
            {t(refresh.isPending ? 'cliUpdates.checking' : 'cliUpdates.check')}
          </Button>
        }
      />
      {!user?.isAdmin ? <Banner tone="caution">{t('cliUpdates.adminOnly')}</Banner> : null}
      {failure ? <Banner>{failure.message}</Banner> : null}
      {isPending ? <p role="status" className="text-sm text-ink-faint">{t('cliUpdates.checking')}</p> : null}
      {data?.agents.length ? (
        <SettingsGroup>
          {data.agents.map((entry) => <CliRow key={entry.agent} entry={entry} canManage={user?.isAdmin === true} />)}
        </SettingsGroup>
      ) : null}
    </div>
  )
}

/** What an update across major versions changes beyond the CLI itself, for CLIs where it matters. */
const MAJOR_UPGRADE_NOTES: Partial<Record<AgentKind, 'cliUpdates.majorUpgrade.opencode'>> = {
  opencode: 'cliUpdates.majorUpgrade.opencode',
}

function majorOf(version: string | null): number | null {
  const major = version ? Number.parseInt(version, 10) : Number.NaN
  return Number.isFinite(major) ? major : null
}

function CliRow({ entry, canManage }: { entry: AgentAvailabilityDto; canManage: boolean }) {
  const t = useTranslate()
  const label = AGENT_LABELS[entry.agent]
  const install = useAgentInstall(entry, label)
  const cancel = useCancelAgentInstall()
  const outdated = cliNeedsUpdate(entry)
  const newer = entry.version !== null && (compareCliVersions(entry.version, entry.preferredVersion) ?? 0) > 0
  const current = entry.installed && entry.version === entry.preferredVersion
  const status = !entry.enabled ? 'cliUpdates.disabled' : !entry.installed ? 'cliUpdates.missing'
    : current ? 'cliUpdates.current' : newer ? 'cliUpdates.newer' : outdated ? 'cliUpdates.available' : 'cliUpdates.unknown'
  const canInstall = canManage && entry.enabled && entry.installable !== false && !newer && (!current || install.failed)
  const installedMajor = majorOf(entry.version)
  const majorNote = outdated && installedMajor !== null && installedMajor < (majorOf(entry.preferredVersion) ?? 0) ? MAJOR_UPGRADE_NOTES[entry.agent] : undefined

  // A settings row with room underneath for what an install reports: progress, waiting, failure.
  // Not the kit's row, which has no slot below its line; same spacing so the group reads as one list.
  return (
    <li className="flex flex-col gap-2 px-5 py-2.5" aria-label={label}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex size-5 shrink-0 items-center justify-center"><AgentIcon agent={entry.agent} size={16} /></span>
        <span className="flex min-w-[11rem] flex-1 flex-col">
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
            <span className="truncate">{label}</span>
            <Badge tone={outdated ? 'caution' : current ? 'positive' : 'neutral'}>{t(status)}</Badge>
          </span>
          {/* Wraps rather than truncates: the recommended version is the point of the line. */}
          <span className="flex flex-wrap gap-x-1 text-xs text-ink-faint">
            <span>{t('cliUpdates.installed')} <span className="tabular-nums text-ink-soft">{entry.version ?? t(entry.installed ? 'cliUpdates.unknown' : 'cliUpdates.missing')}</span></span>
            <span aria-hidden>·</span>
            <span>{t('cliUpdates.recommended')} <span className="tabular-nums text-ink-soft">{entry.preferredVersion}</span></span>
          </span>
        </span>
        {install.queued ? (
          canManage ? <Button size="sm" variant="ghost" className="ml-auto" disabled={cancel.isPending} onClick={() => cancel.mutate(entry.agent)}>{t('cliUpdates.cancel')}</Button> : null
        ) : !install.progress && canInstall ? (
          <Button size="sm" variant="secondary" className="ml-auto" icon={<Download size={14} />} disabled={install.busy} onClick={install.start}>
            {install.failed ? t('agent.install.retry') : t(outdated ? 'cliUpdates.update' : 'agent.install.action', { version: entry.preferredVersion })}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 empty:hidden sm:pl-8">
        {majorNote ? <p className="max-w-prose text-xs text-ink-soft">{t(majorNote)}</p> : null}
        {install.progress ? <AgentInstallProgress label={label} version={entry.preferredVersion} progress={install.progress} /> : null}
        {install.queued ? <p role="status" className="text-sm text-ink-soft">{install.status}</p> : null}
        {install.failed ? <Banner>{install.status}</Banner> : null}
        {cancel.error ? <Banner>{cancel.error.message}</Banner> : null}
        {entry.enabled && entry.installable === false ? <p className="text-xs text-ink-faint">{t('cliUpdates.custom')}</p> : null}
        {entry.path ? (
          <details className="text-xs text-ink-faint">
            <summary className="w-fit cursor-pointer py-1 hover:text-ink">{t(entry.managed ? 'cliUpdates.managed' : 'cliUpdates.external')}</summary>
            <p className="mt-1 break-all font-mono">{entry.path}</p>
            {!entry.managed && entry.installable !== false ? <p className="mt-2">{t('cliUpdates.externalHint')}</p> : null}
          </details>
        ) : null}
      </div>
    </li>
  )
}
