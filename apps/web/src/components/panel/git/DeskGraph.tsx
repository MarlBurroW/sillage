import { ChevronDown, Copy, CopyCheck, Ellipsis, GitCommitHorizontal, GitMerge, Tag, X } from 'lucide-react'
import { useMemo, useRef } from 'react'
import type { CommitDto, GitChangeKind, GitRepoStatusDto } from '@sillage/protocol'
import { useCopy } from '../../../lib/clipboard'
import { useCommitDiff } from '../../../lib/commits'
import { copyAndSay } from '../../../lib/copy-said'
import { formatDateTime, relativeDate } from '../../../lib/dates'
import { parseUnifiedDiff, type DiffFile } from '../../../lib/diff'
import { graphColor, type GraphRow } from '../../../lib/git-graph'
import { useTranslate } from '../../../lib/i18n'
import { useNow } from '../../../lib/now'
import { useRovingIn } from '../../../lib/roving-focus'
import { Button, IconButton, LoadFailed, Menu, MenuChoices, MenuItem, StateTile, StripSearch, Tooltip } from '../../ui'
import { LinesMenu } from '../LinesMenu'
import { Changed, ToolBones } from '../ToolLine'
import { splitPath } from './change-kind'
import { CommitMenuItems } from './CommitMenuItems'
import { useGitPane } from './context'
import { DiffBody, DiffScroll } from './DiffScroll'
import { GraphRail } from './GraphRail'
import { useCommitGraph, type CommitActions } from './use-commits'
import { useDiffScroll, type ScrolledFile } from './use-diff-scroll'

/**
 * The graph, and the commit one opened under it, or beside it where there is room. A search dims
 * what does not match rather than taking it away: the lines between commits stay whole.
 */
export function DeskGraph({ repo, onNewBranch }: { repo: GitRepoStatusDto; onNewBranch: (from: CommitDto) => void }) {
  const t = useTranslate()
  // Ages move with time even when the panel around stays still.
  useNow()
  const { scope } = useGitPane()
  const { commits, list, graph, all, showAll, search, setSearch, query, matches, selected, select, more, capped, actionsOf, dialog } = useCommitGraph(repo)
  const rows = useRef<HTMLDivElement>(null)
  useRovingIn(rows, { rows: '.git-commit', others: true })
  const { error, isPending, isFetching } = commits
  // From a menu that closes, a short message says what was copied: here nothing else would.
  const actions = (commit: CommitDto): CommitActions => ({
    ...actionsOf(commit),
    onCopy: () => copyAndSay(commit.hash, t('git.commits.copied'), 'commit'),
    onBranch: () => onNewBranch(commit),
  })
  const menuOf = (hash: string) => {
    const commit = list.find((entry) => entry.hash === hash)
    return commit ? <CommitMenuItems kind="context" actions={actions(commit)} isHead={commit.hash === repo.head?.hash} /> : null
  }
  const close = () => {
    const line = rows.current?.querySelector<HTMLElement>('.git-commit[data-current] .git-commit-open')
    select(null)
    line?.focus({ preventScroll: true })
  }

  return (
    <>
      <div className="git-head">
        <StripSearch label={t('git.graph.search')} value={search} onChange={setSearch} />
        <span className="min-w-0 flex-1 truncate text-right text-xs text-ink-faint tabular-nums" aria-live="polite">{query ? t('git.graph.count', { count: list.filter(matches).length }) : null}</span>
        <Menu trigger={<Button size="low" variant="ghost" aria-label={`${t('git.graph.scope')} : ${t(all ? 'git.graph.all' : 'git.graph.current')}`}>{t(all ? 'git.graph.all' : 'git.graph.current')}<ChevronDown size={12} aria-hidden="true" className="text-ink-faint" /></Button>}>
          <MenuChoices label={t('git.graph.scope')} value={all ? 'all' : 'current'} onChange={(value) => showAll(value === 'all')}
            options={[{ value: 'all', label: t('git.graph.all') }, { value: 'current', label: t('git.graph.current') }]} />
        </Menu>
      </div>
      {isPending ? <ToolBones rows={6} />
        : error && list.length === 0 ? <LoadFailed title={t('git.commits.failed')} error={error} retry={() => commits.refetch()} />
          : list.length === 0 ? <StateTile icon={<GitCommitHorizontal size={22} />} title={t('git.header.unborn')} text={t('git.graph.none')} />
            : (
              <div className="git-graph" data-open={selected ? '' : undefined}>
                <div ref={rows} className="git-rows" role="group" aria-label={t('git.graph.history')} data-git-scroll>
                  <LinesMenu line="data-git-commit" menu={menuOf}>
                    <div style={{ minWidth: graph.width * 18 + 230 }}>
                      {list.map((commit, index) => (
                        <CommitLine key={commit.hash} commit={commit} row={graph.rows[index]!} width={graph.width} head={commit.hash === repo.head?.hash}
                          current={selected?.hash === commit.hash} dim={!matches(commit)} onOpen={() => select((hash) => (hash === commit.hash ? null : commit.hash))} />
                      ))}
                      {more ? <p className="git-rows-end"><Button size="low" variant="ghost" busy={isFetching} onClick={more}>{t('changes.commits.more')}</Button></p> : null}
                      {capped ? <p className="git-rows-end">{t('git.graph.limit')}</p> : null}
                    </div>
                  </LinesMenu>
                </div>
                {selected ? <CommitDetail key={selected.hash} commit={selected} color={graphColor(graph.rows[list.indexOf(selected)]!.color)} scope={scope} actions={actions(selected)} head={selected.hash === repo.head?.hash} onClose={close} /> : null}
              </div>
            )}
      {dialog}
    </>
  )
}

