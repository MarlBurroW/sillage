import { Archive, ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpFromLine, Check, ChevronDown, CloudDownload, Ellipsis, GitBranch, GitBranchPlus, GitCommitHorizontal, GitMerge, LoaderCircle, RefreshCw, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { worktreeDisplayState, type CommitDto, type GitRepoStatusDto, type ProjectFolderDto } from '@sillage/protocol'
import { useConversation } from '../../../lib/conversations'
import { useTranslate } from '../../../lib/i18n'
import { decodeScope } from '../../../lib/workspace-scope'
import { useConversationWorktree } from '../../../lib/worktrees'
import { folderName } from '../../../lib/typed-path'
import { PanelPage } from '../../phone/PanelPage'
import { GitWatchButton } from '../../pull-requests/WatchButton'
import { Button, IconButton, KeyTip, Menu, MenuChoices, MenuItem, MenuSeparator, PageNotice, PageStrip, Tooltip } from '../../ui'
import { WorktreeStateIcon } from '../../WorktreeTag'
import { usePanelFrame } from '../panel-frame'
import { useGitPane, type GitNotice } from './context'
import { DeskBranches } from './DeskBranches'
import { DeskChanges } from './DeskChanges'
import { DeskGraph } from './DeskGraph'
import { DeskStashes } from './DeskStashes'
import { NewBranchDialog } from './NewBranchDialog'
import { OperationBanner } from './OperationBanner'
import { useChanges } from './use-changes'
import { useCommitDraft } from './use-commit-draft'
import { useRepoActions } from './use-repo-actions'
import './desk-git.css'

type GitTab = 'changes' | 'graph' | 'branches' | 'stashes'

/** The folder shown, where a project has others: they each have their own repository. */
export interface GitFolders {
  /** Null for the folder of the session, or of the project. */
  selected: ProjectFolderDto | null
  others: ProjectFolderDto[]
  choose: (folder: ProjectFolderDto | null) => void
}


/**
 * Git beside a page: what changed first, then the graph, the branches and the stashes, each a tab.
 * The strip holds the branch and what one asks of the remote; what git refuses is told under it.
 */
export function DeskGit({ repo, refreshing, onRefresh, notice, onDismiss, folders }: {
  repo: GitRepoStatusDto
  refreshing: boolean
  onRefresh: () => void
  notice: GitNotice | null
  onDismiss: () => void
  folders: GitFolders | null
}) {
  const t = useTranslate()
  const [tab, setTab] = useState<GitTab>('changes')
  const [branching, setBranching] = useState<{ from: CommitDto | null } | null>(null)
  const actions = useRepoActions(repo)
  const changes = useChanges(repo)
  const draft = useCommitDraft(repo)
  const message = useRef<HTMLTextAreaElement>(null)
  const newBranch = (from: CommitDto | null = null) => setBranching({ from })
  // The message of the last commit comes back in the field: that is where one goes on.
  const amend = () => {
    draft.toggleAmend()
    setTab('changes')
    requestAnimationFrame(() => message.current?.focus())
  }

  return (
    <PanelPage<GitTab> title={t('panel.tab.git')} desk={{
      tab, onTab: setTab, tabsPanel: 'git-panel', fullElsewhere: true,
      tabs: [
        { value: 'changes', label: t('git.changes.title'), count: changes.total || undefined },
        { value: 'graph', label: t('git.graph.title') },
        { value: 'branches', label: t('git.branches.title') },
        { value: 'stashes', label: t('git.stash.title'), count: repo.stashCount || undefined },
      ],
    }}>
      <GitStrip repo={repo} actions={actions} refreshing={refreshing} onRefresh={onRefresh} folders={folders} amending={draft.amend} onAmend={amend} onNewBranch={() => newBranch()} />
      {/* Stopped on conflicts, the line of the operation says it too, and goes by itself once they are settled. */}
      {notice && !(repo.operation && notice.text === t('git.notice.conflicts')) ? <Answer notice={notice} onDismiss={onDismiss} /> : null}
      <OperationBanner repo={repo} />
      <div id="git-panel" role="tabpanel" aria-label={t(TAB_LABELS[tab])} className="git-body" data-git-tab={tab}>
        {tab === 'changes' ? <DeskChanges repo={repo} changes={changes} draft={draft} message={message} onStashes={() => setTab('stashes')} /> : null}
        {tab === 'graph' ? <DeskGraph repo={repo} onNewBranch={newBranch} /> : null}
        {tab === 'branches' ? <DeskBranches repo={repo} onNewBranch={() => newBranch()} /> : null}
        {tab === 'stashes' ? <DeskStashes repo={repo} /> : null}
      </div>
      {changes.dialog}
      {branching ? <NewBranchDialog repo={repo} from={branching.from} onClose={() => setBranching(null)} /> : null}
    </PanelPage>
  )
}

const TAB_LABELS = { changes: 'git.changes.title', graph: 'git.graph.title', branches: 'git.branches.title', stashes: 'git.stash.title' } as const

/** What git answered, with its ways out: a failure waits to be read, a success leaves by itself. */
function Answer({ notice, onDismiss }: { notice: GitNotice; onDismiss: () => void }) {
  const t = useTranslate()
  return (
    <PageNotice tone={notice.tone === 'positive' ? 'info' : notice.tone} icon={notice.tone === 'positive' ? <Check size={16} aria-hidden="true" className="text-positive" /> : undefined}
      className="tool-notice-wide pr-2!" data-git-notice={notice.tone} action={
        <span className="tool-notice-actions items-center">
          {notice.actions?.map((action) => (
            <Button key={action.label} size="low" variant="secondary" onClick={() => { onDismiss(); action.run() }}>{action.label}</Button>
          ))}
          <IconButton size="sm" label={t('git.notice.dismiss')} onClick={onDismiss}><X size={16} /></IconButton>
        </span>
      }>
      <span className="break-words whitespace-pre-line">{notice.text}</span>
    </PageNotice>
  )
}

function GitStrip({ repo, actions, refreshing, onRefresh, folders, amending, onAmend, onNewBranch }: {
  repo: GitRepoStatusDto
  actions: ReturnType<typeof useRepoActions>
  refreshing: boolean
  onRefresh: () => void
  folders: GitFolders | null
  amending: boolean
  onAmend: () => void
  onNewBranch: () => void
}) {
  const t = useTranslate()
  const { scope } = useGitPane()
  const frame = usePanelFrame()
  const full = frame?.fullscreen ? null : frame?.full
  const { busy, hasRemote, hasChanges, doFetch, doPull, doPush, doStash, fetching, pulling, pushing, name } = actions
  const follows = repo.upstream
    ? t('git.header.upstream', { upstream: repo.upstream })
    : t(hasRemote ? 'git.header.noUpstream' : 'git.header.noRemote')
  return (
    <PageStrip label={t('panel.tab.git')} className="git-strip">
      <BranchMark dirty={hasChanges || repo.conflicted.length > 0} />
      <BranchName name={name} folders={folders} />
      {repo.ahead > 0 ? <Far label={t('git.header.ahead', { count: repo.ahead })} tone="text-positive"><ArrowUp size={11} aria-hidden="true" />{repo.ahead}</Far> : null}
      {repo.behind > 0 ? <Far label={t('git.header.behind', { count: repo.behind })} tone="text-caution"><ArrowDown size={11} aria-hidden="true" />{repo.behind}</Far> : null}
      <span className="git-follows" title={follows}><span>{follows}</span></span>
      <Remote label={t('git.action.fetch')} busy={fetching} off={busy || !hasRemote} onClick={doFetch}><CloudDownload size={16} /></Remote>
      <Remote label={t('git.action.pull')} detail={repo.behind > 0 ? t('git.header.behind', { count: repo.behind }) : undefined} busy={pulling} off={busy || !repo.upstream} onClick={() => doPull()}><ArrowDownToLine size={16} /></Remote>
      <Remote label={t(repo.upstream ? 'git.action.push' : 'git.action.publish')} detail={repo.ahead > 0 ? t('git.header.ahead', { count: repo.ahead }) : undefined} busy={pushing} off={busy || !hasRemote || repo.unborn || repo.detached} onClick={() => doPush()}><ArrowUpFromLine size={16} /></Remote>
      {hasRemote ? <GitWatchButton scope={scope} /> : null}
      <Remote label={t('git.action.refresh')} busy={refreshing} off={false} onClick={onRefresh}><RefreshCw size={16} /></Remote>
      <Menu trigger={<IconButton size="sm" label={t('git.action.more')}><Ellipsis size={16} /></IconButton>}>
        {full ? <><MenuItem icon={full.icon} shortcut={full.shortcut} onSelect={() => full.onSelect?.()}>{full.label}</MenuItem><MenuSeparator /></> : null}
        <MenuItem icon={<GitMerge />} disabled={busy || !repo.upstream} onSelect={() => doPull(false)}>{t('git.action.pullMerge')}</MenuItem>
        <MenuItem icon={<ArrowDownToLine />} disabled={busy || !repo.upstream} onSelect={() => doPull(true)}>{t('git.action.pullRebase')}</MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Archive />} disabled={busy || !hasChanges} onSelect={doStash}>{t('git.action.stash')}</MenuItem>
        <MenuItem icon={<GitBranchPlus />} disabled={repo.unborn} onSelect={onNewBranch}>{t('git.action.newBranch')}</MenuItem>
        {/* Without a commit there is nothing to amend. */}
        <MenuItem icon={amending ? <Check /> : <GitCommitHorizontal />} disabled={!repo.head} onSelect={onAmend}>{t('git.commit.amend')}</MenuItem>
        <MenuSeparator />
        <MenuItem icon={<ArrowUpFromLine />} tone="critical" disabled={busy || !repo.upstream} onSelect={() => doPush(true)}>{t('git.action.pushForce')}</MenuItem>
      </Menu>
    </PageStrip>
  )
}

