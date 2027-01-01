import { configAccount, type AgentKind, type MachineActivity } from '@sillage/protocol'
import { FolderTree, GitBranch, LoaderCircle, Monitor, Plus } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { agentMeta } from '../../lib/agent-identities'
import { focusComposer } from '../../lib/composer-focus'
import { relativeDate } from '../../lib/dates'
import { useFeature } from '../../lib/features'
import { lastGestureWasKey } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useMachineUsage, type useMachineDraft, type useMachineSettings, type useRemoteComposer } from '../../lib/machines'
import type { RemoteLocation } from '../../lib/remote-path'
import { usePhoneLayout } from '../../lib/viewport'
import { AccountCards, AccountChipsView, AccountGlanceView, draftAccountRows } from '../chat/AccountChoice'
import type { AgentSettings } from '../chat/agent-settings'
import { ComposerLine } from '../chat/ComposerLine'
import { ComposerBar } from '../phone/ComposerBar'
import { ChoiceRows } from '../phone/ChoiceRows'
import { DraftBar, useDraftSheets } from '../phone/DraftBar'
import { PhoneDraftBody } from '../phone/DraftScreen'
import { draftAgentPill, DraftTopic, DraftTree } from '../start/DraftChoices'
import { NewTreeForm } from '../start/NewTreeForm'
import { Pills } from '../start/Pills'
import { StartStage } from '../start/StartStage'
import { TopicChoices } from '../phone/TopicSelect'
import { NewTopicForm } from '../start/NewTopicForm'
import * as Sheet from '../ui/Sheet'
import { RemoteAgentIcon, remoteAgentLabel } from './RemoteAgent'

type Start = ReturnType<typeof useMachineDraft>
type Place = ReturnType<typeof useRemoteComposer>['place']
type AccountView = Parameters<typeof AccountCards>[0]
type Names = MachineActivity['customAgents']
const noSettings = { groups: [], summary: [], mcpPanel: null }

type CreateTree = Pick<Parameters<typeof NewTreeForm>[0], 'draftKey' | 'currentBranch' | 'createTree'>

function TreeChoices({ start, create, pick, close }: {
  start: Start
  create?: CreateTree
  pick: (id: string) => void
  close: () => void
}) {
  const t = useTranslate()
  const [adding, setAdding] = useState(false)
  if (adding && create) return <div className="flex flex-col gap-3 pb-3">
    <NewTreeForm {...create} done={close} back={() => setAdding(false)} />
  </div>
  // A slash cannot occur in a machine id.
  return <ChoiceRows label={t('worktree.select.label')} value={start.worktreeId ?? ''}
    onPick={id => id === '/new' ? setAdding(true) : pick(id)}
    choices={[{ value: '', title: t('worktree.root.label'), icon: <FolderTree size={15} />, detail: start.treeBase },
      ...(start.data?.worktrees ?? []).map(tree => ({ value: tree.id, title: tree.name, icon: <GitBranch size={15} /> })),
      ...(create ? [{ value: '/new', title: t('worktree.new'), icon: <Plus size={15} />, opens: true }] : [])]} />
}

interface DraftChoices {
  names: Names
  start: Start
  accounts: AccountView | null
  place: Place
  choose: (agent: AgentKind) => void
  trees: boolean
  create?: CreateTree
  topics: boolean
  draftKey: string
  model: AgentSettings | null
  locked: boolean
}