/** A commit many branches start from still says its hash and who made it; its details name them all. */
const SHOWN_REFS = 2

function CommitLine({ commit, row, width, head, current, dim, onOpen }: { commit: CommitDto; row: GraphRow; width: number; head: boolean; current: boolean; dim: boolean; onOpen: () => void }) {
  const t = useTranslate()
  return (
    <div className="git-commit" data-git-commit={commit.hash} data-current={current ? '' : undefined} data-dim={dim ? '' : undefined}>
      <GraphRail row={row} width={width} head={head} />
      <button type="button" className="git-commit-open" data-git-select aria-expanded={current} aria-current={current ? 'true' : undefined} title={commit.subject} onClick={onOpen}>
        <span className="git-commit-title">
          {commit.parents.length > 1 ? <GitMerge size={14} role="img" aria-label={t('git.graph.merge', { count: commit.parents.length })} className="shrink-0 text-ink-faint" /> : null}
          <span className="truncate">{commit.subject}</span>
        </span>
        <span className="git-commit-about">
          {head && commit.refs.length === 0 ? <span className="font-mono" style={{ color: graphColor(row.color) }}>HEAD</span> : null}
          {commit.refs.slice(0, SHOWN_REFS).map((ref) => <Ref key={ref} name={ref} color={graphColor(row.color)} />)}
          {commit.refs.length > SHOWN_REFS ? <span className="shrink-0" title={commit.refs.slice(SHOWN_REFS).join('\n')}>+{commit.refs.length - SHOWN_REFS}</span> : null}
          <span className="shrink-0 font-mono">{commit.shortHash}</span>
          <span className="truncate">{commit.author}</span>
        </span>
      </button>
      <span className="git-commit-when">{relativeDate(commit.ts)}</span>
    </div>
  )
}

/** A branch, here or on a remote, in the colour of its line; a tag has its own mark. */
function Ref({ name, color }: { name: string; color: string }) {
  const tag = name.startsWith('tag: ')
  const label = tag ? name.slice('tag: '.length) : name
  return <span className="git-commit-ref" data-short={label.length <= 12 ? '' : undefined} title={label} style={{ color: tag ? 'var(--sg-caution-text)' : color }}>{tag ? <Tag aria-hidden="true" /> : null}<span className="truncate">{label}</span></span>
}

const KINDS: Record<DiffFile['status'], GitChangeKind> = { added: 'added', removed: 'deleted', renamed: 'renamed', modified: 'modified', binary: 'modified' }

