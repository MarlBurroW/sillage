import { BrushCleaning, Check, ChevronLeft, ChevronRight, CircleCheck, FilePen, GitCommitHorizontal, GitMerge, Minus, Plus, Undo2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { GitArea, GitChangeDto, GitRepoStatusDto } from '@sillage/protocol'
import { parseCombinedDiff } from '../../../lib/diff'
import { giveFocus } from '../../../lib/focus-ring'
import { useTranslate } from '../../../lib/i18n'
import { modPressed } from '../../../lib/keys'
import { useProjects } from '../../../lib/projects'
import { useRovingFocus } from '../../../lib/roving-focus'
import { capOf } from '../../../lib/shortcuts'
import { ShowOnDiskButton, ShowOnDiskItem } from '../../NativeFiles'
import { Button, ContextMenuItem, ContextMenuSeparator, Count, IconButton, KeyTip, StateTile, StripSearch, TextArea, Tooltip, cx } from '../../ui'
import { WorktreeCleanupDialog } from '../../WorktreeCleanupDialog'
import { LinesMenu } from '../LinesMenu'
import { Changed, ToolHead } from '../ToolLine'
import { CHANGE_KINDS, sharedNames, splitPath } from './change-kind'
import { useGitPane } from './context'
import { DiffBody, DiffScroll } from './DiffScroll'
import { useBaseMerge } from './use-base-merge'
import { useChangeDiff, useChangePage, useCommitChoice, type useChanges } from './use-changes'
import type { useCommitDraft } from './use-commit-draft'
import { heightOf, useDiffScroll, type ScrolledFile } from './use-diff-scroll'

type Draft = ReturnType<typeof useCommitDraft>

const areaOf = (change: GitChangeDto, staged: boolean): GitArea => staged ? 'staged' : change.kind === 'untracked' ? 'untracked' : 'unstaged'
const idOf = (change: GitChangeDto, staged: boolean) => `${staged ? 'staged' : 'unstaged'}:${change.path}`
const filed = (changes: GitChangeDto[], staged: boolean): ScrolledFile[] =>
  changes.map((change) => ({ ...change, id: idOf(change, staged), area: areaOf(change, staged) }))

/** At module level: the same function at each render (`DiffScroll`). */
const lines = (file: ScrolledFile) => <ChangeLines file={file} />

function ChangeLines({ file }: { file: ScrolledFile }) {
  const { data, error, isPending, file: parsed } = useChangeDiff(file.path, file.area ?? 'unstaged')
  const conflict = useMemo(() => (file.kind === 'conflicted' && data ? parseCombinedDiff(data.patch) : null), [file.kind, data])
  return <DiffBody path={file.path} loading={isPending} error={error} file={conflict ?? parsed} truncated={data?.truncated} height={heightOf(file)} />
}

/**
 * What is not committed yet, on the side of the commit it is on, the lines of all of it in one scroll,
 * and the message under both. It is git's own index: what an agent or a hook adds to it shows here.
 */
export function DeskChanges({ repo, changes, draft, message, onStashes }: {
  repo: GitRepoStatusDto
  changes: ReturnType<typeof useChanges>
  draft: Draft
  message: RefObject<HTMLTextAreaElement | null>
  onStashes: () => void
}) {
  const t = useTranslate()
  const { scope, openFile } = useGitPane()
  const { total, setDiscarding } = changes
  const choice = useCommitChoice(repo)
  const conflicted = useChangePage(repo.conflicted)
  const staged = useChangePage(repo.staged)
  const unstaged = useChangePage(repo.unstaged)
  const files = useMemo(() => [...filed(conflicted.shown, false), ...filed(staged.shown, true), ...filed(unstaged.shown, false)],
    [conflicted.shown, staged.shown, unstaged.shown])
  const ids = useMemo(() => files.map((file) => file.id), [files])
  const twins = useMemo(() => sharedNames(files.map((file) => file.path)), [files])
  const scrolling = useDiffScroll(ids)
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-file', others: true })
  const paths = (group: GitChangeDto[]) => group.map((change) => change.path)

  const row = (side: 'staged' | 'unstaged', keys: (change: GitChangeDto) => ReactNode) => (change: GitChangeDto) => {
    const id = idOf(change, side === 'staged')
    return <FileLine key={`${id}\0${change.oldPath ?? ''}`} id={id} change={change} twins={twins} current={scrolling.reading === id} moving={choice.checked(side, change.path) !== (side === 'staged')} onOpen={() => scrolling.show(id)} keys={keys(change)} />
  }

  /** What its keys do, and what the lines beside offer of it. */
  const menuOf = (id: string) => {
    const file = files.find((entry) => entry.id === id)
    if (!file) return null
    const side = file.area === 'staged' ? 'staged' : 'unstaged'
    const conflicted = file.kind === 'conflicted'
    return (
      <>
        <ContextMenuItem icon={conflicted ? <Check size={16} /> : side === 'staged' ? <Minus size={16} /> : <Plus size={16} />} onSelect={() => choice.move(side, [file.path])}>
          {t(conflicted ? 'git.changes.resolve' : side === 'staged' ? 'git.changes.takeOut' : 'git.changes.putIn')}
        </ContextMenuItem>
        {file.kind === 'deleted' ? null : <>
          {openFile ? <ContextMenuItem icon={<FilePen size={16} />} onSelect={() => openFile(file.path)}>{t('git.changes.open')}</ContextMenuItem> : null}
          <ShowOnDiskItem kind="context" path={file.path} scope={scope} />
        </>}
        {side === 'staged' || conflicted ? null : <>
          <ContextMenuSeparator />
          <ContextMenuItem icon={<Undo2 size={16} />} tone="critical" onSelect={() => setDiscarding(repo.unstaged.filter((change) => change.path === file.path))}>{t('git.changes.discard')}</ContextMenuItem>
        </>}
      </>
    )
  }

  return (
    <>
      {total === 0 ? <div className="tool-scroll"><Nothing repo={repo} onStashes={onStashes} /></div> : (
        <div className="git-review">
          <LinesMenu line="data-change" menu={menuOf}>
            <div ref={list} className="git-files" role="group" aria-label={t('git.changes.title')}>
              {repo.conflicted.length > 0 ? (
                <Group title={t('git.changes.conflicted')} tone="text-critical" changes={repo.conflicted} page={conflicted}>
                  {row('unstaged', (change) => <IconButton size="sm" label={t('git.changes.resolve')} onClick={() => choice.move('unstaged', [change.path])}><Check size={16} /></IconButton>)}
                </Group>
              ) : null}
              {repo.staged.length > 0 ? (
                <Group title={t('git.changes.in')} changes={repo.staged} page={staged}
                  keys={<IconButton size="sm" label={t('git.changes.takeAll')} onClick={() => choice.move('staged', paths(repo.staged))}><Minus size={16} /></IconButton>}>
                  {row('staged', (change) => <IconButton size="sm" label={t('git.changes.takeOut')} onClick={() => choice.move('staged', [change.path])}><Minus size={16} /></IconButton>)}
                </Group>
              ) : null}
              {repo.unstaged.length > 0 ? (
                <Group title={t(repo.staged.length > 0 ? 'git.changes.out' : 'git.changes.modified')} changes={repo.unstaged} page={unstaged} keys={<>
                  <IconButton size="sm" label={t('git.changes.discardOut')} onClick={() => setDiscarding(repo.unstaged)}><Undo2 size={16} /></IconButton>
                  <IconButton size="sm" label={t('git.changes.putAllIn')} onClick={() => choice.move('unstaged', paths(repo.unstaged))}><Plus size={16} /></IconButton>
                </>}>
                  {row('unstaged', (change) => <>
                    <IconButton size="sm" label={t('git.changes.discard')} onClick={() => setDiscarding([change])}><Undo2 size={16} /></IconButton>
                    <IconButton size="sm" label={t('git.changes.putIn')} onClick={() => choice.move('unstaged', [change.path])}><Plus size={16} /></IconButton>
                  </>)}
                </Group>
              ) : null}
            </div>
          </LinesMenu>
          <DiffScroll files={files} label={t('git.changes.lines')} scrolling={scrolling} memory={`git-diffs:${scope}`} scope={scope} onOpenFile={openFile}>{lines}</DiffScroll>
        </div>
      )}
      {total > 0 || draft.amend || draft.message ? <CommitFoot repo={repo} draft={draft} message={message} /> : null}
    </>
  )
}

/** One side of the commit: its head acts on all of it, and holds the search of a long one. */
function Group({ title, tone, changes, page, keys, children }: {
  title: string
  tone?: string
  changes: GitChangeDto[]
  page: ReturnType<typeof useChangePage>
  keys?: ReactNode
  children: (change: GitChangeDto) => ReactNode
}) {
  const t = useTranslate()
  const { query, setQuery, searchable, filtered, shown, start, pageSize, currentPage, lastPage, setPage } = page
  return (
    <section aria-label={title} data-git-change-group>
      <ToolHead><span className={cx('truncate', tone)}>{title}</span><Count>{changes.length}</Count><span className="flex-1" />{keys}</ToolHead>
      {searchable ? <StripSearch label={t('git.changes.search')} value={query} onChange={setQuery} /> : null}
      {shown.map(children)}
      {filtered.length === 0 ? <p className="tool-say">{t('git.changes.noResults')}</p> : null}
      {filtered.length > pageSize ? (
        <div className="git-pages">
          <span className="min-w-0 flex-1 truncate" aria-live="polite">{t('git.changes.range', { start: start + 1, end: Math.min(start + pageSize, filtered.length), total: filtered.length })}</span>
          <IconButton size="sm" label={t('git.changes.previous')} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></IconButton>
          <IconButton size="sm" label={t('git.changes.next')} disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></IconButton>
        </div>
      ) : null}
    </section>
  )
}

/** A file: pressing it brings its lines up; its keys come over the end of the line. */
function FileLine({ id, change, twins, current, moving, onOpen, keys }: { id: string; change: GitChangeDto; twins: ReadonlySet<string>; current: boolean; moving: boolean; onOpen: () => void; keys: ReactNode }) {
  const t = useTranslate()
  const { scope } = useGitPane()
  const kind = CHANGE_KINDS[change.kind]
  const { dir, name } = splitPath(change.path)
  return (
    <div className="tool-file" data-path={change.path} data-change={id} data-current={current ? '' : undefined} data-moving={moving ? '' : undefined}>
      <Tooltip label={change.oldPath ? `${change.oldPath} → ${change.path}` : change.path}>
        <button type="button" className="tool-file-open" aria-current={current ? 'true' : undefined} onClick={onOpen}>
          <span className={cx('tool-letter', kind.tone)} aria-label={t(kind.label)}>{kind.letter}</span>
          {twins.has(name) && dir
            ? <span className="flex min-w-0 flex-1 gap-2"><span className="min-w-0 truncate">{name}</span><span className="git-file-place"><bdi dir="ltr">{dir.replace(/\/$/, '')}</bdi></span></span>
            : <span className="min-w-0 flex-1 truncate">{name}</span>}
          <Changed added={change.added ?? 0} removed={change.removed ?? 0} />
        </button>
      </Tooltip>
      <span className="tool-file-keys">
        {change.kind === 'deleted' ? null : <ShowOnDiskButton path={change.path} scope={scope} />}
        {keys}
      </span>
    </div>
  )
}

/** The message and what it commits: the files chosen, else every one of them. */
function CommitFoot({ repo, draft, message }: { repo: GitRepoStatusDto; draft: Draft; message: RefObject<HTMLTextAreaElement | null> }) {
  const t = useTranslate()
  const { message: text, setMessage, amend, takesAll, pending } = draft
  // Git takes no commit before every conflict is settled: the notice above says how many are left.
  const ready = draft.ready && repo.conflicted.length === 0
  const foot = useRef<HTMLFormElement>(null)
  /** Committed from here: the next message is written at the same place, even when it was its button that was pressed. */
  const sent = useRef(false)
  const submit = () => {
    if (!ready) return
    sent.current = foot.current?.contains(document.activeElement) ?? false
    draft.submit()
  }
  useEffect(() => {
    if (pending || !sent.current) return
    sent.current = false
    if (document.activeElement === document.body || foot.current?.contains(document.activeElement)) giveFocus(message.current, { still: true })
  }, [pending, message])
  // Nothing is left to commit: the foot goes, and the keyboard goes on from the tab it was under.
  useLayoutEffect(() => {
    const node = foot.current
    return () => {
      if (!node?.contains(document.activeElement)) return
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) giveFocus(document.querySelector<HTMLElement>('[role=tab][aria-controls="git-panel"][aria-selected=true]'), { still: true })
      })
    }
  }, [])
  const count = takesAll ? repo.unstaged.length : repo.staged.length
  const label = amend ? t('git.commit.submitAmend')
    : count === 0 ? t('git.commit.submit') : t(count > 1 ? 'git.commit.files.many' : 'git.commit.files.one', { count })
  const send = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || !modPressed(event) || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }
  return (
    <form ref={foot} className="git-foot" data-git-foot onSubmit={(event) => { event.preventDefault(); submit() }}>
      <Tooltip label={t('git.commit.hint')} side="top">
        <TextArea ref={message} rows={1} value={text} onChange={(event) => setMessage(event.target.value)} onKeyDown={send} aria-label={t('git.commit.message')} aria-keyshortcuts="Control+Enter Meta+Enter"
          placeholder={t(amend ? 'git.commit.amending' : 'git.commit.message')} />
      </Tooltip>
      <Tooltip label={<KeyTip label={label} shortcut={`${capOf('mod')} ${capOf('enter')}`} />} side="top">
        <Button type="submit" size="sm" busy={pending} disabled={!ready && !pending}>{label}</Button>
      </Tooltip>
    </form>
  )
}

