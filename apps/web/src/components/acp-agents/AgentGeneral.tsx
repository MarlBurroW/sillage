import { Braces, GitBranch, KeyRound, KeySquare, Lock, MessageSquarePlus, Package, Pencil, Plus, Power, RefreshCw, Terminal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { AcpAgentDto, AcpAgentKey } from '@sillage/protocol'
import { useAcpAgents, useUpdateAcpAgent } from '../../lib/acp-agents'
import { SIGN_IN_PARAM, isSignInOpen, offersSignIn, signInStanding, useAcpSignIn } from '../../lib/acp-sign-in'
import { useCarriedState } from '../../lib/carried-state'
import { formatMoment } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog, GroupAction, SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Banner, Button, CheckBox, RowCause, Switch } from '../ui'
import { LoadError } from '../ui/Loading'
import { AgentStateBadge } from './AgentList'
import { CheckResult } from './CheckResult'
import { CommandDialog } from './CommandDialog'
import { DeskAgentGeneral } from './DeskAgent'
import { RemoveDialog } from './RemoveDialog'
import { SignInDialog } from './SignInDialog'
import { useStateCheck } from './state-check'
import { VersionSection } from './VersionSection'

/** What concerns an added agent itself: its state, what launches it, and its removal. Administrators only, like its command. */
export function AgentGeneral({ agentKey }: { agentKey: AcpAgentKey }) {
  return (
    <>
      {usePhoneLayout() ? <PhoneAgentGeneral agentKey={agentKey} /> : <DeskAgentGeneral agentKey={agentKey} />}
      <SignInWindow agentKey={agentKey} />
    </>
  )
}

/**
 * The window of the sign-in, which the address keeps open: a phone that comes back may have to load the
 * page again. Beside both layouts rather than in one of them: a window made narrower keeps what is typed in it.
 */
function SignInWindow({ agentKey }: { agentKey: AcpAgentKey }) {
  const { data } = useAcpAgents()
  const [params, setParams] = useSearchParams()
  const { data: attempt } = useAcpSignIn(agentKey)
  const agent = data?.agents.find(({ key }) => key === agentKey)
  if (!agent?.enabled || !params.has(SIGN_IN_PARAM) || attempt === undefined || (!attempt && !offersSignIn(agent))) return null
  const close = () => setParams((params) => {
    params.delete(SIGN_IN_PARAM)
    return params
  }, { replace: true })
  return <SignInDialog agent={agent} attempt={attempt} onClose={close} />
}

function PhoneAgentGeneral({ agentKey }: { agentKey: AcpAgentKey }) {
  const { data, error, refetch } = useAcpAgents()
  const agent = data?.agents.find(({ key }) => key === agentKey)
  if (!agent) return error ? <LoadError layout="page" retry={refetch} /> : null
  return (
    <div className="flex flex-col gap-4">
      {agent.install ? <VersionSection agent={agent} install={agent.install} /> : null}
      <StateGroup agent={agent} />
      <LaunchGroup agent={agent} />
      <RemoveGroup agent={agent} />
    </div>
  )
}