/** One commit: who made it and when, its hash to copy, what one can do from it, then all it changed. */
function CommitDetail({ commit, color, scope, actions, head, onClose }: { commit: CommitDto; color: string; scope: string; actions: CommitActions; head: boolean; onClose: () => void }) {
  const t = useTranslate()
  const { state, copy } = useCopy()
  const { data, error, isPending, refetch } = useCommitDiff(scope, commit.hash, true)
  const parsed = useMemo(() => (data ? parseUnifiedDiff(data.patch) : []), [data])
  // Its figures come from git rather than from lines that may be cut short.
  const files = useMemo<ScrolledFile[]>(() => parsed.map((file) => {
    const counted = data?.files.find((entry) => entry.path === file.path)
    return { id: file.path, path: file.path, kind: KINDS[file.status], added: counted?.added ?? file.added, removed: counted?.removed ?? file.removed }
  }), [parsed, data])
  const lines = useMemo(() => {
    const byPath = new Map(parsed.map((file) => [file.path, file]))
    return (file: ScrolledFile) => <DiffBody path={file.path} loading={false} error={null} file={byPath.get(file.path) ?? null} />
  }, [parsed])
  const ids = useMemo(() => files.map((file) => file.id), [files])
  const scrolling = useDiffScroll(ids)
  const added = data?.files.reduce((sum, file) => sum + file.added, 0) ?? 0
  const removed = data?.files.reduce((sum, file) => sum + file.removed, 0) ?? 0
  const count = t(files.length > 1 ? 'changes.files.countMany' : 'changes.files.countOne', { count: files.length })
  const when = `${commit.author}, ${formatDateTime(commit.ts, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: 'numeric' })}`

  return (
    <section className="git-detail" aria-label={t('git.graph.details')} data-git-inspector>
      <div className="tool-head">
        <Tooltip label={t(state === 'copied' ? 'git.commits.copied' : 'git.commits.copyHash')}>
          <button type="button" className="git-hash" aria-label={`${t('git.commits.copyHash')}, ${commit.shortHash}`} onClick={() => copy(commit.hash)}>{commit.shortHash}{state === 'copied' ? <CopyCheck size={12} className="text-positive" /> : <Copy size={12} />}</button>
        </Tooltip>
        <span className="min-w-0 flex-1 truncate" title={when}>{when}</span>
        <Menu trigger={<IconButton size="sm" label={t('git.commits.actions', { hash: commit.shortHash })}><Ellipsis size={16} /></IconButton>}><CommitMenuItems actions={actions} isHead={head} /></Menu>
        <IconButton size="sm" label={t('git.graph.close')} onClick={onClose}><X size={16} /></IconButton>
      </div>
      {isPending ? <ToolBones rows={4} /> : error ? <LoadFailed title={t('git.commit.unreadable')} error={error} retry={() => refetch()} /> : (
        <DiffScroll files={files} label={t('git.graph.details')} scrolling={scrolling} before={
          <div className="git-detail-about">
            <h3 className="git-detail-title">{commit.subject}</h3>
            <p className="git-detail-facts">
              {files.length > 1 ? (
                // Many files, one scroll: this is the way to the one looked for.
                <Menu align="start" scrollable trigger={<Button size="low" variant="ghost" aria-label={`${count}, ${t('git.commits.goTo')}`}>{count}<ChevronDown size={12} aria-hidden="true" className="text-ink-faint" /></Button>}>
                  {files.map((file) => <MenuItem key={file.id} onSelect={() => scrolling.show(file.id)}><FileName path={file.path} /></MenuItem>)}
                </Menu>
              ) : <span>{files.length === 0 ? t('changes.commits.diffEmpty') : count}</span>}
              {added || removed ? <span className="flex gap-2"><Changed added={added} removed={removed} /></span> : null}
              {commit.parents.length > 1 ? <span className="flex items-center gap-1.5"><GitMerge size={14} aria-hidden="true" />{t('git.graph.merge', { count: commit.parents.length })}</span> : null}
              {commit.refs.map((ref) => <Ref key={ref} name={ref} color={color} />)}
            </p>
            {data?.truncated ? <p className="git-detail-facts text-caution">{t('changes.diff.truncated')}</p> : null}
          </div>
        }>{lines}</DiffScroll>
      )}
    </section>
  )
}

function FileName({ path }: { path: string }) {
  const { dir, name } = splitPath(path)
  return <span className="block max-w-96 truncate" title={path}>{name}{dir ? <span className="ml-2 text-ink-faint">{dir.replace(/\/$/, '')}</span> : null}</span>
}
