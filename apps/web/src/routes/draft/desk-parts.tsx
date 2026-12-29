import { CircleOff, Download, EyeOff, Folder, FolderGit2, FolderTree, History, Info, Loader2, LogIn, SquareKanban, X } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, type To } from 'react-router-dom'
import { cardBranchName, cliSettingsPath, type AgentAvailabilityDto, type AgentKind, type CardDto } from '@sillage/protocol'
import { AgentIcon } from '../../components/AgentIcon'
import { useInstallWords } from '../../components/AgentInstallProgress'
import { useModelCatalog } from '../../components/chat/agent-settings'
import { Pills, type Pill } from '../../components/start/Pills'
import { QuietChoice, QuietKey } from '../../components/start/QuietChoice'
import { StartNote } from '../../components/start/StartStage'
import { TopicMark } from '../../components/TopicMark'
import { Banner, Button, Field, IconButton, InfoHint, Popover, PopoverHead, StripSearch, Tooltip, buttonClass } from '../../components/ui'
import { signInPath } from '../../lib/acp-sign-in'
import { agentLabel, agentMeta } from '../../lib/agent-identities'
import { availabilityOf, checkWarning, unavailableReason, useAgentInstall, versionMismatch } from '../../lib/agents'
import { cardHref } from '../../lib/card-refs'
import { formatMoment, relativeDate } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useKeptText } from '../../lib/kept-text'
import { useRovingFocus } from '../../lib/roving-focus'
import { useCurrentUser } from '../../lib/session'
import { useCreateTopic } from '../../lib/topics'
import { hasWords, typedWords } from '../../lib/typed-words'
import { useReachable } from '../../lib/use-reachable'
import type { Draft } from './use-draft'

/** What an agent's pill says of it before it is chosen. */
function useAgentPill({ availability, lastUsed }: Pick<Draft, 'availability' | 'lastUsed'>) {
  const t = useTranslate()
  return (agent: AgentKind): Pill<AgentKind> => {
    const meta = agentMeta(agent)
    const entry = availabilityOf(availability?.agents, agent)
    // Unavailable only once the server says so: a mark while probing would flash at every opening.
    const unavailable = unavailableReason(entry)
    const last = lastUsed[agent]
    const doubt = versionMismatch(entry) ?? checkWarning(entry)
    return {
      value: agent,
      label: meta.short ?? meta.label,
      mark: <AgentIcon agent={agent} size={16} color="currentColor" />,
      tone: meta.brand ?? 'var(--sg-ink)',
      needs: needsOf(entry, t),
      doubt: doubt !== null,
      facts: [
        [meta.short ? meta.label : null, meta.vendor].filter(Boolean).join(', '),
        unavailable ?? meta.blurb,
        entry?.version ? t('draft.agent.version', { version: entry.version }) : null,
        doubt,
        unavailable ? null : last ? t('draft.agent.lastUsed', { age: relativeDate(last) }) : t('draft.agent.neverUsed'),
      ],
    }
  }
}

function needsOf(entry: AgentAvailabilityDto | undefined, t: ReturnType<typeof useTranslate>): Pill<AgentKind>['needs'] {
  if (entry?.custom?.state === 'sign_in_required') return { icon: <LogIn size={14} />, say: t('start.agent.toSignIn') }
  if (!entry || entry.installed) return undefined
  return entry.reason === 'not_on_path' && !entry.custom
    ? { icon: <Download size={14} />, say: t('start.agent.toInstall') }
    : { icon: <CircleOff size={14} />, say: t('start.agent.off') }
}

export function AgentPills({ draft }: { draft: Pick<Draft, 'agents' | 'agent' | 'setAgent' | 'availability' | 'lastUsed'> }) {
  const t = useTranslate()
  const pill = useAgentPill(draft)
  return <Pills label={t('draft.cli.legend')} pills={draft.agents.map(pill)} value={draft.agent} onChange={draft.setAgent} data-start-agents="" />
}

/** The same choice where the pills are something else: the first of the quiet row. */
export function AgentKey({ draft }: { draft: Draft }) {
  const t = useTranslate()
  const pill = useAgentPill(draft)
  const options = draft.agents.map((agent) => {
    const { needs, doubt, facts } = pill(agent)
    return { value: agent, label: agentLabel(agent), icon: <AgentIcon agent={agent} size={16} />, hint: needs?.say ?? (doubt ? facts?.[3] ?? undefined : undefined) }
  })
  return (
    <QuietChoice data-agent-key="" label={t('draft.cli.legend')} icon={<AgentIcon agent={draft.agent} size={14} />} text={agentLabel(draft.agent)}
      value={draft.agent} options={options} onPick={(agent) => draft.setAgent(agent as AgentKind)} />
  )
}