/** Nothing left here: where the work stands, and what comes next. */
function Nothing({ repo, onStashes }: { repo: GitRepoStatusDto; onStashes: () => void }) {
  const t = useTranslate()
  const found = useBaseMerge(repo)
  const owner = useProjects().data?.some((project) => project.id === found?.projectId && project.isOwner) ?? false
  const [cleaning, setCleaning] = useState(false)
  if (found && found.tree.ahead > 0 && !found.landed) {
    const { branch, base, tree, merge, busy } = found
    return (
      <StateTile icon={<GitCommitHorizontal size={22} />} title={t('git.nothing.title')}
        text={<>{t(tree.ahead > 1 ? 'git.nothing.ahead.many' : 'git.nothing.ahead.one', { branch, count: tree.ahead, base })}{tree.conflicts ? <> {t('worktrees.conflicts', { base })}.</> : null}</>}
        action={merge ? <Button size="sm" variant="secondary" icon={<GitMerge size={16} />} busy={busy} onClick={merge}>{t('git.branches.merge', { current: base })}</Button> : undefined} />
    )
  }
  if (found && (found.landed || (found.tree.state === 'merged' && !found.tree.untouched))) {
    const { branch, base, tree, projectId, landed } = found
    return <>
      <StateTile icon={<GitMerge size={22} />} title={t('git.nothing.title')} text={t('git.nothing.merged', { branch, base })}
        action={owner ? <Button size="sm" variant="secondary" icon={<BrushCleaning size={16} />} busy={landed} onClick={() => setCleaning(true)}>{t('worktrees.clean')}</Button> : undefined} />
      {cleaning ? <WorktreeCleanupDialog projectId={projectId} tree={tree} base={base} onClose={() => setCleaning(false)} /> : null}
    </>
  }
  const stashed = repo.stashCount > 0
  return (
    <StateTile icon={<CircleCheck size={22} />} title={t('git.clean.title')} text={t(stashed ? 'git.clean.stashed' : repo.head ? 'git.clean.text' : 'git.clean.unborn')}
      action={stashed ? <Button size="sm" variant="secondary" onClick={onStashes}>{t(repo.stashCount > 1 ? 'git.clean.stashes' : 'git.clean.stash')}</Button> : undefined} />
  )
}
