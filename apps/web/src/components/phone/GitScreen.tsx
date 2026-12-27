import { Archive, ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpFromLine, Check, CloudDownload, Copy, Ellipsis, Eye, FileCode, GitBranch, GitCommitHorizontal, GitMerge, Layers, Loader, Minus, Plus, RefreshCw, Undo2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { worktreeDisplayState, type ConversationDto, type GitChangeDto, type GitRepoStatusDto } from '@sillage/protocol'
import { copyText } from '../../lib/clipboard'
import { useConversation } from '../../lib/conversations'
import { fieldAttributes } from '../../lib/field-kind'
import { useFeature } from '../../lib/features'
import { haptic } from '../../lib/haptics'
import { useTranslate } from '../../lib/i18n'
import { usePullRequestProject } from '../../lib/pull-requests'
import { lowerKeyboard } from '../../lib/viewport'
import { decodeScope } from '../../lib/workspace-scope'
import { useConversationWorktree } from '../../lib/worktrees'
import { BranchesSection } from '../panel/git/BranchesSection'
import { splitPath } from '../panel/git/change-kind'
import { CommitsSection } from '../panel/git/CommitsSection'
import { useGitPane } from '../panel/git/context'
import { OperationBanner } from '../panel/git/RepoHeader'
import { AloneSection } from '../panel/git/Section'
import { StashesSection } from '../panel/git/StashesSection'
import { useChangeDiff, useChangePage, useChanges, useCommitChoice, type ChangeSide } from '../panel/git/use-changes'
import { useCommitDraft } from '../panel/git/use-commit-draft'
import { useRepoActions } from '../panel/git/use-repo-actions'
import { useSessionWatch } from '../pull-requests/WatchButton'
import { WatchDialog, WatchIcon, watchStatus } from '../pull-requests/WatchDialog'
import { WorktreeStateIcon } from '../WorktreeTag'
import { Button, ContextMenu, ContextMenuItem, EmptyState, ListGroup, ListRow, Screen, ScreenButton, ScreenHeader, ScrollArea, TabStrip, Tile, TileGrid, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { ChangedFileLine, DiffNote } from './ChangedFile'
import { DiffSheet } from './DiffSheet'
import { usePhonePanel } from './PanelPage'

type View = 'work' | 'graph'
type Over = 'menu' | 'branches' | 'stashes' | 'watch'

/** The half last looked at in each repository: the pane is gone while a file of it is being read. */
const views = new Map<string, View>()

/**
 * Git on a phone: what goes into the next commit, checked file by file, and the commits already
 * made. The remote is in the bar when there is something to exchange with it; everything else that
 * can be done to the repository is behind « ⋯ ».
 */
export function GitScreen({ repo, refresh, notice }: {
  repo: GitRepoStatusDto
  /** Reads the repository again, and says when it is done. */
  refresh: () => Promise<unknown>
  /** What the last command answered. */
  notice: ReactNode
}) {
  const t = useTranslate()
  const panel = usePhonePanel()
  const { scope } = useGitPane()
  const [view, setView] = useState<View>(() => views.get(scope) ?? 'work')
  const [over, setOver] = useState<Over | null>(null)
  const actions = useRepoActions(repo)
  const changes = useChanges(repo)
  const draft = useCommitDraft(repo, lowerKeyboard)
  const show = (next: View) => {
    views.set(scope, next)
    setView(next)
  }
  const publishes = actions.hasRemote && !repo.upstream && !repo.unborn && !repo.detached
  const dock = view === 'work' && (changes.total > 0 || draft.amend || draft.message !== '')

  return (
    <Screen className="git-workspace @container" data-git-screen>
      <ScreenHeader
        // The history scrolls on its own, sideways too when its graph is wide.
        flow={view === 'graph'}
        title={t('panel.tab.git')}
        detail={<><BranchMark dirty={changes.total > 0} /><span className={cx('truncate select-none', repo.branch ? 'font-mono' : 'italic')} data-git-branch>{actions.name}</span></>}
        back={panel?.back}
        actions={<>
          {repo.behind > 0 ? (
            <RemoteChip label={`${t('git.action.pull')} · ${t('git.header.behind', { count: repo.behind })}`} count={repo.behind} busy={actions.pulling} disabled={actions.busy} onClick={() => actions.doPull()}><ArrowDown aria-hidden /></RemoteChip>
          ) : null}
          {repo.ahead > 0 || publishes ? (
            <RemoteChip label={publishes ? t('git.action.publish') : `${t('git.action.push')} · ${t('git.header.ahead', { count: repo.ahead })}`} count={repo.ahead} busy={actions.pushing} disabled={actions.busy} onClick={() => actions.doPush()}><ArrowUp aria-hidden /></RemoteChip>
          ) : null}
          <ScreenButton label={t('git.action.more')} aria-haspopup="dialog" onClick={() => setOver('menu')}><Ellipsis aria-hidden /></ScreenButton>
        </>}
      >
        {/* Typing leaves the height to the list and the message. */}
        <div className="phone-bar-row kb:hidden">
          <TabStrip<View> look="segments" label={t('git.graph.views')} value={view} onChange={show} items={[
            { value: 'work', label: t('git.changes.title'), count: changes.total || undefined },
            { value: 'graph', label: t('panel.tab.history') },
          ]} />
        </div>
      </ScreenHeader>

      {view === 'work' ? (
        <ScrollArea memory={`git:${scope}`} restore="always" onRefresh={refresh}>
          <OperationBanner repo={repo} />
          <Changes repo={repo} changes={changes} />
        </ScrollArea>
      ) : <CommitsSection key={scope} repo={repo} />}

      {dock ? <CommitDock repo={repo} draft={draft} /> : null}
      {notice && over !== 'branches' && over !== 'stashes' ? <div className="git-notice">{notice}</div> : null}
      {changes.dialog}

      <Sheet.Root open={over !== null && over !== 'watch'} onOpenChange={(open) => { if (!open) setOver(null) }}>
        <Sheet.Content size={over === 'menu' ? 'auto' : 'tall'} aria-describedby={undefined} data-git-sheet={over ?? undefined}>
          {over === 'branches' || over === 'stashes' ? <>
            <Sheet.Header title={t(over === 'branches' ? 'git.branches.title' : 'git.stash.title')} onBack={() => setOver('menu')} />
            <Sheet.Body className="px-0!">
              {notice}
              <AloneSection value>{over === 'branches' ? <BranchesSection repo={repo} /> : <StashesSection repo={repo} />}</AloneSection>
            </Sheet.Body>
          </> : <RepoMenu repo={repo} actions={actions} changes={changes} draft={draft} refresh={refresh} go={setOver} show={show} />}
        </Sheet.Content>
      </Sheet.Root>
      {over === 'watch' ? <Watched>{({ watches, watch, session }) => <WatchDialog watches={watches} initial={watch?.id} onClose={() => setOver(null)} session={session} />}</Watched> : null}
    </Screen>
  )
}

/** The state of the tree the session works in, the same mark as on its row; a plain branch elsewhere. */
function BranchMark({ dirty }: { dirty: boolean }) {
  const { scope } = useGitPane()
  const { kind, id } = decodeScope(scope)
  const { data: session } = useConversation(kind === 'conversation' ? id : undefined)
  const tree = useConversationWorktree({ id, projectId: session?.projectId ?? null })
  if (tree) return <WorktreeStateIcon state={worktreeDisplayState(tree)} size={13} />
  return <><GitBranch size={13} aria-hidden className="shrink-0" />{dirty ? <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-caution" /> : null}</>
}

function RemoteChip({ label, count, busy, disabled, onClick, children }: { label: string; count: number; busy: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="git-chip type-14">
      {busy ? <Loader aria-hidden className="animate-spin" /> : children}
      {count > 0 ? <span className="tabular-nums">{count}</span> : null}
    </button>
  )
}

type Changing = ReturnType<typeof useChanges>
type Draft = ReturnType<typeof useCommitDraft>

/** The files, on the side of the commit they are on. A box moves one across, its name shows what changed. */
function Changes({ repo, changes }: { repo: GitRepoStatusDto; changes: Changing }) {
  const t = useTranslate()
  const choice = useCommitChoice(repo)
  const [reading, setReading] = useState<{ change: GitChangeDto; side: ChangeSide } | null>(null)
  const read = (side: ChangeSide) => (change: GitChangeDto) => setReading({ change, side })
  // The change may leave while it is read: a turn that ends, a commit.
  const kept = reading && repo[reading.side].concat(repo.conflicted).some((change) => change.path === reading.change.path) ? reading : null
  const paths = (list: GitChangeDto[]) => list.map((change) => change.path)
  const all = repo.unstaged.length > 0
    ? <button type="button" className="git-heading-action" onClick={() => choice.move('unstaged', paths(repo.unstaged))} aria-label={t('git.changes.putAllIn')}>{t('git.changes.all')}</button>
    : <button type="button" className="git-heading-action" onClick={() => choice.move('staged', paths(repo.staged))} aria-label={t('git.changes.takeAllOut')}>{t('git.changes.noneOf')}</button>

  if (changes.total === 0) {
    return <EmptyState alone icon={<GitCommitHorizontal />} title={t('git.changes.none')} />
  }
  return <>
    {repo.conflicted.length > 0 ? (
      <Files title={t('git.changes.conflicted')} tone="text-critical" changes={repo.conflicted}>
        {(change) => <ChangeRow key={change.path} change={change} checked={choice.checked('unstaged', change.path)} label={t('git.changes.resolve')}
          onCheck={() => choice.move('unstaged', [change.path])} onRead={() => read('unstaged')(change)} />}
      </Files>
    ) : null}
    {repo.staged.length > 0 ? (
      <Files title={t('git.changes.in')} changes={repo.staged} action={all}>
        {(change) => <ChangeRow key={`${change.path}\0${change.oldPath ?? ''}`} change={change} checked={choice.checked('staged', change.path)} label={t('git.changes.takeOut')}
          onCheck={() => choice.move('staged', [change.path])} onRead={() => read('staged')(change)} />}
      </Files>
    ) : null}
    {repo.unstaged.length > 0 ? (
      <Files title={t('git.changes.out')} changes={repo.unstaged} action={repo.staged.length > 0 ? null : all}>
        {(change) => <ChangeRow key={change.path} change={change} checked={choice.checked('unstaged', change.path)} label={t('git.changes.putIn')}
          onCheck={() => choice.move('unstaged', [change.path])} onRead={() => read('unstaged')(change)} onDiscard={() => changes.setDiscarding([change])} />}
      </Files>
    ) : null}
    {kept ? <ChangeSheet change={kept.change} side={kept.side} onClose={() => setReading(null)}
      onMove={() => { setReading(null); choice.move(kept.side, [kept.change.path]) }}
      onDiscard={kept.side === 'unstaged' && kept.change.kind !== 'conflicted' ? () => { setReading(null); changes.setDiscarding([kept.change]) } : undefined} /> : null}
  </>
}

function Files({ title, tone, changes, action, children }: { title: string; tone?: string; changes: GitChangeDto[]; action?: ReactNode; children: (change: GitChangeDto) => ReactNode }) {
  const t = useTranslate()
  const { query, setQuery, searchable, filtered, shown, start, pageSize, currentPage, lastPage, setPage } = useChangePage(changes)
  return (
    <section aria-label={title} data-git-change-group>
      <h2 className="list-heading px-3.5!">
        <span className={tone}>{title}</span>
        <span className="font-normal tabular-nums">{changes.length}</span>
        {action ? <span className="ml-auto">{action}</span> : null}
      </h2>
      {searchable ? (
        <input {...fieldAttributes('search')} type="search" aria-label={t('git.changes.search')} placeholder={t('git.changes.search')} value={query} onChange={(event) => setQuery(event.target.value)}
          className="mx-3.5 mb-1 h-11 w-[calc(100%-1.75rem)] rounded-[12px] bg-surface-high px-3 text-ink outline-none placeholder:text-ink-faint" />
      ) : null}
      {shown.map(children)}
      {filtered.length === 0 ? <p className="type-14 px-3.5 py-3 text-ink-faint">{t('git.changes.noResults')}</p> : null}
      {filtered.length > pageSize ? (
        <div className="type-13 flex items-center gap-2 px-3.5 py-2 text-ink-faint">
          <span className="flex-1 tabular-nums" aria-live="polite">{t('git.changes.range', { start: start + 1, end: Math.min(start + pageSize, filtered.length), total: filtered.length })}</span>
          <Button size="sm" variant="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('git.changes.previous')}</Button>
          <Button size="sm" variant="secondary" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{t('git.changes.next')}</Button>
        </div>
      ) : null}
    </section>
  )
}

function ChangeRow({ change, checked, label, onCheck, onRead, onDiscard }: {
  change: GitChangeDto
  checked: boolean
  /** What checking it does. */
  label: string
  onCheck: () => void
  onRead: () => void
  onDiscard?: () => void
}) {
  const t = useTranslate()
  const { openFile } = useGitPane()
  const { name } = splitPath(change.path)
  const check = () => {
    haptic('select')
    onCheck()
  }
  return (
    <ContextMenu title={change.path} trigger={
      <div className="git-file" data-path={change.path}>
        <button type="button" role="checkbox" aria-checked={checked} aria-label={`${label} : ${name}`} onClick={check} className="git-file-check">
          <span className={cx('phone-check', checked && 'phone-check-on')}>{checked ? <Check size={15} strokeWidth={3} aria-hidden /> : null}</span>
        </button>
        <button type="button" onClick={onRead} aria-haspopup="dialog" className="git-file-open"><ChangedFileLine file={change} /></button>
      </div>
    }>
      <ContextMenuItem icon={<Eye size={14} />} onSelect={onRead}>{t('git.changes.see')}</ContextMenuItem>
      {openFile && change.kind !== 'deleted' ? <ContextMenuItem icon={<FileCode size={14} />} onSelect={() => openFile(change.path)}>{t('git.changes.open')}</ContextMenuItem> : null}
      <ContextMenuItem icon={checked ? <Minus size={14} /> : <Plus size={14} />} onSelect={check}>{label}</ContextMenuItem>
      <ContextMenuItem icon={<Copy size={14} />} onSelect={() => void copyText(change.path)}>{t('filetree.entry.copyPath')}</ContextMenuItem>
      {onDiscard ? <ContextMenuItem icon={<Undo2 size={14} />} tone="critical" onSelect={onDiscard}>{t('git.changes.discard')}</ContextMenuItem> : null}
    </ContextMenu>
  )
}

/** What changed in one file, and what to do with it once read. */
function ChangeSheet({ change, side, onClose, onMove, onDiscard }: { change: GitChangeDto; side: ChangeSide; onClose: () => void; onMove: () => void; onDiscard?: () => void }) {
  const t = useTranslate()
  const { openFile } = useGitPane()
  const { data, error, isPending, file } = useChangeDiff(change.path, side === 'staged' ? 'staged' : change.kind === 'untracked' ? 'untracked' : 'unstaged')
  return (
    <DiffSheet path={change.path} hunks={file?.hunks ?? []} onClose={onClose} citable
      note={<DiffNote loading={isPending} error={error} empty={data !== undefined && !file?.hunks.length} binary={file?.status === 'binary'} truncated={data?.truncated} />}
      footer={<div className="flex w-full items-center gap-2">
        {onDiscard ? <Button variant="ghost" aria-label={t('git.changes.discard')} onClick={onDiscard} className="shrink-0 px-3! text-critical"><Undo2 size={18} /></Button> : null}
        {openFile && change.kind !== 'deleted' ? <Button variant="secondary" aria-label={t('mockup.open')} className="min-w-0 flex-1" onClick={() => { onClose(); openFile(change.path) }}><span className="truncate">{t('notifications.open')}</span></Button> : null}
        <Button className="min-w-0 flex-[2]" onClick={onMove}><span className="truncate">{t(change.kind === 'conflicted' ? 'git.changes.resolve' : side === 'staged' ? 'git.changes.takeOut' : 'git.changes.putIn')}</span></Button>
      </div>} />
  )
}

/** The message and its button, over the end of the list, then over the keyboard. */
function CommitDock({ repo, draft }: { repo: GitRepoStatusDto; draft: Draft }) {
  const t = useTranslate()
  const dock = useRef<HTMLFormElement>(null)
  // The list ends above it, however many lines the message has.
  useLayoutEffect(() => {
    const node = dock.current
    const screen = node?.closest<HTMLElement>('[data-screen]')
    if (!node || !screen) return
    const observer = new ResizeObserver(() => screen.style.setProperty('--screen-float', `${node.offsetHeight}px`))
    observer.observe(node)
    return () => {
      observer.disconnect()
      screen.style.removeProperty('--screen-float')
    }
  }, [])
  const { message, setMessage, amend, toggleAmend, submit, ready, takesAll, pending } = draft
  return (
    <form ref={dock} className="git-dock glass" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <div className="flex items-end gap-2">
        <textarea {...fieldAttributes('prose')} rows={1} value={message} onChange={(event) => setMessage(event.target.value)} aria-label={t('git.commit.message')} placeholder={t('git.commit.message')} className="git-message"
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
            event.preventDefault()
            submit()
          }} />
        <button type="submit" disabled={!ready} className="phone-primary min-h-11!">
          {pending ? <Loader size={18} aria-hidden className="animate-spin" /> : null}
          {t(amend ? 'git.commit.submitAmend' : takesAll ? 'git.commit.all' : 'git.commit.submit')}
        </button>
      </div>
      {/* While typing, and for as long as the commit would replace another one. */}
      {repo.head ? (
        <button type="button" role="checkbox" aria-checked={amend} onClick={toggleAmend} onPointerDown={(event) => event.preventDefault()} className={cx('type-14 min-h-11 items-center gap-2.5 text-ink-soft', amend ? 'flex' : 'hidden kb:flex cramped:hidden!')}>
          <span className={cx('phone-check', amend && 'phone-check-on')}>{amend ? <Check size={15} strokeWidth={3} aria-hidden /> : null}</span>
          {t('git.commit.amend')}
        </button>
      ) : null}
    </form>
  )
}

/** All that is done to the repository now and then: nothing the pane of a larger screen has is missing here. */
function RepoMenu({ repo, actions, changes, draft, refresh, go, show }: {
  repo: GitRepoStatusDto
  actions: ReturnType<typeof useRepoActions>
  changes: Changing
  draft: Draft
  refresh: () => Promise<unknown>
  go: (over: Over | null) => void
  show: (view: View) => void
}) {
  const t = useTranslate()
  const { busy, hasRemote, hasChanges } = actions
  const run = (action: () => void) => () => {
    go(null)
    action()
  }
  return <>
    <Sheet.Header title={actions.name} detail={repo.upstream ? t('git.header.upstream', { upstream: repo.upstream }) : t(hasRemote ? 'git.header.noUpstream' : 'git.header.noRemote')} />
    <Sheet.Body className="flex flex-col gap-3">
      <TileGrid>
        <Tile icon={<CloudDownload />} label={t('git.action.fetch')} disabled={busy || !hasRemote} onClick={run(actions.doFetch)} />
        <Tile icon={<ArrowDownToLine />} label={t('git.action.pull')} count={repo.behind} disabled={busy || !repo.upstream} onClick={run(() => actions.doPull())} />
        <Tile icon={<ArrowUpFromLine />} label={repo.upstream ? t('git.action.push') : t('git.action.publish')} count={repo.ahead} disabled={busy || !hasRemote || repo.unborn || repo.detached} onClick={run(() => actions.doPush())} />
        <Tile icon={<RefreshCw />} label={t('preview.reload')} onClick={run(() => void refresh())} />
      </TileGrid>
      <ListGroup>
        <ListRow icon={<GitBranch />} title={t('git.branches.title')} chevron onClick={() => go('branches')} />
        <ListRow icon={<Layers />} title={t('git.stash.title')} value={repo.stashCount || undefined} chevron onClick={() => go('stashes')} />
        {hasRemote ? <Watched>{({ watch, label }) => (
          <ListRow icon={<WatchIcon watch={watch} size={20} />} chevron onClick={() => go('watch')} aria-label={label}
            title={watch ? `${t('pr.title')} #${watch.number}` : t('pr.watch')} value={watch ? watchStatus(watch) : undefined} />
        )}</Watched> : null}
      </ListGroup>
      <ListGroup>
        <ListRow icon={<GitCommitHorizontal />} title={t('git.commit.amend')} disabled={!repo.head} onClick={run(() => { show('work'); if (!draft.amend) draft.toggleAmend() })} />
        <ListRow icon={<GitMerge />} title={t('git.action.pullMerge')} disabled={busy || !repo.upstream} onClick={run(() => actions.doPull(false))} />
        <ListRow icon={<ArrowDownToLine />} title={t('git.action.pullRebase')} disabled={busy || !repo.upstream} onClick={run(() => actions.doPull(true))} />
        <ListRow icon={<Archive />} title={t('git.action.stash')} disabled={busy || !hasChanges} onClick={run(actions.doStash)} />
      </ListGroup>
      <ListGroup>
        <ListRow critical icon={<Undo2 />} title={t('git.changes.discardOut')} disabled={busy || repo.unstaged.length === 0} onClick={run(() => changes.setDiscarding(repo.unstaged))} />
        <ListRow critical icon={<ArrowUpFromLine />} title={t('git.action.pushForce')} disabled={busy || !repo.upstream} onClick={run(() => actions.doPush(true))} />
      </ListGroup>
    </Sheet.Body>
  </>
}

/** Hands over what is followed of the session's pull requests, where one can be. */
function Watched({ children }: { children: (found: Watching) => ReactNode }) {
  const { kind, id } = decodeScope(useGitPane().scope)
  const enabled = useFeature('pullRequestWatch')
  const { data: session } = useConversation(enabled && kind === 'conversation' ? id : undefined)
  const project = usePullRequestProject(session?.projectId ?? '', Boolean(session?.isOwner))
  return enabled && session?.isOwner && project.data?.repo ? <SessionWatched session={session}>{children}</SessionWatched> : null
}

type Watching = NonNullable<ReturnType<typeof useSessionWatch>>

function SessionWatched({ session, children }: { session: ConversationDto; children: (found: Watching) => ReactNode }) {
  const tree = useConversationWorktree(session)
  const found = useSessionWatch(session, tree?.pullRequest)
  return found ? children(found) : null
}