/**
 * What keeps the agent from starting, in the place of the choices it makes useless: the sentence and
 * the key that repairs it. Null when nothing is in the way.
 */
export function useTrouble(draft: Draft): ReactNode {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { agent, entry, blocked, warning } = draft
  const label = agentLabel(agent)
  const install = useAgentInstall(entry, label)
  if (entry?.custom?.state === 'sign_in_required') return (
    // Whoever cannot sign it in is told who can.
    <Trouble words={user?.isAdmin ? t('start.agent.signedOut', { agent: label }) : warning ?? ''}>
      {user?.isAdmin ? <LowLink to={signInPath(agent)} icon={<LogIn size={14} />}>{t('acp.signIn.action')}</LowLink> : null}
    </Trouble>
  )
  if (blocked === null) return null
  if (install.progress) return <Installing words={t('agent.install.running', { label, version: entry?.preferredVersion ?? '' })} progress={install.progress} />
  if (install.offered && entry) {
    const missing = draft.missing.find((one) => one.agent === agent)
    return (
      <Trouble words={install.status}>
        {missing ? <Button size="low" variant="ghost" icon={<EyeOff size={14} />} onClick={() => draft.hideAgent(missing.agent)}>{t('agent.install.dismiss')}</Button> : null}
        <Button size="low" variant="secondary" icon={<Download size={14} />} busy={install.busy} onClick={install.start}>{install.failed ? install.action : t('start.agent.install', { agent: label })}</Button>
      </Trouble>
    )
  }
  return (
    <Trouble words={blocked}>
      {user?.isAdmin && entry ? <LowLink to={cliSettingsPath(agent)}>{t('cliUpdates.manage')}</LowLink> : null}
    </Trouble>
  )
}

/** How long it has been and what came in, since nothing says how much is left. */
function Installing({ words, progress }: { words: string; progress: Parameters<typeof useInstallWords>[0] }) {
  const t = useTranslate()
  const { duration, file, files } = useInstallWords(progress)
  return <>
    <Trouble busy words={words} />
    {/* Out of the sentence that is read aloud: it changes every second. */}
    <div className="start-row-ends start-said tabular-nums" data-start-install="">
      <span className="truncate">{[file, files].filter(Boolean).join(', ')}</span>
      <span className="shrink-0">{duration}</span>
      <InfoHint label={words}>{t('agent.install.progress.hint')}</InfoHint>
    </div>
  </>
}

/** What repairs it, on another page. */
function LowLink({ to, icon, children }: { to: To; icon?: ReactNode; children: ReactNode }) {
  return <Link to={to} className={buttonClass({ variant: 'secondary', size: 'low', className: 'shrink-0' })}>{icon}{children}</Link>
}

function Trouble({ words, busy = false, children }: { words: string; busy?: boolean; children?: ReactNode }) {
  return <>
    <p role="status" data-start-trouble="" className="start-said">
      {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : null}
      <span>{words}</span>
    </p>
    {children ? <div className="start-row-ends start-row-acts">{children}</div> : null}
  </>
}

const ROOT = '__root__'
const PLANNED = '__planned__'
const NONE = '__none__'

/** Where the agent will work: the project's directory, a worktree, or one made with the first message. */
export function TreeChoice({ draft }: { draft: Draft }) {
  const t = useTranslate()
  const { tree, worktrees, currentBranch, setTree } = draft
  if (!draft.treesOffered) return null
  const planned = tree.kind === 'new' ? tree : null
  const chosen = tree.kind === 'tree' ? worktrees?.find((one) => one.id === tree.id) : undefined
  const options = [
    { value: ROOT, label: t('worktree.root.label'), icon: <FolderTree size={16} />, hint: currentBranch ?? undefined },
    ...(planned ? [{ value: PLANNED, label: planned.name, icon: <FolderGit2 size={16} />, hint: t('start.tree.atSend') }] : []),
    ...(worktrees ?? []).map((one) => ({ value: one.id, label: one.name, icon: <FolderGit2 size={16} />, hint: one.git?.isDirty ? t('start.tree.dirty') : undefined })),
  ]
  return (
    <QuietChoice
      data-start-tree=""
      label={t('worktree.select.label')}
      icon={tree.kind === 'root' ? <FolderTree size={14} /> : <FolderGit2 size={14} />}
      text={planned?.name ?? chosen?.name ?? t(tree.kind === 'tree' ? 'worktree.label' : 'worktree.root.label')}
      detail={planned ? t('start.tree.atSend') : tree.kind === 'root' ? currentBranch : undefined}
      value={planned ? PLANNED : tree.kind === 'tree' ? tree.id : ROOT}
      options={options}
      onPick={(next) => {
        if (next === ROOT) setTree({ kind: 'root' })
        else if (next !== PLANNED) setTree({ kind: 'tree', id: next })
      }}
      create={{ label: t('worktree.new'), title: t('start.tree.new'), form: (done) => <NewTreeForm draft={draft} done={done} /> }}
    />
  )
}