function PhoneChoices({ names, start, accounts, place, choose, trees, topics, model, locked, create, draftKey }: DraftChoices) {
  const t = useTranslate()
  const sheets = useDraftSheets()
  const { pick } = sheets
  const { agent, agents, data, worktreeId, topicId } = start
  const meta = agent ? agentMeta(agent, names ?? []) : undefined
  const selected = accounts && configAccount(accounts.config)
  const account = accounts?.accounts?.rows.find(row => row.value === selected)?.label
  return (
    <DraftBar sheets={sheets} settings={model ?? noSettings} usable={!locked}
      label={meta?.label ?? t('machines.cli')} short={meta?.short} account={account}
      icon={agent ? <RemoteAgentIcon agent={agent} names={names} size={15} /> : <Monitor size={15} />}
      tree={data?.worktrees.find(row => row.id === worktreeId)} topic={data?.topics.find(row => row.id === topicId)}
      agentPicker={<>
        <Sheet.Header title={t('draft.cli.legend')} />
        <Sheet.Body className="flex flex-col gap-4 px-4 pt-1">
          <ChoiceRows label={t('draft.cli.legend')} value={agent} onPick={pick(choose)}
            choices={agents.map(({ agent: option, version, lastUsed }) => ({
              value: option, title: remoteAgentLabel(option, names), icon: <RemoteAgentIcon agent={option} names={names} size={20} />,
              detail: [version ? `v${version}` : null, lastUsed ? t('draft.agent.lastUsed', { age: relativeDate(lastUsed) }) : null].filter(Boolean).join(' · '),
            }))} />
          {accounts ? <div inert={locked}><AccountCards {...accounts} onChange={pick(accounts.onChange)} /></div> : null}
        </Sheet.Body>
      </>}
      treePicker={trees ? (
        <TreeChoices start={start} create={create} pick={pick(value => place({ worktreeId: value || null }))} close={sheets.close} />
      ) : null}
      topicPicker={topics ? (
        <TopicChoices draftKey={draftKey} topics={data?.topics ?? []} value={topicId}
          create={start.createTopic} onChange={pick(value => place({ topicId: value }))} />
      ) : null} />
  )
}

interface DraftProps {
  location: RemoteLocation
  project: string
  device: string
  names: Names
  start: Start
  place: Place
  choose: (agent: AgentKind) => void
  model: AgentSettings | null
  settings: ReturnType<typeof useMachineSettings>
  busy: boolean
  blocked: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
  notice: ReactNode
  tray: ReactNode
  insert: (fold: { mic: boolean }) => ReactNode
  voice: { dictating: boolean; mic: ReactNode; strip: ReactNode; departing: boolean }
  frame: RefObject<HTMLDivElement | null>
  micAtEnd?: string
  block: boolean
  escape: (event: KeyboardEvent) => void
  field: ReactNode
  submit: () => void
}

export function useRemoteAccounts(location: RemoteLocation, agent: AgentKind | null, settings: ReturnType<typeof useMachineSettings>) {
  const t = useTranslate()
  const usageOf = useMachineUsage(location, agent, settings.data)
  const { config } = settings
  return agent && config && settings.data && !settings.stale ? {
    config, onChange: settings.change,
    accounts: draftAccountRows(config, settings.data.accounts.map(row => ({ ...row, kind: row.quota === null ? 'apiKey' : 'plan' })),
      t('composer.account.cli'), usageOf, t),
  } : null
}

/** The host supplies data and capabilities. The screen only presents them, without looking up
 * a local project, agent account, worktree or model by a remote identifier. */
