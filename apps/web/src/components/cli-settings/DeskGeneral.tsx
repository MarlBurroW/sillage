import { CircleAlert, CircleCheck, CircleSlash, Download, Folder, Hourglass, LoaderCircle, Package, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cliSettingsPath, newConversationPath, type BuiltinAgent } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { availabilityOf, builtinEntries, unavailableReason, useAgentAvailability, useAgentInstall, useCancelAgentInstall, useRefreshAgentAvailability, type BuiltinAvailability } from '../../lib/agents'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { useNow } from '../../lib/now'
import { useCurrentUser } from '../../lib/session'
import { AgentIcon } from '../AgentIcon'
import { SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Button, buttonClass, CutText, IconButton, ListCard, ListRow, PageState, RowBelow, RowCause, StateTile, Tag } from '../ui'
import { useCliSignIn } from './cli-sign-in'
import { cliVersionFacts } from './CliVersion'
import { ProgressCause } from './ProgressCause'

/**
 * What a CLI's page opens on, on larger screens: whether a conversation would start now, then the
 * version that runs and where it is. `children` are the options it applies to every session.
 */
export function DeskGeneral({ agent, children }: { agent: BuiltinAgent; children?: ReactNode }) {
  const t = useTranslate()
  const query = useAgentAvailability()
  const entry = availabilityOf(builtinEntries(query.data?.agents), agent)
  return (
    <PageState query={query} rows={1} titled tall failed={t('cliVersion.loadError')} icon={<AgentIcon agent={agent} size={22} />}>
      <div className="desk-groups">
        {entry ? <><StateGroup entry={entry} /><VersionGroup entry={entry} /></> : null}
        {children}
      </div>
    </PageState>
  )
}

/** Whether it answers, and what to do about it. « Ready » rests on what the CLI said, with the time it said it. */
function StateGroup({ entry }: { entry: BuiltinAvailability }) {
  const t = useTranslate()
  const { agent } = entry
  const label = agentLabel(agent)
  const { by, state, who, at } = useCliSignIn(agent)
  useNow(60_000)
  if (!entry.enabled) return (
    <SettingsGroup title={t('cliState.title')}>
      <SettingsRow icon={<CircleSlash size={16} />} title={t('cliState.disabled', { label })} detail={unavailableReason(entry) ?? t('agent.unavailable.disabled')} />
    </SettingsGroup>
  )
  if (state === 'disconnected') return (
    <SettingsGroup title={t('cliState.title')}>
      <SettingsRow icon={<CircleAlert size={16} className="text-caution" />} title={<span className="desk-standing">{t('cliState.disconnected', { label })}</span>} detail={t(by === 'account' ? 'cliState.disconnected.none' : 'cliState.disconnected.detail')}>
        <Link to={cliSettingsPath(agent, 'accounts')} className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('cliState.accounts')}</Link>
      </SettingsRow>
    </SettingsGroup>
  )
  const ready = state === 'connected'
  return (
    <SettingsGroup title={t('cliState.title')}>
      <SettingsRow
        icon={state === 'checking' ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : <CircleCheck size={16} className={ready ? 'text-positive' : undefined} />}
        title={<span className="desk-standing">{state === 'checking' ? label : t(ready ? 'cliState.ready' : 'cliState.installed', { label })}</span>}
        detail={state === 'checking' ? t('cliState.checking') : ready ? [
          t(by === 'providers' ? 'cliState.providers' : 'cliState.as', { who: who ?? t('cliState.itsAccount') }),
          at ? t('cliState.checked', { when: relativeDate(at) }) : null,
        ].filter(Boolean).join(', ') : t('cliState.unknown')}
      >
        {/* Its room alone before the answer: another button may take its place, under the pointer. */}
        <Link to={`${newConversationPath(null)}?agent=${agent}`} className={buttonClass({ variant: 'secondary', size: 'sm', className: state === 'checking' ? 'invisible' : undefined })}>{t('cliState.start')}</Link>
      </SettingsRow>
    </SettingsGroup>
  )
}

