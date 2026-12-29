import { BrushCleaning, ChevronDown, FileCheck, FileX, GitPullRequest, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { conversationPath, worktreeDisplayState, type WorktreeStatusDto } from '@sillage/protocol'
import { useLiveStatus } from '../../lib/conversation-status'
import { compactRelativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { buildSidebarSignals, presentSignal } from '../../lib/signals'
import { treeFigure, treeSession, type WorktreeGroup } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { SignalDot } from '../chat/Signals'
import { WorktreeStateIcon } from '../WorktreeTag'
import { Button, DataTable, IconButton, ListCard, Menu, Tooltip, type TableColumn } from '../ui'
import { TreeMenu, type TreeActs } from './TreeMenu'
import { treeActivity, type LinkedSession, type TreeLine } from './tree-line'

/**
 * Trees compared line by line: the state, the branch, who works there, how far it is from the base,
 * since when. All the rest is behind the name of the branch. Cleaning is written out where it loses
 * nothing, an icon elsewhere; a member, who cannot clean, has no key at all.
 */
export function WorktreeTable({ lines, group, base, canClean, shownPath, forgetting, acts }: {
  lines: TreeLine[]
  group: WorktreeGroup
  base: string | null
  canClean: boolean
  /** The tree the panel shows. */
  shownPath: string | null
  forgetting: boolean
  acts: TreeActs
}) {
  const t = useTranslate()
  const done = group === 'done'
  const columns: TableColumn<TreeLine>[] = [
    { id: 'state', label: t('worktrees.columns.state'), silent: true, width: '1rem', cell: ({ tree }) => <StateMark tree={tree} /> },
    {
      id: 'branch', label: t('worktrees.columns.branch'), width: 'minmax(0, 1.3fr)',
      cell: (line) => (
        <span className="tree-names">
          <span className="tree-name">
            <Menu align="start" scrollable trigger={
              <button type="button" className="tree-link tree-branch" data-worktree-name={line.tree.name} aria-label={t('worktrees.details', { name: line.tree.name })}>
                <span className="truncate font-mono text-13">{line.tree.name}</span><ChevronDown size={12} aria-hidden />
              </button>
            }>
              <TreeMenu line={line} base={base} canClean={canClean} acts={acts} kind="menu" />
            </Menu>
            <PullLink tree={line.tree} />
          </span>
          {/* Side by side in a narrow page, neither could be read: the session goes under its branch. */}
          {line.sessions.length > 0 ? <span className="tree-name tree-under"><LatestSession sessions={line.sessions} /></span> : null}
        </span>
      ),
    },
    { id: 'session', label: t('worktrees.columns.session'), width: 'minmax(0, 1.4fr)', from: 560, cell: ({ sessions }) => <LatestSession sessions={sessions} /> },
    { id: 'gap', label: t('worktrees.columns.changes'), width: '8rem', figures: true, cell: (line) => <Gap line={line} base={base} onLook={() => acts.look(line)} /> },
    { id: 'activity', label: t('worktrees.columns.activity'), width: '5rem', figures: true, from: 700, cell: ({ tree }) => <Activity tree={tree} /> },
    ...(canClean ? [{
      id: 'keys', label: t('worktrees.columns.keys'), silent: true, align: 'end' as const, ...(done ? { width: '8.5rem' } : { keys: 1 }),
      cell: (line: TreeLine) => {
        const { tree } = line
        const labelled = done && tree.state !== 'leftovers'
        return <>
          {tree.state === 'leftovers' ? <IconButton size="sm" label={t('worktrees.leftovers.review')} onClick={() => acts.review(line)}><FileCheck size={16} /></IconButton> : null}
          {tree.kept > 0 ? (
            <IconButton size="sm" label={t('worktrees.kept.forget')} title={`${treeFigure('worktrees.kept', tree.kept)}. ${t('worktrees.kept.hint')}`} disabled={forgetting} onClick={() => acts.forget(line)}><FileX size={16} /></IconButton>
          ) : null}
          {labelled
            ? <Button size="low" variant="secondary" icon={<BrushCleaning size={14} />} aria-label={t('worktrees.clean.title', { name: tree.name })} data-tree-clean="" onClick={() => acts.clean(line)}>{t('worktrees.clean')}</Button>
            : <IconButton size="sm" label={t('worktrees.clean.title', { name: tree.name })} data-tree-clean="" onClick={() => acts.clean(line)}><BrushCleaning size={16} /></IconButton>}
        </>
      },
    }] : []),
  ]
  return (
    <ListCard content="bare">
      <DataTable label={t(done ? 'worktrees.tab.done' : 'worktrees.tab.active')} className="tree-table" columns={columns} rows={lines} rowKey={({ tree }) => tree.path}
        line={(line) => ({
          current: line.tree.path === shownPath,
          menu: <TreeMenu line={line} base={base} canClean={canClean} acts={acts} kind="context" />,
          data: { 'data-worktree-row': line.tree.name },
        })} />
    </ListCard>
  )
}

function StateMark({ tree }: { tree: WorktreeStatusDto }) {
  const t = useTranslate()
  const state = worktreeDisplayState(tree)
  return <Tooltip label={t(`worktrees.state.${state}`)}><span role="img" aria-label={t(`worktrees.state.${state}`)} className="grid size-4 place-items-center"><WorktreeStateIcon state={state} size={16} /></span></Tooltip>
}

function PullLink({ tree }: { tree: WorktreeStatusDto }) {
  const t = useTranslate()
  const pull = tree.pullRequest
  if (!pull) return null
  const label = [t('worktrees.pr.link', { number: pull.number }), t(`worktrees.pr.${pull.state}`), pull.checks ? t(`worktrees.pr.checks.${pull.checks}`) : null].filter(Boolean).join(', ')
  return (
    <Tooltip label={label}>
      <a href={pull.url} target="_blank" rel="noreferrer" aria-label={label} className="tree-link shrink-0 text-ink-faint tabular-nums"><GitPullRequest size={14} aria-hidden />#{pull.number}</a>
    </Tooltip>
  )
}

/** The session that worked there last, with its live signal; the others behind « +1 ». */
function LatestSession({ sessions }: { sessions: LinkedSession[] }) {
  const t = useTranslate()
  const first = sessions[0]?.conversation
  const status = useLiveStatus(first?.id ?? '') ?? first?.status
  if (!first) return <span className="text-ink-faint">{t('worktrees.noSession')}</span>
  const signal = status ? presentSignal(buildSidebarSignals({ status, background: 0, loops: 0 })) : null
  const others = sessions.slice(1)
  return (
    <>
      <Link to={conversationPath(first)} className="tree-link" data-tree-session={first.id}>
        <AgentIcon agent={first.agent} size={14} />
        <span className={first.archivedAt ? 'truncate text-ink-faint' : 'truncate'}>{first.title}</span>
        {signal ? <SignalDot signal={signal} /> : null}
      </Link>
      {others.length > 0 ? (
        <Tooltip label={others.map((entry) => entry.conversation.title).join(', ')}>
          <span className="shrink-0 text-ink-faint tabular-nums">+{others.length}<span className="sr-only">{` ${others.map((entry) => entry.conversation.title).join(', ')}`}</span></span>
        </Tooltip>
      ) : null}
    </>
  )
}

/** Files to commit, then commits ahead and behind, as git writes them. Pressed, it shows them in the panel. */
function Gap({ line, base, onLook }: { line: TreeLine; base: string | null; onLook: () => void }) {
  const t = useTranslate()
  const { tree } = line
  const files = tree.modified + tree.untracked
  const words = [
    files > 0 ? treeFigure('worktrees.files', files) : null,
    tree.ahead > 0 ? treeFigure('worktrees.ahead', tree.ahead) : null,
    tree.behind > 0 ? treeFigure('worktrees.behind', tree.behind) : null,
    tree.conflicts && base ? t('worktrees.conflicts', { base }) : null,
  ].filter(Boolean).join(', ')
  if (!words) return <span className="text-ink-faint">{t('worktrees.noGap')}</span>
  const arrows = [tree.ahead > 0 ? `↑${tree.ahead}` : null, tree.behind > 0 ? `↓${tree.behind}` : null].filter(Boolean).join(' ')
  const drawn = <>
    {files > 0 ? <span className="truncate">{treeFigure('worktrees.files', files)}</span> : null}
    {arrows ? <span className="shrink-0">{arrows}</span> : null}
    {tree.conflicts ? <TriangleAlert size={14} aria-hidden className="shrink-0 text-critical" /> : null}
  </>
  // Only a tree some session lives in can be read from here: the panel shows that session's folder.
  const lives = treeSession(tree)
  if (!lives || !line.sessions.some((entry) => entry.id === lives)) return <Tooltip label={words}><span aria-label={words} role="img" className="flex min-w-0 items-center gap-2">{drawn}</span></Tooltip>
  return (
    <Tooltip label={<><p>{t('worktrees.seeChanges')}</p><p className="text-ink-faint">{words}</p></>}>
      <button type="button" className="tree-link" data-tree-look="" aria-label={`${t('worktrees.seeChanges')}, ${words}`} onClick={onLook}>{drawn}</button>
    </Tooltip>
  )
}

function Activity({ tree }: { tree: WorktreeStatusDto }) {
  const activity = treeActivity(tree)
  if (!activity) return null
  return <Tooltip label={activity.words}><time aria-label={activity.words} dateTime={new Date(activity.at).toISOString()} className="text-ink-faint">{compactRelativeDate(activity.at)}</time></Tooltip>
}
