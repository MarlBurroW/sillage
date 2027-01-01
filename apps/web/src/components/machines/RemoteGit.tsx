import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, FilePen, GitBranch, GitCommitHorizontal, Minus, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { GitChangeDto, MachineGitRequest } from '@sillage/protocol'
import { formatCitations, type CodeCitation } from '../../lib/code-citations'
import { formatShortDate } from '../../lib/dates'
import { parseUnifiedDiff } from '../../lib/diff'
import { useTranslate } from '../../lib/i18n'
import { useRemoteCommits, useRemoteGit, useRemotePatch, type RemoteGitStatus } from '../../lib/machine-git'
import { useRemoteFiles, type RemotePanelState } from '../../lib/remote-file-space'
import { DiffHunks } from '../DiffHunks'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, IconButton, Segmented, StateTile, TextArea, cx } from '../ui'

type Scope = RemotePanelState['scope']
type Patch = { title: string; request: Extract<MachineGitRequest, { kind: 'show' | 'diff' }> }
type Change = ReturnType<typeof useRemoteGit>['change']

export default function RemoteGit({ scope, device, writable, insert }: RemotePanelState) {
  const t = useTranslate()
  const { status, change, refresh } = useRemoteGit(scope)
  const [tab, choose] = useState<'changes' | 'history'>('changes')
  const [patch, show] = useState<Patch | null>(null)
  const [review, confirm] = useState<RemoteGitStatus | null>(null)
  const [message, edit] = useState('')
  const repo = status.data
  const working = status.isFetching || change.isPending
  const blocked = !repo || !!status.error || !!repo.operation || !!repo.conflicted.length
  const dirty = repo && (repo.staged.length + repo.unstaged.length + repo.conflicted.length)
  return <>
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 text-sm">
      {patch ? <>
        <IconButton label={t('common.back')} onClick={() => show(null)}><ArrowLeft size={16} /></IconButton>
        <bdi className="min-w-0 flex-1 truncate font-medium" title={patch.title}>{patch.title}</bdi>
      </> : <>
        <GitBranch size={16} aria-hidden />
        <bdi className="min-w-0 flex-1 truncate font-mono text-xs">{repo ? repo.branch ?? repo.head?.slice(0, 8) ?? t('git.header.detached') : t('panel.tab.git')}</bdi>
        {!!repo?.ahead && <span className="inline-flex items-center gap-1 text-xs" title={t('git.header.ahead', { count: repo.ahead })}><ArrowUp size={14} />{repo.ahead}</span>}
        {!!repo?.behind && <span className="inline-flex items-center gap-1 text-xs" title={t('git.header.behind', { count: repo.behind })}><ArrowDown size={14} />{repo.behind}</span>}
      </>}
      <IconButton label={t('git.action.refresh')} disabled={working} onClick={() => { change.reset(); void refresh() }}>
        <RefreshCw size={16} className={working ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>
    </div>
    {!patch && <div className="px-3 py-2">
      <Segmented low fill label={t('panel.tab.git')} value={tab} onChange={choose} options={[
        { value: 'changes', label: t('git.changes.title'), count: dirty || undefined },
        { value: 'history', label: t('panel.tab.history') },
      ]} />
    </div>}
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3" key={patch?.title ?? tab} aria-busy={working}>
      {status.error && <Banner tone="caution">{status.error.message}</Banner>}
      {change.error && !review && <Banner tone="caution">{change.error.message}</Banner>}
      {change.data?.shortHash && !review && <div className="p-2 text-sm text-positive" role="status">{t('git.notice.committed', { hash: change.data.shortHash })}</div>}
      {status.isPending && <Waiting />}
      {patch ? <ShowPatch scope={scope} patch={patch} insert={insert} /> : tab === 'history' && repo ? <History scope={scope} show={show} /> : repo && <>
        {!!(repo.operation || repo.conflicted.length) && <Banner tone="caution">{t('machines.workspace.gitOperation')}</Banner>}
        {!dirty && <StateTile title={t('git.changes.none')} icon={<GitCommitHorizontal />} />}
        {(['conflicted', 'staged', 'unstaged'] as const).map(group => {
          const included = group === 'staged'
          const rows = repo[group]
          if (!rows.length) return null
          return <section key={group} className="mb-2">
            <h3 className="flex items-center gap-2 px-2 py-1 text-xs font-medium text-ink-soft">
              {t(group === 'conflicted' ? 'git.changes.conflicted' : included ? 'git.changes.in' : 'git.changes.out')}
              <span className="tabular-nums">{rows.length}</span>
            </h3>
            {rows.map(item => <ChangedFile key={item.path} item={item} included={included}
              disabled={working} change={writable && !blocked ? change : null} revision={repo.revision} show={show} />)}
          </section>
        })}
      </>}
    </div>
    {repo && writable && !blocked && tab === 'changes' && !patch && repo.staged.length > 0 &&
      <div className="border-t border-line p-3">
        <Button size="sm" className="w-full" disabled={working} onClick={() => { change.reset(); confirm(repo) }}>
          <GitCommitHorizontal size={16} />{t(repo.staged.length === 1 ? 'git.commit.files.one' : 'git.commit.files.many', { count: repo.staged.length })}
        </Button>
      </div>}
    {review && <FormDialog open title={t('machines.workspace.gitConfirm', { name: device })} onOpenChange={() => { edit(''); confirm(null) }}
      initialFocus="field" busy={change.isPending} submitDisabled={!message.trim() || blocked || review.revision !== repo?.revision}
      submitLabel={t('git.commit.submit')} onSubmit={() => change.mutate({ kind: 'commit', revision: review.revision, message }, {
        onSuccess: () => { edit(''); confirm(null) },
      })}>
      <div className="flex items-center gap-2 text-sm"><GitBranch size={16} /><bdi className="truncate">{review.branch ?? review.head?.slice(0, 8)}</bdi></div>
      <ul className="max-h-36 overflow-y-auto break-all font-mono text-xs">{review.staged.map(item => <li key={item.path}>{item.path}</li>)}</ul>
      <TextArea rows={4} maxLength={8192} aria-label={t('git.commit.message')} placeholder={t('git.commit.message')} value={message} onChange={event => edit(event.target.value)} />
      {(review.revision !== repo?.revision || change.error) && <Banner tone="caution">
        {change.error?.message ?? t('machines.workspace.gitChanged')}
      </Banner>}
    </FormDialog>}
  </>
}

function ChangedFile({ item, included, show, change, revision, disabled }: {
  item: GitChangeDto; included: boolean; show: (patch: Patch) => void; change: Change | null; revision: string; disabled: boolean
}) {
  const t = useTranslate()
  const space = useRemoteFiles()
  const { path, kind } = item
  const { dir, name } = splitPath(path)
  const mark = CHANGE_KINDS[kind]
  const area = included ? 'staged' : kind === 'untracked' ? 'untracked' : 'unstaged'
  return <div className="flex min-h-10 items-center rounded-md px-1 hover:bg-surface-high focus-within:bg-surface-high">
    <button className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md p-1 text-left text-sm phone:min-h-11" type="button" disabled={kind === 'conflicted'}
      onClick={() => show({ title: path, request: { kind: 'diff', area, path } })} title={path}>
      <span className={cx('w-4 shrink-0 text-center font-mono text-xs font-semibold', mark.tone)} aria-label={t(mark.label)}>{mark.letter}</span>
      <span className="min-w-0 flex-1"><bdi className="block truncate">{name}</bdi>
        {(dir || item.oldPath) && <bdi className="block truncate text-xs text-ink-soft">
          {item.oldPath ? t('git.changes.renamedFrom', { path: item.oldPath }) : dir}
        </bdi>}</span>
      {item.added !== null && <span className="text-xs text-positive tabular-nums">+{item.added}</span>}
      {item.removed !== null && <span className="text-xs text-critical tabular-nums">−{item.removed}</span>}
    </button>
    {space && kind !== 'deleted' && <IconButton label={t('git.changes.open')} onClick={() => space.open({ source: 'project', path })}><FilePen size={16} /></IconButton>}
    {change && <IconButton label={t(included ? 'machines.workspace.gitUnstage' : 'machines.workspace.gitPrepare', { path })}
      disabled={disabled} onClick={() => change.mutate({ kind: included ? 'unstage' : 'stage', path, revision })}>
      {included ? <Minus size={16} /> : <Plus size={16} />}
    </IconButton>}
  </div>
}

function History({ scope, show }: { scope: Scope; show: (patch: Patch) => void }) {
  const t = useTranslate()
  const read = useRemoteCommits(scope)
  const commits = read.data?.pages.flatMap(page => page.commits)
  return <>
    {read.isPending && <Waiting />}
    {read.error && <Banner tone="caution">{read.error.message}</Banner>}
    {commits?.length === 0 && <StateTile title={t('machines.workspace.gitHistoryEmpty')} icon={<GitCommitHorizontal />} />}
    {commits?.map(item => <button key={item.hash} type="button" className="flex min-h-11 w-full items-center gap-2 rounded-md p-2 text-left hover:bg-surface-high"
      onClick={() => show({ title: item.subject || item.shortHash, request: { kind: 'show', hash: item.hash } })}>
      <span className="min-w-0 flex-1">
        <bdi className="block truncate text-sm font-medium">{item.subject || item.shortHash}</bdi>
        <span className="block truncate text-xs text-ink-soft"><span className="font-mono">{item.shortHash}</span> · {item.author} · {formatShortDate(item.ts)}</span>
      </span>
      <ChevronRight size={14} aria-hidden />
    </button>)}
    {read.hasNextPage && <Button variant="ghost" size="sm" className="w-full" disabled={read.isFetching} onClick={() => void read.fetchNextPage()}>{t('machines.workspace.gitMore')}</Button>}
  </>
}

function ShowPatch({ patch, scope, insert }: { patch: Patch; scope: Scope; insert?: (text: string) => void }) {
  const t = useTranslate()
  const read = useRemotePatch(scope, patch.request)
  // A generated file can have hundreds of thousands of short lines. Only render
  // as many rows (and syntax highlighters) as the reader asks for.
  const [limit, setLimit] = useState(500)
  const { files, visible, more } = useMemo(() => {
    const lines = (read.data?.patch ?? '').split('\n', limit + 1)
    const more = lines.length > limit
    if (more) lines.pop()
    const visible = lines.join('\n')
    return { files: parseUnifiedDiff(visible), visible, more }
  }, [read.data, limit])
  const cite = insert && ((entry: CodeCitation) => insert(formatCitations([entry], {
    on: ref => t('citations.message.on', { ref }), before: t('citations.message.before'),
  })))
  if (read.error) return <Banner tone="caution">{read.error.message}</Banner>
  if (!read.data) return <Waiting />
  return <div className="min-w-0 pt-2">
    {read.data.truncated && <Banner tone="caution">{t('changes.diff.truncated')}</Banner>}
    {files.some(file => file.hunks.length) ? files.map((file, i) => <section key={i}>
      <h3 className="break-all py-2 font-mono text-xs font-medium">{file.path}</h3>
      <DiffHunks hunks={file.hunks} path={file.path} wrap citable={cite} />
    </section>) : <pre className="whitespace-pre-wrap break-all p-2 text-xs">{visible || t('git.changes.diffEmpty')}</pre>}
    {more && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 500)}>{t('machines.workspace.gitLines')}</Button>}
  </div>
}

function Waiting() {
  const t = useTranslate()
  return <div role="status" className="p-3 text-sm text-ink-soft">{t('machines.loading')}</div>
}