export function RemoteDraft({ location, project, device, names, start, place, choose, model, settings,
  busy, blocked, inputRef, notice, field, tray, insert, voice, frame, micAtEnd, block, escape, submit }: DraftProps) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const showTrees = useFeature('worktrees')
  const { data, agents, agent, worktreeId, topicId } = start
  const accounts = useRemoteAccounts(location, data ? agent : null, settings)
  const locked = busy || settings.disabled
  const branch = start.treeBase
  const create: CreateTree | undefined = showTrees && branch ? {
    draftKey: location.space, currentBranch: branch,
    createTree: async (name, baseRef) => {
      const id = await start.createTree({ name, baseRef: baseRef || branch })
      place({ worktreeId: id })
    },
  } : undefined
  const trees = !!create || !!data?.worktrees.length && (showTrees || !!worktreeId)
  const topics = !!start.createTopic || !!data?.topics.length
  const loading = start.loading || settings.fetching
  const reading = loading ? <LoaderCircle size={16} className="shrink-0 animate-spin text-ink-soft" aria-label={t('machines.readSettings')} /> : null
  useEffect(() => {
    const at = document.activeElement
    if (phone || (lastGestureWasKey() && at && at !== document.body && !at.matches('main'))) return
    focusComposer(inputRef.current)
  }, [phone, inputRef])

  if (phone) return <PhoneDraftBody
    label={agent ? remoteAgentLabel(agent, names) : t('machines.cli')} place={project}
    mark={agent ? <RemoteAgentIcon agent={agent} names={names} size={52} /> : <Monitor size={52} />}
    usage={accounts ? <AccountGlanceView {...accounts} disabled={busy} /> : null} notice={notice}
    chips={<div data-remote-settings="" inert={busy || start.loading}>
      <PhoneChoices draftKey={location.space} {...{ names, start, accounts, place, choose, trees, topics, model, locked, create }} />
    </div>}>
    <form data-remote-composer="" onKeyDown={escape} onSubmit={event => { event.preventDefault(); submit() }}>
      {tray}
      <div ref={frame} className="sg-composer-frame relative composer-phone" data-form={block ? 'block' : 'pill'} data-mic={micAtEnd}>
        <i aria-hidden className="composer-ground" />
        <div className="composer-field">{field}</div>
        <ComposerBar {...voice} insert={insert({ mic: false })} settings={reading} block={block} running={false} turn={null}
          canStop={false} canSend={!blocked} onStop={() => {}} talk={null} sendLabel={t('machines.start')} />
      </div>
    </form>
  </PhoneDraftBody>

  return <StartStage question={location.projectId ? t('start.question.project', { project }) : t('start.question.discussion')}
    choices={agents.length ? <div inert={busy}>
      <Pills label={t('draft.cli.legend')} data-start-agents="" value={agent} onChange={choose}
        pills={agents.map(({ agent: kind, version, lastUsed }) => draftAgentPill(t, {
          agent: kind, meta: agentMeta(kind, names ?? []), version, last: lastUsed,
          mark: <RemoteAgentIcon agent={kind} names={names} color="currentColor" size={16} />,
        }))} />
    </div> : null}
    under={<>
      <div className="start-accounts-room" inert={busy}>{accounts ? <AccountChipsView {...accounts} /> : null}</div>
      {notice}
    </>}>
    <form data-remote-composer="" onKeyDown={escape} className="flex min-w-0 flex-col" onSubmit={event => { event.preventDefault(); submit() }}>
      <div className="sg-composer-frame composer-frame relative" data-remote-settings={model ? '' : undefined}>
        {tray}
        <div className="relative">{field}</div>
        <ComposerLine insert={insert} settings={{
          groups: model?.groups ?? [], summary: model?.summary ?? [], mcp: model?.mcpPanel,
          narrow: false, pinned: ['budget'], disabled: busy || !!settings.error, saving: locked, inputRef,
        }} running={false} canStop={false} canSend={!blocked} {...voice} sendLabel={t('machines.start')}
          voice={null} plain={false} />
      </div>
    </form>
    <div className="start-row" data-start-row="" inert={busy}>
      {trees ? <DraftTree worktrees={data?.worktrees} treeId={worktreeId} currentBranch={start.treeBase}
        onChange={value => place({ worktreeId: value })}
        create={create ? { label: t('worktree.new'), title: t('start.tree.new'), form: done => <NewTreeForm {...create} done={done} /> } : undefined} /> : null}
      {topics ? <DraftTopic topics={data?.topics ?? []} topicId={topicId} onChange={value => place({ topicId: value })}
        create={start.createTopic ? { label: t('shell.topics.newFor'), title: t('start.topic.new'), form: done =>
          <NewTopicForm draftKey={location.space} create={start.createTopic!} onDone={id => { place({ topicId: id }); done() }} /> } : undefined} /> : null}
      <div className="start-row-ends min-w-0 max-w-[50%] px-1 text-xs text-ink-soft">
        {reading}<Monitor size={14} className="shrink-0" aria-hidden /><span className="truncate" title={device}>{device}</span>
      </div>
    </div>
  </StartStage>
}