/** Made at once, unlike the one a card proposes: a name or a branch Git refuses is said here. */
function NewTreeForm({ draft: { key, tree, card, currentBranch, createTree }, done }: { draft: Draft; done: () => void }) {
  const t = useTranslate()
  const [name, setName, forgetName] = useKeptText(`tree:${key}`, tree.kind === 'new' ? tree.name : card ? cardBranchName(card.number, card.title) : '')
  const [baseRef, setBaseRef, forgetBase] = useKeptText(`tree-base:${key}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    createTree(name.trim(), baseRef.trim()).then(() => {
      forgetName()
      forgetBase()
      done()
    }, (failure: unknown) => {
      setBusy(false)
      setError(failure instanceof Error ? failure.message : String(failure))
    })
  }
  return (
    <form className="contents" onSubmit={(event) => { event.preventDefault(); create() }}>
      <Field label={t('worktree.branch.label')} kind="code" value={name} autoFocus onChange={(event) => setName(event.target.value)}
        placeholder={t('worktree.branch.placeholder')} hint={t('worktree.branch.hint')} className="font-mono" />
      <Field label={t('worktree.branch.from')} kind="code" value={baseRef} onChange={(event) => setBaseRef(event.target.value)}
        placeholder={currentBranch ?? 'HEAD'} className="font-mono" />
      {error ? <Banner>{error}</Banner> : null}
      <div className="flex justify-end"><Button type="submit" size="sm" disabled={!name.trim()} busy={busy}>{t('worktree.create.action')}</Button></div>
    </form>
  )
}

export function TopicChoice({ draft: { projectId, topics, topicId, setTopic } }: { draft: Draft }) {
  const t = useTranslate()
  if (!projectId) return null
  const topic = topics.find((one) => one.id === topicId)
  const mark = (one: typeof topic) => one ? <TopicMark topic={one} /> : <Folder size={16} />
  return (
    <QuietChoice
      data-start-topic=""
      label={t('draft.topic')}
      icon={topic ? <TopicMark topic={topic} /> : <Folder size={14} />}
      text={topic?.name ?? t('shell.topics.none')}
      value={topicId ?? NONE}
      options={[{ value: NONE, label: t('shell.topics.none'), icon: mark(undefined) }, ...topics.map((one) => ({ value: one.id, label: one.name, icon: mark(one) }))]}
      onPick={(next) => setTopic(next === NONE ? null : next)}
      create={{ label: t('shell.topics.newFor'), title: t('start.topic.new'), form: (done) => <NewTopicForm projectId={projectId} onDone={(id) => { setTopic(id); done() }} /> }}
    />
  )
}

function NewTopicForm({ projectId, onDone }: { projectId: string; onDone: (id: string) => void }) {
  const t = useTranslate()
  const create = useCreateTopic(projectId)
  const [name, setName, forget] = useKeptText(`topic:${projectId}`)
  return (
    <form className="contents" onSubmit={(event) => {
      event.preventDefault()
      if (name.trim() && !create.isPending) create.mutate({ name }, { onSuccess: (topic) => { forget(); onDone(topic.id) } })
    }}>
      <Field label={t('draft.topic.name')} value={name} autoFocus onChange={(event) => setName(event.target.value)} />
      {create.isError ? <Banner>{create.error.message}</Banner> : null}
      <div className="flex justify-end"><Button type="submit" size="sm" disabled={!name.trim()} busy={create.isPending}>{t('draft.topic.create')}</Button></div>
    </form>
  )
}

/** Past this many, they are searched. */
const SEARCHED_FROM = 7

/**
 * The sessions started with the CLI in this directory, to go on with one here. Import copies nothing:
 * the same session remains resumable with `claude --resume`.
 */
export function ResumeSession({ draft: { sessions, agent } }: { draft: Draft }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const list = useRovingFocus({ items: 'button' })
  const shown = useMemo(() => {
    const wanted = typedWords(query)
    return sessions.list.filter((one) => hasWords(wanted, one.title, one.firstPrompt, one.gitBranch))
  }, [sessions.list, query])
  if (sessions.list.length === 0) return null
  const label = t('draft.cliSessions.pick', { label: agentLabel(agent) })
  const change = (next: boolean) => { setOpen(next); if (!next) setQuery('') }
  return (
    <Popover open={open} onOpenChange={change} label={label} side="bottom" align="end" className="start-pop"
      trigger={<QuietKey className="start-resume" data-start-resume="" label={label} icon={<History size={14} />} text={t('start.resume')} open={open} />}>
      <div ref={panel} className="start-resume-panel">
        <PopoverHead title={label}><InfoHint label={label}>{t('draft.cliSessions.description')}</InfoHint></PopoverHead>
        {sessions.list.length >= SEARCHED_FROM ? (
          <div className="start-pop-search" onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            giveFocus(panel.current?.querySelector<HTMLElement>('.start-option'))
          }}><StripSearch label={t('shell.search')} value={query} onChange={setQuery} /></div>
        ) : null}
        <div ref={list} className="start-options start-sessions">
          {shown.map((session) => (
            <button key={session.sessionId} type="button" disabled={sessions.opening} onClick={() => sessions.open(session.sessionId)} className="start-option">
              <span className="start-option-words">
                <span className="start-option-name">{session.title}</span>
                {session.firstPrompt && session.firstPrompt !== session.title ? <span className="start-option-hint">{session.firstPrompt}</span> : null}
              </span>
              <span className="start-option-when">
                {/* An added agent may not tell the date. */}
                {session.lastModified > 0 ? <time dateTime={new Date(session.lastModified).toISOString()}>{formatMoment(session.lastModified)}</time> : null}
                {session.gitBranch ? <span>{session.gitBranch}</span> : null}
              </span>
            </button>
          ))}
          {shown.length === 0 ? <p className="start-pop-none">{t('desk.state.noMatch', { text: query.trim() })}</p> : null}
        </div>
        {sessions.failed ? <div className="px-3 pb-3"><Banner>{sessions.failed}</Banner></div> : null}
      </div>
    </Popover>
  )
}

/** The card the message is about, first in the field: it stands for the sentence the agent receives. */
export function CardTray({ card, projectId, onDetach }: { card: CardDto; projectId: string; onDetach: () => void }) {
  const t = useTranslate()
  return (
    <div className="start-trays">
      <div className="start-tray" data-start-card="">
        <Tooltip label={t('start.card.open')}>
          <Link to={cardHref(projectId, card.number)}><SquareKanban size={14} aria-hidden="true" /><b>#{card.number}</b><span className="truncate">{card.title}</span></Link>
        </Tooltip>
        <IconButton size="sm" label={t('draft.card.detach')} onClick={onDetach}><X size={14} /></IconButton>
      </div>
    </div>
  )
}

/** Sentences that may appear, under everything else: they push nothing. */
export function DraftNotes({ draft }: { draft: Draft }) {
  const t = useTranslate()
  const { agent, entry, simple, versionNotice, warning, hidden, revealAgents, commandsUnread, sessions } = draft
  const { data: user } = useCurrentUser()
  const signedOut = entry?.custom?.state === 'sign_in_required'
  const models = useModelCatalog({ config: draft.config, probeModels: draft.usable })
  const reachable = useReachable()
  return (
    <div className="start-notes">
      {warning && !signedOut ? <StartNote role="status" caution action={user?.isAdmin ? <LowLink to={cliSettingsPath(agent)}>{t('acp.error.cause')}</LowLink> : null}>{warning}</StartNote> : null}
      {simple ? null : <>
        {versionNotice ? <StartNote caution>{versionNotice} <Link to={cliSettingsPath(agent)}>{t('cliUpdates.manage')}</Link></StartNote> : null}
        {models.error && reachable ? (
          <StartNote caution role="status" action={<Button size="low" variant="secondary" busy={models.refreshing} onClick={models.refresh}>{t('composer.settings.retry')}</Button>}>{t('composer.catalog.unavailable')}</StartNote>
        ) : null}
        {commandsUnread ? <StartNote icon={<Info aria-hidden="true" />}>{t('draft.commands.unavailable')}</StartNote> : null}
        {sessions.unread ? <StartNote icon={<Info aria-hidden="true" />}>{sessions.unread}</StartNote> : null}
        {hidden.length > 0 ? (
          <StartNote icon={<EyeOff aria-hidden="true" />}>
            {t('agent.install.hidden', { labels: hidden.map((one) => agentLabel(one.agent)).join(', ') })}{' '}
            <button type="button" className="start-link" onClick={revealAgents}>{t('agent.install.reveal')}</button>
          </StartNote>
        ) : null}
      </>}
    </div>
  )
}

/** The ways to a project, for whoever has none yet. */
export function StartDoors({ doors }: { doors: { mode: string; icon: ReactNode; title: string; detail: string }[] }) {
  const t = useTranslate()
  const navigate = useNavigate()
  return (
    <section className="start-doors" data-start-doors="">
      <h3>{t('start.doors')}</h3>
      <div>
        {doors.map(({ mode, icon, title, detail }) => (
          <button key={mode} type="button" className="start-door" onClick={() => void navigate(`/projects/new?mode=${mode}`)}>
            {icon}
            <span className="start-door-words"><b>{title}</b><small>{detail}</small></span>
          </button>
        ))}
      </div>
    </section>
  )
}