function VersionGroup({ entry }: { entry: BuiltinAvailability }) {
  const t = useTranslate()
  const refresh = useRefreshAgentAvailability()
  const { data: instance } = useInstance()
  const { data: user } = useCurrentUser()
  const canManage = user?.isAdmin === true
  const label = agentLabel(entry.agent)
  const install = useAgentInstall(entry, label)
  const { outdated, newer, current, wanted } = cliVersionFacts(entry, install.failed)
  const working = install.queued || install.progress !== null
  const version = entry.preferredVersion
  const detail = refresh.isPending ? t('cliUpdates.checking')
    : !entry.enabled ? t('cliUpdates.disabled') : current ? t('cliUpdates.current')
      : newer ? t('cliVersion.newer', { version }) : outdated ? t('cliVersion.available', { version }) : t('cliUpdates.unknown')
  return (
    <SettingsGroup title={t('cliSettings.version.title')}>
      <SettingsRow
        icon={<Package size={16} />}
        title={<span className="tabular-nums">{entry.version ?? t(entry.installed ? 'cliUpdates.unknown' : 'cliUpdates.missing')}</span>}
        tag={working ? null : outdated ? <Tag tone="accent">{t('cliUpdates.available')}</Tag> : newer ? <Tag>{t('cliUpdates.newer')}</Tag> : null}
        hintLabel={t('cliSettings.version.title')}
        hint={<>
          {entry.path ? <>{t(entry.managed ? 'cliVersion.managed' : 'cliVersion.system')}{!entry.managed && wanted ? ` ${t('cliUpdates.externalHint')}` : null}<br /><br /></> : null}
          {t(instance?.profile === 'desktop' ? 'cliUpdates.description.desktop' : 'cliUpdates.description.server')} {t('cliUpdates.explanation')}
          {canManage ? null : <> {t('cliUpdates.adminOnly')}</>}
        </>}
        detail={detail}
        status={wanted && !canManage && !working ? t('cliUpdates.adminOnly.short') : undefined}
        below={<VersionCauses entry={entry} canManage={canManage} install={install} failure={refresh.error} />}
      >
        {canManage && wanted && !working ? (
          <>
            <IconButton size="sm" label={t('cliUpdates.check')} disabled={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw size={16} className={refresh.isPending ? 'motion-safe:animate-spin' : undefined} /></IconButton>
            {install.failed ? null : <Button size="sm" busy={install.busy} onClick={install.start}>{t('agent.install.action', { version })}</Button>}
          </>
        ) : working ? null : <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={refresh.isPending} onClick={() => refresh.mutate()}>{t('cliVersion.check')}</Button>}
      </SettingsRow>
      {entry.path ? <ListRow icon={<Folder size={16} />} title={t('cliVersion.place')} value={<CutText text={entry.path} className="font-mono text-ink-soft" />} /> : null}
    </SettingsGroup>
  )
}

/** What happens around an install, under its line: nothing above it moves. */
function VersionCauses({ entry, canManage, install, failure }: { entry: BuiltinAvailability; canManage: boolean; install: ReturnType<typeof useAgentInstall>; failure?: Error | null }) {
  const t = useTranslate()
  const cancel = useCancelAgentInstall()
  const { majorNote } = cliVersionFacts(entry, install.failed)
  const causes = [
    failure ? <RowCause key="check" live tone="critical">{failure.message}</RowCause> : null,
    // Pressed and not answered yet, it is on its way; an answer that it waits its turn has a line of its own.
    install.progress && !install.queued ? (
      <InstallLine key="progress" words={install.running ? install.status : t('agent.install.running', { label: agentLabel(entry.agent), version: entry.preferredVersion })} progress={install.progress} />
    ) : null,
    install.queued ? (
      <RowCause key="queued" live icon={<Hourglass size={14} aria-hidden="true" className="text-ink-faint" />}
        action={canManage ? <Button size="low" variant="secondary" busy={cancel.isPending} onClick={() => cancel.mutate(entry.agent)}>{t('cliUpdates.cancel')}</Button> : undefined}>
        {install.status}
      </RowCause>
    ) : null,
    install.failed && !install.progress ? (
      <RowCause key="failed" live tone="critical" action={canManage ? <Button size="low" variant="secondary" onClick={install.start}>{t('agent.install.retry')}</Button> : undefined}>{install.status}</RowCause>
    ) : null,
    cancel.error ? <RowCause key="cancel" live tone="critical">{cancel.error.message}</RowCause> : null,
    majorNote ? <RowCause key="major">{t(majorNote)}</RowCause> : null,
    entry.enabled && entry.installable === false ? <RowCause key="custom" tone="info">{t('cliUpdates.custom')}</RowCause> : null,
    entry.managedVersion ? <RowCause key="ahead" tone="info">{t('cliUpdates.newerThanManaged', { version: entry.managedVersion })}</RowCause> : null,
  ].filter(Boolean)
  return causes.length > 0 ? <>{causes}</> : null
}

function InstallLine({ words, progress }: { words: string; progress: NonNullable<ReturnType<typeof useAgentInstall>['progress']> }) {
  const t = useTranslate()
  return (
    <ProgressCause startedAt={progress.startedAt}>
      {words} {progress.current ? t('agent.install.progress.fetch', { file: progress.current }) : t('agent.install.progress.resolving')}
      {progress.fetched > 0 ? `, ${t('agent.install.progress.files', { count: progress.fetched })}` : null}
    </ProgressCause>
  )
}

/** A CLI that is not there: one way in, a look again for whoever installed it by hand, and nothing to set for it yet. */
export function MissingCli({ entry, offer }: { entry: BuiltinAvailability; offer: ReactNode }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const admin = user?.isAdmin === true
  const label = agentLabel(entry.agent)
  const install = useAgentInstall(entry, label)
  const refresh = useRefreshAgentAvailability()
  const working = install.busy
  const text = !admin ? t('cliMissing.member') : install.offered ? t('cliMissing.text') : unavailableReason(entry)
  return (
    <div className="desk-groups">
      <ListCard aria-label={label} content="bare">
        <StateTile icon={<AgentIcon agent={entry.agent} size={22} />} title={t('cliMissing.title', { label })}
          // Named by the button that installs it, or here: it is the one to look for.
          text={install.offered ? text : <>{text}<span className="block tabular-nums">{t('cliUpdates.recommended')} {entry.preferredVersion}</span></>}
          action={<>
            {install.offered ? <Button size="sm" icon={<Download size={16} />} busy={working} onClick={install.start}>{install.failed ? t('agent.install.retry') : t('agent.install.action', { version: entry.preferredVersion })}</Button> : null}
            <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={refresh.isPending} disabled={working} onClick={() => refresh.mutate()}>{t('cliVersion.check')}</Button>
          </>} />
        <MissingCauses entry={entry} canManage={admin} install={install} failure={refresh.error} />
      </ListCard>
      {offer}
    </div>
  )
}

function MissingCauses(props: Parameters<typeof VersionCauses>[0]) {
  const { install, entry, failure } = props
  if (!failure && !install.progress && !install.queued && !install.failed && entry.installable !== false) return null
  return <RowBelow><VersionCauses {...props} /></RowBelow>
}
