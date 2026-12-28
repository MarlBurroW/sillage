import { ShowOnDiskButton } from './NativeFiles'
import { conversationPath, worktreeDisplayState } from '@sillage/protocol'
import { BrushCleaning, FileCheck, FileX, GitPullRequest, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { ConversationDto, WorktreeStatusDto } from '@sillage/protocol'
import { AgentIcon } from './AgentIcon'
import { SignalDot } from './chat/Signals'
import { Button, Card, Hint, IconButton, InfoHint, Segmented, cx } from './ui'
import { Tooltip } from './ui/Tooltip'
import { WorktreeBulkCleanupDialog } from './WorktreeBulkCleanupDialog'
import { WorktreeCleanupDialog } from './WorktreeCleanupDialog'
import { WorktreeLeftoversDialog } from './WorktreeLeftoversDialog'
import { WorktreePullRequest } from './WorktreePullRequest'
import { WorktreeStateIcon, WorktreeStateLine } from './WorktreeTag'
import { useConversations } from '../lib/conversations'
import { useLiveStatus } from '../lib/conversation-status'
import { compactRelativeDate, relativeDate } from '../lib/dates'
import { translate, useTranslate } from '../lib/i18n'
import { buildSidebarSignals, presentSignal } from '../lib/signals'
import { isBulkCleanable, useForgetKeptFiles, useWorktreeStatuses, worktreeCounts, worktreeGroup, type WorktreeGroup } from '../lib/worktrees'

/** Branch, session, changes, activity, actions; one line each from `sm` up, two lines on a phone. Every row is its own grid, so only the text columns may flex: an `auto` column would size per row and break the alignment with the header. */
const GRID = 'grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 sm:grid-cols-[1.25rem_minmax(0,1.3fr)_minmax(0,1.3fr)_6.5rem_3.5rem_7.5rem]'

/**
 * Project worktrees known to Git or Sillage as a table in two tabs: trees still at work, and done
 * trees that can be cleaned. A row keeps to what tells trees apart (state icon, branch, latest
 * session, divergence, age); everything else (state name, full counts, PR, folder, every session)
 * sits behind the branch name, as a tooltip or a tapped panel. Cleaning is a labelled action only
 * where it loses nothing, an icon elsewhere, behind the detailed confirmation either way. Cleaning
 * and keeping files belong to the project owner (the server refuses members), so a member reads
 * the table without them.
 */
export function WorktreeBoard({ projectId, isRepository, canClean, showEmpty = false }: { projectId: string; isRepository: boolean; canClean: boolean; showEmpty?: boolean }) {
  const t = useTranslate()
  const { data } = useWorktreeStatuses(isRepository ? projectId : undefined)
  const { data: conversations } = useConversations(isRepository ? projectId : undefined)
  const byId = useMemo(() => new Map((conversations ?? []).map((c) => [c.id, c])), [conversations])
  const [bulk, setBulk] = useState(false)
  const [chosen, setChosen] = useState<WorktreeGroup | null>(null)

  if (!isRepository || !data || (data.worktrees.length === 0 && !showEmpty)) return null

  const base = data.base
  const counts = worktreeCounts(data)
  // Opens on the work in progress, or on what is left to clean when nothing is.
  const tab = chosen ?? (counts.active === 0 && counts.done > 0 ? 'done' : 'active')
  const shown = data.worktrees.filter((tree) => worktreeGroup(tree) === tab)
  const cleanable = data.worktrees.filter(isBulkCleanable).length
  const tabs = {
    active: t('worktrees.tabs.active', { count: counts.active }),
    done: t('worktrees.tabs.done', { count: counts.done }),
  }
  return (
    <Card>
      <div id="worktrees" className="scroll-mt-4" />
      {/* The project page's tab already names the view: the heading is for assistive technology. */}
      <h2 className="sr-only">{t('worktrees.board.title')}</h2>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Segmented
          label={t('worktrees.tabs.label')}
          value={tab}
          onChange={setChosen}
          options={[
            { value: 'active', label: tabs.active, text: tabs.active },
            { value: 'done', label: tabs.done, text: tabs.done },
          ]}
        />
        <InfoHint label={t('worktrees.board.hintLabel')}>
          {base ? t('worktrees.board.hint', { base }) : t('worktrees.board.hintNoBase')}
        </InfoHint>
        <span className="flex-1" />
        {/* Two or more: a single tree keeps its own detailed confirmation. */}
        {canClean && tab === 'done' && cleanable > 1 ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<BrushCleaning size={15} />}
            aria-label={t('worktrees.bulk.action', { count: cleanable })}
            title={t('worktrees.bulk.actionHint')}
            onClick={() => setBulk(true)}
          >
            <span className="max-sm:hidden">{t('worktrees.bulk.action', { count: cleanable })}</span>
            <span className="sm:hidden">{cleanable}</span>
          </Button>
        ) : null}
      </div>
      {bulk ? (
        <WorktreeBulkCleanupDialog projectId={projectId} trees={data.worktrees} base={base} byId={byId} onClose={() => setBulk(false)} />
      ) : null}
      {!data.fresh ? <p className="px-4 pt-2 text-xs text-ink-faint">{t('worktrees.board.refreshing')}</p> : null}
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-faint">
          {t(data.worktrees.length === 0 ? 'project.worktrees.empty' : tab === 'active' ? 'worktrees.board.emptyActive' : 'worktrees.board.emptyDone')}
        </p>
      ) : (
        <div>
          <div aria-hidden className={cx(GRID, 'hidden border-b border-line px-4 py-2 text-[0.6875rem] font-medium tracking-wide text-ink-faint uppercase sm:grid')}>
            <span />
            <span>{t('worktrees.columns.branch')}</span>
            <span>{t('worktrees.columns.session')}</span>
            <span>{t('worktrees.columns.changes')}</span>
            <span>{t('worktrees.columns.activity')}</span>
            <span />
          </div>
          <ul className="divide-y divide-line">
            {shown.map((tree) => (
              <WorktreeRow key={tree.path} projectId={projectId} tree={tree} base={base} byId={byId} canClean={canClean} />
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

type Linked = WorktreeStatusDto['conversations'][number] & { conversation: ConversationDto }

function WorktreeRow({ projectId, tree, base, byId, canClean }: { projectId: string; tree: WorktreeStatusDto; base: string | null; byId: Map<string, ConversationDto>; canClean: boolean }) {
  const t = useTranslate()
  const linked: Linked[] = tree.conversations
    .map((entry) => ({ ...entry, conversation: byId.get(entry.id) }))
    .filter((entry): entry is typeof entry & Linked => entry.conversation !== undefined)
    // Most recently active first because they best indicate work progress.
    .sort((a, b) => b.conversation.updatedAt - a.conversation.updatedAt)
  const shown = worktreeDisplayState(tree)
  const state = t(`worktrees.state.${shown}`)

  return (
    <li className={cx(GRID, 'px-4 py-2 max-sm:gap-y-0.5')} data-worktree-row={tree.name}>
      <Tooltip label={state}>
        <span className="flex max-sm:row-span-2 max-sm:self-start max-sm:pt-0.5">
          <WorktreeStateIcon state={shown} />
          <span className="sr-only">{state}</span>
        </span>
      </Tooltip>
      <span className="flex min-w-0 items-center gap-2">
        <Hint label={t('worktrees.details', { name: tree.name })} content={<WorktreeDetails tree={tree} base={base} linked={linked} />}>
          <button type="button" data-worktree-name={tree.name} className="min-w-0 truncate text-left font-mono text-sm text-ink">
            {tree.name}
          </button>
        </Hint>
        <ShowOnDiskButton path={tree.path} disabled={tree.state === 'missing'} />
        <PullLink tree={tree} />
      </span>
      {/* Phone: the three facts share one line under the branch. */}
      <span className="col-start-2 row-start-2 flex min-w-0 items-center gap-2 text-xs text-ink-faint sm:hidden">
        <LatestSession linked={linked} />
        <Divergence tree={tree} base={base} />
        <Age tree={tree} />
      </span>
      <LatestSession linked={linked} className="max-sm:hidden" empty />
      <span className="text-xs text-ink-soft max-sm:hidden"><Divergence tree={tree} base={base} empty /></span>
      <span className="text-xs text-ink-faint max-sm:hidden"><Age tree={tree} /></span>
      <span className="max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1">
        {canClean ? <RowActions projectId={projectId} tree={tree} base={base} /> : null}
      </span>
    </li>
  )
}

/** Everything the row leaves out, in words. */
function WorktreeDetails({ tree, base, linked }: { tree: WorktreeStatusDto; base: string | null; linked: Linked[] }) {
  const t = useTranslate()
  const facts: string[] = []
  if (tree.modified > 0) facts.push(plural('worktrees.modified', tree.modified))
  if (tree.untracked > 0) facts.push(plural('worktrees.untracked', tree.untracked))
  if (tree.ahead > 0) facts.push(plural('worktrees.ahead', tree.ahead))
  if (tree.behind > 0) facts.push(plural('worktrees.behind', tree.behind))
  if (tree.kept > 0) facts.push(plural('worktrees.kept', tree.kept))
  const when = tree.lastEditAt
    ? t('worktrees.lastEdit', { when: relativeDate(tree.lastEditAt) })
    : tree.lastCommitAt ? t('worktrees.lastCommit', { when: relativeDate(tree.lastCommitAt) }) : null
  return (
    <span className="flex flex-col gap-1">
      <WorktreeStateLine tree={tree} />
      {facts.length > 0 ? <span className="text-ink-soft">{facts.join(' · ')}</span> : null}
      {when ? <span className="text-ink-soft">{when}</span> : null}
      {tree.conflicts && base ? <span className="text-critical">{t('worktrees.conflicts', { base })}</span> : null}
      <WorktreePullRequest pull={tree.pullRequest} />
      <span className="break-all font-mono text-ink-faint">{tree.path}</span>
      {tree.external ? <span className="text-ink-faint">{t('worktrees.external')}</span> : null}
      {linked.map((entry) => (
        <span key={entry.id} className="flex min-w-0 items-center gap-1.5">
          <AgentIcon agent={entry.conversation.agent} size={12} />
          <Link to={conversationPath(entry.conversation)} className="min-w-0 truncate text-ink-soft hover:underline">{entry.conversation.title}</Link>
          <span className="shrink-0 text-ink-faint">· {t(`worktrees.link.${entry.link}`)}</span>
          {entry.conversation.card ? (
            <Link to={`/p/${entry.conversation.projectId}/board?carte=${entry.conversation.card.number}`} className="shrink-0 text-accent hover:underline">
              {t('worktrees.card', { number: entry.conversation.card.number })}
            </Link>
          ) : null}
        </span>
      ))}
    </span>
  )
}

/** The session that worked there last, with its live signal; the others behind "+N". */
function LatestSession({ linked, className, empty = false }: { linked: Linked[]; className?: string; empty?: boolean }) {
  const first = linked[0]
  const status = useLiveStatus(first?.conversation.id ?? '') ?? first?.conversation.status
  if (!first) return empty ? <span className={cx('text-xs text-ink-faint', className)}>—</span> : null
  const signal = status ? presentSignal(buildSidebarSignals({ status, background: 0, loops: 0 })) : null
  const others = linked.slice(1)
  return (
    <span className={cx('flex min-w-0 items-center gap-1.5 text-xs', className)}>
      {signal ? <SignalDot signal={signal} /> : null}
      <span className="shrink-0 text-ink-faint"><AgentIcon agent={first.conversation.agent} size={12} /></span>
      <Link
        to={conversationPath(first.conversation)}
        className={cx('min-w-0 truncate hover:underline', first.conversation.archivedAt ? 'text-ink-faint' : 'text-ink-soft')}
      >
        {first.conversation.title}
      </Link>
      {others.length > 0 ? (
        <Tooltip label={others.map((entry) => entry.conversation.title).join(' · ')}>
          <span className="shrink-0 text-ink-faint">+{others.length}</span>
        </Tooltip>
      ) : null}
    </span>
  )
}

/** Git-style divergence: files to commit, then ↑ahead ↓behind, and a foreseeable conflict. */
function Divergence({ tree, base, empty = false }: { tree: WorktreeStatusDto; base: string | null; empty?: boolean }) {
  const t = useTranslate()
  const files = tree.modified + tree.untracked
  const parts: ReactNode[] = []
  if (files > 0) parts.push(<span key="files" className="shrink-0">{plural('worktrees.files', files)}</span>)
  if (tree.ahead > 0 || tree.behind > 0) {
    const label = [tree.ahead > 0 ? plural('worktrees.ahead', tree.ahead) : null, tree.behind > 0 ? plural('worktrees.behind', tree.behind) : null].filter(Boolean).join(' · ')
    parts.push(
      <Tooltip key="commits" label={label}>
        <span className="shrink-0 tabular-nums" aria-label={label}>
          {[tree.ahead > 0 ? `↑${tree.ahead}` : null, tree.behind > 0 ? `↓${tree.behind}` : null].filter(Boolean).join(' ')}
        </span>
      </Tooltip>,
    )
  }
  if (tree.conflicts && base) {
    const label = t('worktrees.conflicts', { base })
    parts.push(
      <Tooltip key="conflict" label={label}>
        <span className="shrink-0 text-critical" aria-label={label}><TriangleAlert size={12} /></span>
      </Tooltip>,
    )
  }
  if (parts.length === 0) return empty ? <span className="text-ink-faint">—</span> : null
  return <span className="inline-flex shrink-0 items-center gap-2">{parts}</span>
}

function Age({ tree }: { tree: WorktreeStatusDto }) {
  const t = useTranslate()
  const at = tree.lastEditAt ?? tree.lastCommitAt
  if (!at) return null
  const label = tree.lastEditAt ? t('worktrees.lastEdit', { when: relativeDate(at) }) : t('worktrees.lastCommit', { when: relativeDate(at) })
  return (
    <Tooltip label={label}>
      <span className="shrink-0 tabular-nums" aria-label={label}>{compactRelativeDate(at)}</span>
    </Tooltip>
  )
}

function PullLink({ tree }: { tree: WorktreeStatusDto }) {
  const t = useTranslate()
  const pull = tree.pullRequest
  if (!pull) return null
  const label = [t('worktrees.pr.link', { number: pull.number }), t(`worktrees.pr.${pull.state}`), pull.checks ? t(`worktrees.pr.checks.${pull.checks}`) : null].filter(Boolean).join(' · ')
  return (
    <Tooltip label={label}>
      <a href={pull.url} target="_blank" rel="noreferrer" aria-label={label} className="inline-flex shrink-0 items-center gap-0.5 text-xs text-ink-faint hover:text-accent">
        <GitPullRequest size={12} aria-hidden />#{pull.number}
      </a>
    </Tooltip>
  )
}

function RowActions({ projectId, tree, base }: { projectId: string; tree: WorktreeStatusDto; base: string | null }) {
  const t = useTranslate()
  const [cleaning, setCleaning] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const forget = useForgetKeptFiles(projectId)
  const labelled = worktreeGroup(tree) === 'done' && tree.state !== 'leftovers'
  return (
    <span className="flex items-center justify-end">
      {tree.state === 'leftovers' ? (
        <IconButton size="sm" label={t('worktrees.leftovers.review')} onClick={() => setReviewing(true)}>
          <FileCheck size={15} />
        </IconButton>
      ) : null}
      {tree.kept > 0 ? (
        <IconButton size="sm" label={t('worktrees.kept.forget')} title={`${plural('worktrees.kept', tree.kept)}. ${t('worktrees.kept.hint')}`} disabled={forget.isPending} onClick={() => forget.mutate(tree.path)}>
          <FileX size={15} />
        </IconButton>
      ) : null}
      {/* Clean trees whether known to Sillage or not: Git owns them, not the database. */}
      {labelled ? (
        <Button variant="ghost" size="sm" icon={<BrushCleaning size={15} />} aria-label={t('worktrees.clean')} title={t('worktrees.clean.title', { name: tree.name })} onClick={() => setCleaning(true)}>
          <span className="max-sm:hidden">{t('worktrees.clean')}</span>
        </Button>
      ) : (
        <IconButton size="sm" label={t('worktrees.clean.title', { name: tree.name })} onClick={() => setCleaning(true)}>
          <BrushCleaning size={15} />
        </IconButton>
      )}
      {cleaning ? <WorktreeCleanupDialog projectId={projectId} tree={tree} base={base} onClose={() => setCleaning(false)} /> : null}
      {reviewing ? <WorktreeLeftoversDialog projectId={projectId} tree={tree} base={base} onClose={() => setReviewing(false)} /> : null}
    </span>
  )
}

type PluralPrefix =
  | 'worktrees.modified'
  | 'worktrees.untracked'
  | 'worktrees.ahead'
  | 'worktrees.behind'
  | 'worktrees.kept'
  | 'worktrees.files'

function plural(prefix: PluralPrefix, count: number): string {
  return translate(`${prefix}.${count > 1 ? 'many' : 'one'}`, { count })
}