function StateGroup({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const { name, state, enabled, handshake, failure } = agent
  const { update, check, refusal, checkError } = useStateCheck(agent)
  const known = handshake?.agent
  const error = checkError ?? update.error
  return (
    <SettingsGroup title={t('acp.check.title')} hint={t('acp.check.hint')}
      action={state === 'disabled' || state === 'installing' || state === 'not_installed' ? undefined : <>
        {state === 'ready' ? <GroupAction variant="ghost" icon={<MessageSquarePlus size={14} />} label={t('acp.talk')} to={`/discussions/new?agent=${agent.key}`} /> : null}
        <GroupAction variant="secondary" icon={<RefreshCw size={14} />} label={t('acp.check.action')} busy={check.isPending} onClick={() => check.mutate()} />
      </>}>
      <SettingsRow
        icon={<Package size={16} />}
        title={known ? <><span className="truncate">{known.title ?? known.name} <span className="tabular-nums">{known.version}</span></span><AgentStateBadge state={state} /></> : <AgentStateBadge state={state} />}
        detail={check.isPending ? t('acp.check.pending') : handshake ? t('acp.check.last', { date: formatMoment(handshake.at) }) : null}
      />
      {refusal && enabled && !check.isPending ? <li className="px-5 py-3"><CheckResult check={refusal} failure={failure} /></li> : null}
      {enabled ? <SignInRow agent={agent} /> : null}
      <SettingsRow icon={<Power size={16} />} title={t('acp.offer.title')} hint={t('acp.offer.hint')} fit>
        <Switch label={t('acp.offer.label', { agent: name })} checked={enabled} disabled={update.isPending} onCheckedChange={(next) => update.mutate({ enabled: next })} />
      </SettingsRow>
      {error ? <li className="px-5 py-3"><Banner>{error.message}</Banner></li> : null}
    </SettingsGroup>
  )
}

function SignInRow({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const [, setParams] = useSearchParams()
  const { data: attempt } = useAcpSignIn(agent.key)
  if (!attempt && !offersSignIn(agent)) return null
  const open = isSignInOpen(attempt)
  return (
    <SettingsRow icon={<KeyRound size={16} />} title={t('acp.signIn.title')} hint={t('acp.signIn.hint')} fit
      detail={attempt ? <span className="block whitespace-normal">{t(signInStanding(agent, attempt))}</span> : null}>
      <Button size="sm" variant={open || agent.state === 'sign_in_required' ? 'primary' : 'secondary'} onClick={() => setParams({ [SIGN_IN_PARAM]: '1' }, { replace: true })}>
        {t(open ? 'acp.signIn.resume' : 'acp.signIn.action')}
      </Button>
    </SettingsRow>
  )
}

/** What is open about how an agent starts, whichever of the two pages opened it. */
export const useLaunchWindow = (agent: AcpAgentDto) => useCarriedState<'command' | 'variables' | null>(`acp.open:${agent.key}`, null)

function LaunchGroup({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const { name, source, launch, install, resolvedPath, missingSecrets, withheldEnv } = agent
  const phone = usePhoneLayout()
  const update = useUpdateAcpAgent(agent.key)
  const [open, setOpen] = useLaunchWindow(agent)
  const variables = Object.keys(launch.env)
  const given = install?.current
  return (
    <SettingsGroup title={t('acp.launch.title')} hint={t('acp.launch.hint')}
      action={<GroupAction variant="secondary" icon={<Pencil size={14} />} label={t('mcp.action.edit')} onClick={() => setOpen('command')} />}>
      {source === 'registry' ? <>
        {given ? (
          <SettingsRow icon={<Terminal size={16} />} title={t('acp.launch.registry')} detail={<span className="block font-mono break-all whitespace-normal">
            {resolvedPath ?? given.command}
            {given.args.length > 0 ? <span className="mt-0.5 block">{given.args.join(' ')}</span> : null}
            {Object.entries(given.env).map(([name, value]) => <span key={name} className="mt-0.5 block">{name}={value}</span>)}
          </span>} />
        ) : null}
        <SettingsRow icon={<Plus size={16} />} title={t('acp.launch.added')} detail={launch.args.length > 0
          ? <span className="block font-mono break-all whitespace-normal">{launch.args.join(' ')}</span> : t('acp.launch.noArgument')} />
      </> : (
        <SettingsRow icon={<Terminal size={16} />} title={t('mcp.command.label')}
          detail={<span className="block font-mono break-all whitespace-normal">
            {[launch.command, ...launch.args].join(' ')}
            {resolvedPath && resolvedPath !== launch.command ? <span className="mt-0.5 block">{resolvedPath}</span> : null}
          </span>} />
      )}
      <SettingsRow icon={<Braces size={16} />} title={t('mcp.env.label')}
        detail={<span className="block break-words whitespace-normal">
          {variables.length > 0 ? <span className="font-mono">{variables.join(', ')}</span> : t('acp.launch.noVariable')}
          {missingSecrets.length > 0 ? <span className="mt-0.5 block text-caution">{t('acp.launch.missing', { names: missingSecrets.join(', ') })}</span> : null}
        </span>} />
      {withheldEnv.length + launch.passEnv.length > 0 ? (
        <SettingsRow icon={<Lock size={16} />} title={t('acp.withheld.title')} hint={t('acp.withheld.hint')}
          detail={t('acp.withheld.count', { held: withheldEnv.length, given: launch.passEnv.length })}>
          <Button size="sm" variant="ghost" onClick={() => setOpen('variables')}>{t('acp.withheld.choose')}</Button>
        </SettingsRow>
      ) : null}
      <SettingsRow icon={phone ? <GitBranch size={16} /> : <KeySquare size={16} />} title={t('acp.github.title')} hint={t('acp.github.hint')} fit>
        <Switch label={t('acp.github.label', { agent: name })} checked={launch.githubToken} disabled={update.isPending}
          onCheckedChange={(githubToken) => update.mutate({ launch: { ...launch, githubToken } })} />
      </SettingsRow>
      {update.error ? <li className="px-5 py-3"><Banner>{update.error.message}</Banner></li> : null}
      {open === 'command' ? <CommandDialog agent={agent} onClose={() => setOpen(null)} /> : null}
      {open === 'variables' ? <ServerVariablesDialog agent={agent} onClose={() => setOpen(null)} /> : null}
    </SettingsGroup>
  )
}

/** The variables of the server the agent does not get by itself, to tick those it needs. */
export function ServerVariablesDialog({ agent, onClose }: { agent: AcpAgentDto; onClose: () => void }) {
  const t = useTranslate()
  const { launch, withheldEnv } = agent
  const phone = usePhoneLayout()
  const update = useUpdateAcpAgent(agent.key)
  const [given, setGiven] = useCarriedState(`acp.given:${agent.key}`, launch.passEnv)
  // The list as it was opened: a ticked one stays in its place. It may also be one the server no longer has.
  const [names] = useState(() => [...new Set([...withheldEnv, ...launch.passEnv])].sort())
  const give = (name: string, on: boolean) => setGiven(on ? [...given, name] : given.filter((other) => other !== name))
  return (
    <FormDialog open width={phone ? undefined : 'question'} onOpenChange={onClose} title={t('acp.withheld.dialog', { agent: agent.name })} hint={t('acp.withheld.hint')}
      submitLabel={t('common.save')} busy={update.isPending}
      onSubmit={() => update.mutate({ launch: { ...launch, passEnv: given } }, { onSuccess: onClose })}>
      <div className="flex flex-col">
        {names.map((name) => !phone ? (
          <CheckBox key={name} checked={given.includes(name)} onChange={(on) => give(name, on)} className="font-mono break-all">{name}</CheckBox>
        ) : (
          <label key={name} className="flex min-h-11 items-center gap-3 font-mono text-sm break-all">
            <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={given.includes(name)}
              onChange={(event) => give(name, event.target.checked)} />
            {name}
          </label>
        ))}
      </div>
      {!update.error ? null : phone ? <Banner>{update.error.message}</Banner> : <RowCause live tone="critical">{update.error.message}</RowCause>}
    </FormDialog>
  )
}

function RemoveGroup({ agent }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  const [removing, setRemoving] = useState(false)
  return (
    <SettingsGroup>
      <SettingsRow icon={<Trash2 size={16} />} title={t('acp.remove.title')} fit>
        <Button size="sm" variant="danger" onClick={() => setRemoving(true)}>{t('acp.remove.action')}</Button>
      </SettingsRow>
      {removing ? <RemoveDialog agent={agent} onClose={() => setRemoving(false)} /> : null}
    </SettingsGroup>
  )
}
