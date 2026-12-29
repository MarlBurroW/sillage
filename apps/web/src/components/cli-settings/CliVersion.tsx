import { Download, Package, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { compareCliVersions, type BuiltinAgent } from '@sillage/protocol'
import { AgentInstallProgress } from '../AgentInstallProgress'
import { SettingsGroup } from '../settings/SettingsKit'
import { Badge, Banner, Button, IconButton } from '../ui'
import { agentLabel } from '../../lib/agent-identities'
import { availabilityOf, builtinEntries, cliNeedsUpdate, useAgentAvailability, useAgentInstall, useCancelAgentInstall, useRefreshAgentAvailability, type BuiltinAvailability } from '../../lib/agents'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { useCurrentUser } from '../../lib/session'

/**
 * The CLI's installed version against the one this Sillage release targets, with the install or
 * update button for administrators. Everyone sees the state: whether a CLI is there explains
 * what the composer offers; only an administrator changes what the machine runs (scope rule).
 */
export function CliVersionGroup({ agent, extra }: { agent: BuiltinAgent; extra?: ReactNode }) {
  const t = useTranslate()
  const { data, isPending, error } = useAgentAvailability()
  const refresh = useRefreshAgentAvailability()
  const { data: instance } = useInstance()
  const { data: user } = useCurrentUser()
  const failure = refresh.error ?? error
  const entry = availabilityOf(builtinEntries(data?.agents), agent)
  const checking = refresh.isPending || isPending

  return (
    <SettingsGroup
      title={t('cliSettings.version.title')}
      hint={<>
        {t(instance?.profile === 'desktop' ? 'cliUpdates.description.desktop' : 'cliUpdates.description.server')}
        <br /><br />
        {t('cliUpdates.explanation')}
        {user && !user.isAdmin ? <><br /><br />{t('cliUpdates.adminOnly')}</> : null}
      </>}
      action={
        <IconButton label={t(checking ? 'cliUpdates.checking' : 'cliUpdates.check')} size="sm" disabled={checking} onClick={() => refresh.mutate()}>
          <RefreshCw size={15} className={checking ? 'animate-spin' : undefined} />
        </IconButton>
      }
    >
      {failure ? <li className="px-5 py-3"><Banner>{failure.message}</Banner></li> : null}
      {entry ? <CliVersionRow entry={entry} canManage={user?.isAdmin === true} />
        : isPending ? <li role="status" className="px-5 py-3 text-sm text-ink-faint">{t('cliUpdates.checking')}</li> : null}
      {extra}
    </SettingsGroup>
  )
}

/** What an update across major versions changes beyond the CLI itself, for CLIs where it matters. */
const MAJOR_UPGRADE_NOTES: Partial<Record<BuiltinAgent, MessageKey>> = {
  opencode: 'cliUpdates.majorUpgrade.opencode',
}

function majorOf(version: string | null): number | null {
  const major = version ? Number.parseInt(version, 10) : Number.NaN
  return Number.isFinite(major) ? major : null
}

/** The state badge's key, shared by the version row and the CLI page's header. */
export function cliStatusKey(entry: BuiltinAvailability): MessageKey {
  const { outdated, newer, current } = cliVersionFacts(entry, false)
  return !entry.enabled ? 'cliUpdates.disabled' : !entry.installed ? 'cliUpdates.missing'
    : current ? 'cliUpdates.current' : newer ? 'cliUpdates.newer' : outdated ? 'cliUpdates.available' : 'cliUpdates.unknown'
}

/** How the installed version stands against the recommended one, and whether an install would change something. */
export function cliVersionFacts(entry: BuiltinAvailability, installFailed: boolean) {
  const outdated = cliNeedsUpdate(entry)
  const newer = entry.version !== null && (compareCliVersions(entry.version, entry.preferredVersion) ?? 0) > 0
  const current = entry.installed && entry.version === entry.preferredVersion
  const installedMajor = majorOf(entry.version)
  return {
    outdated,
    newer,
    current,
    // Something to install or update: an administrator gets the button, anyone else learns why there is none.
    wanted: entry.enabled && entry.installable !== false && !newer && (!current || installFailed),
    majorNote: outdated && installedMajor !== null && installedMajor < (majorOf(entry.preferredVersion) ?? 0) ? MAJOR_UPGRADE_NOTES[entry.agent] : undefined,
  }
}

/**
 * The page's header already names the CLI, so the row leads with what it adds: the installed
 * version, its state against the recommended one, and the button that closes the gap.
 */
export function CliVersionRow({ entry, canManage }: { entry: BuiltinAvailability; canManage: boolean }) {
  const t = useTranslate()
  const label = agentLabel(entry.agent)
  const install = useAgentInstall(entry, label)
  const cancel = useCancelAgentInstall()
  const { outdated, current, wanted, majorNote } = cliVersionFacts(entry, install.failed)
  const canInstall = canManage && wanted

  // Without a version the title already says « not installed » or « not checked »: no badge to
  // repeat it, except « disabled », which the title cannot tell.
  const badge = entry.version !== null || !entry.enabled
  // A settings row with room underneath for what an install reports: progress, waiting, failure.
  // Not the kit's row, which has no slot below its line; same spacing so the group reads as one list.
  return (
    <li className="flex flex-col gap-2 px-5 py-2.5">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex size-5 shrink-0 items-center justify-center text-ink-faint"><Package size={16} /></span>
        <span className="flex min-w-[11rem] flex-1 flex-col">
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
            <span className="tabular-nums">{entry.version ?? t(entry.installed ? 'cliUpdates.unknown' : 'cliUpdates.missing')}</span>
            {badge ? <Badge tone={outdated ? 'caution' : current ? 'positive' : 'neutral'}>{t(cliStatusKey(entry))}</Badge> : null}
          </span>
          {/* Wraps rather than truncates: the recommended version is the point of the line. */}
          <span className="text-xs text-ink-faint">
            {t('cliUpdates.recommended')} <span className="tabular-nums text-ink-soft">{entry.preferredVersion}</span>
          </span>
        </span>
        {install.queued ? (
          canManage ? <Button size="sm" variant="ghost" className="ml-auto" disabled={cancel.isPending} onClick={() => cancel.mutate(entry.agent)}>{t('cliUpdates.cancel')}</Button> : null
        ) : !install.progress && canInstall ? (
          <Button size="sm" variant="secondary" className="ml-auto" icon={<Download size={14} />} disabled={install.busy} onClick={install.start}>
            {install.failed ? t('agent.install.retry') : t(outdated ? 'cliUpdates.update' : 'agent.install.action', { version: entry.preferredVersion })}
          </Button>
        ) : !install.progress && wanted ? (
          <span className="ml-auto text-xs text-ink-faint">{t('cliUpdates.adminOnly.short')}</span>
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
            <summary className="w-fit cursor-pointer py-1 hover:text-ink phone:hit">{t(entry.managed ? 'cliUpdates.managed' : 'cliUpdates.external')}</summary>
            <p className="mt-1 break-all font-mono">{entry.path}</p>
            {entry.managedVersion ? <p className="mt-2">{t('cliUpdates.newerThanManaged', { version: entry.managedVersion })}</p> : null}
            {/* Only while an install is offered: a newer system copy would still run after it. */}
            {!entry.managed && wanted ? <p className="mt-2">{t('cliUpdates.externalHint')}</p> : null}
          </details>
        ) : null}
      </div>
    </li>
  )
}