/** The state of the tree the session works in, the same mark as on its row; a plain branch elsewhere. */
function BranchMark({ dirty }: { dirty: boolean }) {
  const { scope } = useGitPane()
  const { kind, id } = decodeScope(scope)
  const { data: session } = useConversation(kind === 'conversation' ? id : undefined)
  const tree = useConversationWorktree({ id, projectId: session?.projectId ?? null })
  if (tree) return <WorktreeStateIcon state={worktreeDisplayState(tree)} size={14} />
  return dirty ? <WorktreeStateIcon state="dirty" size={14} /> : <GitBranch size={14} aria-hidden="true" className="text-ink-faint" />
}

function BranchName({ name, folders }: { name: string; folders: GitFolders | null }) {
  const t = useTranslate()
  const words = <span className="git-branch" title={name} data-git-branch>{name}</span>
  if (!folders) return words
  return (
    <Menu align="start" scrollable trigger={
      <button type="button" className="git-branch-menu" aria-label={`${t('panel.folder.change')}, ${folders.selected ? folderName(folders.selected.path) : name}`}>
        {words}<ChevronDown size={12} aria-hidden="true" className="shrink-0 text-ink-faint" />
      </button>
    }>
      <MenuChoices label={t('panel.folder.change')} value={folders.selected?.id ?? ''} onChange={(id) => folders.choose(folders.others.find((folder) => folder.id === id) ?? null)}
        options={[{ value: '', label: t('git.folder.own') }, ...folders.others.map((folder) => ({ value: folder.id, label: folderName(folder.path), hint: folder.path }))]} />
    </Menu>
  )
}

function Far({ label, tone, children }: { label: string; tone: string; children: ReactNode }) {
  return <Tooltip label={label} side="bottom"><span role="img" aria-label={label} className={`git-far ${tone}`}>{children}</span></Tooltip>
}

/** The one at work turns, the others wait: git takes one at a time. */
function Remote({ label, detail, busy, off, onClick, children }: { label: string; detail?: string; busy: boolean; off: boolean; onClick: () => void; children: ReactNode }) {
  const held = off || busy
  return (
    <IconButton size="sm" label={label} title={<KeyTip label={label} detail={detail} />} aria-disabled={held || undefined} aria-busy={busy || undefined} onClick={() => { if (!held) onClick() }}>
      {busy ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : children}
    </IconButton>
  )
}
