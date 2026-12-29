import {
  Braces, CircleAlert, CircleCheck, CircleDashed, CircleSlash, Download, Eye, FileCode, Fingerprint, History, Hourglass, KeyRound, LoaderCircle, LogIn, Package, PackageX, Pencil, Plus,
  RefreshCw, Shield, Terminal, Trash2,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { newConversationPath, type AcpAgentDto, type AcpAgentKey, type AcpAgentState, type AcpInstall, type AcpInstalledVersion } from '@sillage/protocol'
import { isInstalling, useAcpAgents, useUpdateAcpAgent } from '../../lib/acp-agents'
import { useCancelAcpInstall, useRefreshAcpRegistry, useRollBackAcpAgent } from '../../lib/acp-registry'
import { SIGN_IN_PARAM, isSignInOpen, offersSignIn, signInStanding, useAcpSignIn } from '../../lib/acp-sign-in'
import { formatDate, formatDateTime, relativeDate } from '../../lib/dates'
import { translateError, useTranslate, type MessageKey } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { AgentIcon } from '../AgentIcon'
import { GitHubMark } from '../board/GitHubMark'
import { ProgressCause } from '../cli-settings/ProgressCause'
import { GroupAction, SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Button, buttonClass, CutText, IconButton, ListRow, PageState, RowCause, Switch, Tag } from '../ui'
import { ServerVariablesDialog, useLaunchWindow } from './AgentGeneral'
import { CheckCause } from './CheckResult'
import { CommandDialog } from './CommandDialog'
import { InstallDialog } from './InstallDialog'
import { RemoveDialog } from './RemoveDialog'
import { useStateCheck } from './state-check'

/**
 * The page of an added agent on larger screens, in the order of a CLI's: whether it answers, what
 * starts it, the version that runs, and the way out. One that is not installed begins with that.
 */
export function DeskAgentGeneral({ agentKey }: { agentKey: AcpAgentKey }) {
  const t = useTranslate()
  const query = useAcpAgents()
  const agent = query.data?.agents.find(({ key }) => key === agentKey)
  const version = agent?.install ? <VersionGroup agent={agent} install={agent.install} /> : null
  const absent = agent?.install?.current === null
  return (
    <PageState query={query} rows={2} tall titled failed={t('acp.loadError')} icon={<AgentIcon agent={agentKey} size={22} />}>
      {agent ? (
        <div className="desk-groups">
          {absent ? version : null}
          <StateGroup agent={agent} />
          <LaunchGroup agent={agent} />
          {absent ? null : version}
          <RemoveGroup agent={agent} />
        </div>
      ) : null}
    </PageState>
  )
}

const STANDS: Record<AcpAgentState, { title: MessageKey; icon: ReactNode }> = {
  ready: { title: 'cliState.ready', icon: <CircleCheck size={16} className="text-positive" /> },
  unchecked: { title: 'acp.stands.unchecked', icon: <CircleDashed size={16} /> },
  installing: { title: 'acp.stands.installing', icon: <LoaderCircle size={16} className="motion-safe:animate-spin" /> },
  not_installed: { title: 'cliMissing.title', icon: <CircleSlash size={16} /> },
  not_found: { title: 'acp.stands.notFound', icon: <CircleAlert size={16} className="text-critical" /> },
  sign_in_required: { title: 'acp.stands.signIn', icon: <CircleAlert size={16} className="text-caution" /> },
  check_failed: { title: 'acp.stands.failed', icon: <CircleAlert size={16} className="text-critical" /> },
  disabled: { title: 'cliState.disabled', icon: <CircleSlash size={16} /> },
}

function StateGroup({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const { name: label, state, enabled, handshake, failure } = agent
  const { update, check, refusal, checkError } = useStateCheck(agent)
  const [, setParams] = useSearchParams()
  const { data: attempt } = useAcpSignIn(agent.key)
  useNow(60_000)
  const pending = check.isPending
  const known = handshake?.agent
  // It started, then answered nothing it should, or opened nothing: that it does not start would be untrue.
  const stopped = state === 'check_failed' && failure ? failure.stage === 'session' ? 'acp.stands.mute' : failure.stage === 'initialize' ? 'acp.stands.silent' : null : null
  const checks = state !== 'disabled' && state !== 'installing' && state !== 'not_installed'
  // Asked for by the state itself, it stands beside it; once begun, or when it may only help, it has its line.
  // Whether it is begun comes after the page: its button keeps its room until then.
  const urgent = state === 'sign_in_required' && !attempt
  /** Its window is beside this page (`AgentGeneral`). */
  const signIn = () => setParams({ [SIGN_IN_PARAM]: '1' }, { replace: true })
  const goesOn = isSignInOpen(attempt)
  return (
    <SettingsGroup title={t('acp.check.title')}>
      <SettingsRow
        icon={pending ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : STANDS[state].icon}
        title={pending ? t('acp.check.pending') : t(stopped ?? STANDS[state].title, { label })}
        hint={t('acp.check.hint')}
        detail={pending ? t('acp.stands.checking') : checks || handshake ? [
          known ? `${known.title ?? known.name} ${known.version}` : null,
          handshake ? t('acp.stands.last', { when: relativeDate(handshake.at) }) : null,
        ].filter(Boolean).join(', ') || undefined : undefined}
        below={(refusal && enabled && !pending) || checkError ? <>
          {refusal && enabled && !pending ? <CheckCause check={refusal} failure={failure} standing /> : null}
          {checkError ? <RowCause live tone="critical">{checkError.message}</RowCause> : null}
        </> : undefined}
      >
        {!checks ? null : <>
          {urgent ? <Button size="sm" icon={<LogIn size={16} />} className={attempt === undefined ? 'invisible' : undefined} onClick={signIn}>{t('acp.signIn.action')}</Button> : null}
          {state === 'ready' ? <>
            <IconButton size="sm" label={t('acp.check.action')} disabled={pending} onClick={() => check.mutate()}><RefreshCw size={16} /></IconButton>
            <Link to={`${newConversationPath(null)}?agent=${agent.key}`} className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('acp.talk')}</Link>
          </> : <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={pending} onClick={() => check.mutate()}>{t('acp.check.action')}</Button>}
        </>}
      </SettingsRow>
      {enabled && !urgent && (attempt || offersSignIn(agent)) ? (
        <SettingsRow icon={<KeyRound size={16} />} title={t('acp.signIn.title')} hint={t('acp.signIn.hint')} detail={attempt ? t(signInStanding(agent, attempt)) : undefined}>
          <Button size="sm" variant={goesOn || state === 'sign_in_required' ? 'primary' : 'secondary'} onClick={signIn}>{t(goesOn ? 'acp.signIn.resume' : 'acp.signIn.action')}</Button>
        </SettingsRow>
      ) : null}
      <SettingsRow icon={<Eye size={16} />} title={t('acp.offer.title')} hint={t('acp.offer.hint')} save={update}>
        <Switch label={t('acp.offer.label', { agent: label })} checked={enabled} disabled={update.isPending} onCheckedChange={(next) => update.mutate({ enabled: next })} />
      </SettingsRow>
    </SettingsGroup>
  )
}

/** Longer, a command is read whole under its line rather than cut at its end. */
const ONE_LINE = 64

/** What a machine reads: at the end of its line while it is short, under it otherwise. */
function CodeRow({ icon, title, lines, detail }: { icon: ReactNode; title: string; lines: readonly string[]; detail?: ReactNode }) {
  const short = lines.length === 1 && lines[0]!.length <= ONE_LINE
  return (
    <ListRow icon={icon} title={title} detail={detail} value={short ? <span className="font-mono text-ink-soft" data-selectable="">{lines[0]}</span> : undefined}
      below={short ? undefined : <div className="desk-said" data-selectable="">{lines.map((line, index) => <p key={index}>{line}</p>)}</div>} />
  )
}

function LaunchGroup({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const { name, source, launch, install, resolvedPath, missingSecrets, withheldEnv } = agent
  const update = useUpdateAcpAgent(agent.key)
  const [open, setOpen] = useLaunchWindow(agent)
  const variables = Object.keys(launch.env)
  const given = install?.current
  return (
    <SettingsGroup title={t('acp.launch.title')} hint={t('acp.launch.hint')}
      action={<GroupAction variant="ghost" icon={<Pencil size={14} />} label={t('mcp.action.edit')} onClick={() => setOpen('command')} />}>
      {source === 'registry' ? <>
        {given ? <CodeRow icon={<Terminal size={16} />} title={t('acp.launch.registry')}
          lines={[[resolvedPath ?? given.command, ...given.args].join(' '), ...Object.entries(given.env).map(([name, value]) => `${name}=${value}`)]} /> : null}
        {launch.args.length > 0 ? <CodeRow icon={<Plus size={16} />} title={t('acp.launch.added')} lines={[launch.args.join(' ')]} />
          : <ListRow icon={<Plus size={16} />} title={t('acp.launch.added')} value={t('acp.launch.noArgument')} />}
      </> : (
        <CodeRow icon={<Terminal size={16} />} title={t('mcp.command.label')} lines={[[launch.command, ...launch.args].join(' ')]}
          // The program the server found under that name.
          detail={resolvedPath && resolvedPath !== launch.command ? <CutText text={resolvedPath} className="font-mono" /> : undefined} />
      )}
      <ListRow icon={<Braces size={16} />} title={t('mcp.env.label')} value={variables.length > 0 ? <CutText text={variables.join(', ')} className="font-mono text-ink-soft" /> : t('acp.launch.noVariable')}
        below={missingSecrets.length > 0 ? (
          <RowCause action={<Link to="/settings/secrets" className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('acp.launch.secrets')}</Link>}>{t('acp.launch.missing', { names: missingSecrets.join(', ') })}</RowCause>
        ) : undefined} />
      {withheldEnv.length + launch.passEnv.length > 0 ? (
        <SettingsRow icon={<Shield size={16} />} title={t('acp.withheld.title')} hint={t('acp.withheld.hint')} status={t('acp.withheld.count', { held: withheldEnv.length, given: launch.passEnv.length })}>
          <Button size="sm" variant="secondary" onClick={() => setOpen('variables')}>{t('acp.withheld.choose')}</Button>
        </SettingsRow>
      ) : null}
      <SettingsRow icon={<GitHubMark size={16} />} title={t('acp.github.title')} hint={t('acp.github.hint')} save={update}>
        <Switch label={t('acp.github.label', { agent: name })} checked={launch.githubToken} disabled={update.isPending}
          onCheckedChange={(githubToken) => update.mutate({ launch: { ...launch, githubToken } })} />
      </SettingsRow>
      {open === 'command' ? <CommandDialog agent={agent} onClose={() => setOpen(null)} /> : null}
      {open === 'variables' ? <ServerVariablesDialog agent={agent} onClose={() => setOpen(null)} /> : null}
    </SettingsGroup>
  )
}

/** What the registry installed, what is new there, and what became of the last installation. */
function VersionGroup({ agent, install: { registryId, current, previous } }: { agent: AcpAgentDto; install: AcpInstall }) {
  const t = useTranslate()
  const { key, name, enabled, installState, update } = agent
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
  const said = ({ ran, packages }: AcpInstalledVersion['scripts']) => t(ran ? 'acp.version.scripts.ran' : 'acp.version.scripts.held', { packages: packages.join(', ') })
  const causes = [
    installState.status === 'running' ? (
      <ProgressCause key="run" startedAt={installState.startedAt}>
        {t('agent.install.running', { label: name, version: installState.version })}{' '}
        {installState.stage === 'check' ? t('acp.install.checking')
          : installState.stage === 'scripts' && installState.current ? t('acp.install.scripts.running', { packages: installState.current })
            : installState.current ?? t('acp.install.starting')}
      </ProgressCause>
    ) : installState.status === 'queued' ? (
      <RowCause key="wait" live icon={<Hourglass size={14} aria-hidden="true" className="text-ink-faint" />}>{t('cliUpdates.waitingInstall')}</RowCause>
    ) : installState.status === 'failed' ? (
      <FailedInstall key="fail" {...installState} />
    ) : null,
    refresh.data?.stale ? <RowCause key="stale">{t('acp.registry.stale', { date: formatDateTime(refresh.data.fetchedAt) })}</RowCause> : null,
    ...[refresh.error, cancel.error].map((error, index) => (error ? <RowCause key={`refused-${index}`} live tone="critical">{error.message}</RowCause> : null)),
  ].filter(Boolean)
  const checking = refresh.isPending
  return (
    <SettingsGroup title={t('cliSettings.version.title')}>
      <SettingsRow icon={<Package size={16} />}
        title={<span className="tabular-nums">{current?.version ?? t('cliUpdates.missing')}</span>}
        tag={update && !busy ? <Tag tone="accent">{t('cliUpdates.available')}</Tag> : null}
        hint={t('acp.version.hint')} hintLabel={t('cliSettings.version.title')}
        detail={checking ? t('cliUpdates.checking') : update ? t('acp.version.newer', update) : current ? t('acp.version.latest') : undefined}
        below={causes.length > 0 ? causes : undefined}>
        {busy ? <Button size="sm" variant="secondary" busy={cancel.isPending} onClick={() => cancel.mutate()}>{t('common.cancel')}</Button>
          : free && action ? <>
            <IconButton size="sm" label={t('cliUpdates.check')} disabled={checking} onClick={() => refresh.mutate()}><RefreshCw size={16} className={checking ? 'motion-safe:animate-spin' : undefined} /></IconButton>
            {/* A version is as long as its author wants: it goes on below, inside the button. */}
            <Button size="wrap" variant={failed ? 'secondary' : 'primary'} icon={<Download size={16} className="shrink-0" />} onClick={() => setInstalling({})}><span className="max-w-56 wrap-anywhere whitespace-normal">{action}</span></Button>
          </> : <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={checking} onClick={() => refresh.mutate()}>{t('cliVersion.check')}</Button>}
      </SettingsRow>
      {current?.sha256 ? (
        <SettingsRow icon={<Fingerprint size={16} />} title={t('acp.version.checksum')}
          detail={current.verified || !current.consent ? t('acp.version.checksum.published') : t('acp.version.checksum.accepted', { date: formatDate(current.consent.at) })}
          below={<div className="desk-said" data-selectable="">{current.sha256}</div>} />
      ) : null}
      {current && current.scripts.packages.length > 0 ? (
        <SettingsRow icon={<FileCode size={16} />} title={t('acp.version.scripts')} hint={t('acp.version.scripts.hint')} detail={<CutText text={said(current.scripts)} />}>
          {/* The version that installs is the one of the registry: an update comes first. */}
          {free && !update && !current.scripts.ran ? <Button size="sm" variant="secondary" onClick={() => setInstalling({ scripts: current.scripts.packages })}>{t('acp.version.scripts.action')}</Button> : null}
        </SettingsRow>
      ) : null}
      {current && current.leftOut.length > 0 ? (
        <SettingsRow icon={<PackageX size={16} />} title={t('acp.version.leftOut')} hint={t('acp.version.leftOut.hint')} detail={<CutText text={current.leftOut.join(', ')} />} />
      ) : null}
      {previous ? (
        // Of the same version, one of the two ran its install scripts.
        <SettingsRow icon={<History size={16} />} title={t('acp.version.previous')} detail={previous.version === current?.version ? said(previous.scripts) : undefined} status={previous.version}
          below={rollBack.error ? <RowCause live tone="critical">{rollBack.error.message}</RowCause> : undefined}>
          {busy ? null : <Button size="sm" variant="secondary" busy={rollBack.isPending} onClick={() => rollBack.mutate()}>{t('acp.version.previous.action')}</Button>}
        </SettingsRow>
      ) : null}
      {installing ? <InstallDialog registryId={registryId} agent={agent} scripts={installing.scripts} onClose={() => setInstalling(null)} /> : null}
    </SettingsGroup>
  )
}

/** In one sentence, then as npm, uv, the agent or the server put it: in English, and redacted by the server. */
function FailedInstall({ code, error, params }: { code?: string; error: string; params?: Record<string, string | number> }) {
  const t = useTranslate()
  const cause = code ? params?.reason : error
  return <RowCause live tone="critical" output={cause ? { text: String(cause), label: t('acp.check.output') } : undefined}>{code ? translateError(code, error, params) : t('acp.install.failed')}</RowCause>
}

function RemoveGroup({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const [removing, setRemoving] = useState(false)
  return (
    <SettingsGroup>
      <SettingsRow icon={<Trash2 size={16} />} title={t('acp.remove.title')} detail={t('acp.remove.keeps')}>
        <Button size="sm" variant="danger" onClick={() => setRemoving(true)}>{t('acp.remove.action')}</Button>
      </SettingsRow>
      {removing ? <RemoveDialog agent={agent} onClose={() => setRemoving(false)} /> : null}
    </SettingsGroup>
  )
}
