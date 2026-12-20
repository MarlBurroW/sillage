import * as Dialog from '@radix-ui/react-dialog'
import {
  CircleCheck, CircleDashed, CirclePause, CircleX, Clock, ExternalLink, GitMerge, GitPullRequest,
  GitPullRequestClosed, History, Pause, Play, Settings2, Square, X,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  conversationPath, watchPullRequestSchema, type PullRequestWatchDto as Watch,
} from '@sillage/protocol'
import { formatDateTime, formatMoment } from '../../lib/dates'
import { translate, useTranslate } from '../../lib/i18n'
import { useChangePullRequestWatch, usePullRequestProject, useWatchPullRequest, watching } from '../../lib/pull-requests'
import { Badge, Banner, Button, ConfirmDialog, Field, IconButton, Select, cx } from '../ui'
import { GitHubAccessHint } from './PullRequestSettings'

export function watchStatus(watch: Watch) {
  return watch.merge ? translate(`pr.merge.${watch.merge}`) : translate(`pr.state.${watch.state}`)
}

function checkStatus(watch: Watch) {
  return watch.checks === 'none' || watch.checks === 'unknown'
    ? translate(`pr.checks.${watch.checks}`) : translate(`worktrees.pr.checks.${watch.checks}`)
}

export function WatchIcon({ watch, size = 15 }: { watch?: Watch; size?: number }) {
  const Icon = !watch ? GitPullRequest : watch.state === 'paused' ? CirclePause : watch.state === 'merged' ? GitMerge
    : watch.state === 'closed' || watch.state === 'stopped' ? GitPullRequestClosed : GitPullRequest
  return <Icon size={size} className={cx('shrink-0', watch?.issue || watch?.state === 'paused' ? 'text-caution'
    : watch?.state === 'active' ? 'text-accent' : 'text-ink-faint')} />
}

export function WatchChecks({ watch, compact }: { watch: Watch; compact?: boolean }) {
  const Icon = { failure: CircleX, success: CircleCheck, pending: Clock, none: CircleDashed, unknown: CircleDashed }[watch.checks]
  const label = checkStatus(watch)
  return <span className="inline-flex items-center gap-1 text-xs text-ink-soft" title={label}>
    <Icon size={13} className={cx('shrink-0', watch.checks === 'failure' && 'text-critical', watch.checks === 'success' && 'text-positive')} />
    <span className={compact ? 'sr-only' : undefined}>{label}</span>
  </span>
}

function WatchActions({ watch }: { watch: Watch }) {
  const t = useTranslate()
  const [confirm, setConfirm] = useState(false)
  const update = useChangePullRequestWatch()
  const { id } = watch
  const pause = watch.state === 'active'
  return <>
    {update.error ? <Banner>{update.error.message}</Banner> : null}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button size="sm" variant="secondary" disabled={update.isPending} icon={pause ? <Pause size={14} /> : <Play size={14} />}
        onClick={() => update.mutate({ id, action: pause ? 'pause' : 'resume' })}>{t(pause ? 'pr.pause' : 'pr.resume')}</Button>
      <Button size="sm" variant="danger" disabled={update.isPending} icon={<Square size={13} />}
        onClick={() => setConfirm(true)}>{t('pr.stop')}</Button>
    </div>
    <ConfirmDialog title={t('pr.stop.title')} confirmLabel={t('pr.stop')} tone="critical" open={confirm} onOpenChange={setConfirm}
      busy={update.isPending} onConfirm={() => update.mutate({ id, action: 'stop' }, { onSettled: () => setConfirm(false) })}>
      {t('pr.stop.hint')}
    </ConfirmDialog>
  </>
}

function WatchDetails({ watch, showSession }: { watch: Watch; showSession: boolean }) {
  const t = useTranslate()
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <a target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 font-medium text-accent hover:underline" href={watch.url}>
        <span className="truncate">{watch.repo}#{watch.number}</span><ExternalLink className="shrink-0" size={13} />
      </a>
      <Badge icon={<WatchIcon watch={watch} size={13} />}>{watchStatus(watch)}</Badge>
      {watch.draft ? <Badge>{t('worktrees.pr.draft')}</Badge> : null}
    </div>
    {watch.branch ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 truncate font-mono text-xs text-ink-soft" title={watch.head ?? undefined}>{watch.branch} → {watch.base}</span>
      <WatchChecks watch={watch} />
    </div> : null}
    {showSession ? <Link className="truncate text-accent hover:underline" to={conversationPath({ id: watch.conversationId, projectId: watch.projectId })}>
      {watch.conversationTitle || t('pr.session')}
    </Link> : null}
    <div className="flex items-center justify-between gap-2 text-xs text-ink-faint">
      {watch.checkedAt ? <><span>{t('pr.lastCheck')}</span><span>{formatDateTime(watch.checkedAt)}</span></> : t('pr.firstCheck')}
    </div>
    {watch.issue ? <Banner tone="caution">{t(`pr.issue.${watch.issue}`)}
      {watch.issue === 'access' ? <> <Link className="underline" to="/settings/git">{t('settings.section.git')}</Link></> : null}
    </Banner> : null}
    {watching(watch) ? <WatchActions key={watch.id} watch={watch} /> : null}
    <section className="border-t border-line pt-3">
      <h3 className="flex items-center gap-2 font-medium"><History size={15} />{t('pr.history')}</h3>
      <ol className="mt-2 divide-y divide-line">
        {watch.history.slice().reverse().map(({ at, action, head, events, issue }, index) => (
          <li key={index} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1 py-2 text-xs">
            <span className="font-medium text-ink-soft">
              {t(action === 'started' && watch.automatic ? 'pr.history.auto' : `pr.history.${action}`)}
              {head ? <span className="ml-2 font-mono font-normal text-ink-faint" title={head}>{head.slice(0, 7)}</span> : null}
            </span>
            <time className="text-ink-faint tabular-nums" title={formatDateTime(at)} dateTime={new Date(at).toISOString()}>{formatMoment(at)}</time>
            {events?.length || issue ? <span className="col-span-2 text-ink-soft">
              {issue ? t(`pr.issue.${issue}`) : events?.map((event) => t(`pr.event.${event}`)).join(' · ')}
            </span> : null}
          </li>
        ))}
      </ol>
    </section>
  </>
}

interface Session { projectId: string; conversationId: string; suggested?: string }

function StartWatch({ session, onStarted }: { session: Session; onStarted: (id: string) => void }) {
  const t = useTranslate()
  const [url, setUrl] = useState(session.suggested ?? '')
  const project = usePullRequestProject(session.projectId)
  const start = useWatchPullRequest()
  const valid = watchPullRequestSchema.safeParse({ url }).success
  if (project.error) return <Banner>{project.error.message}</Banner>
  if (!project.data) return <p role="status">{t('pr.loading')}</p>
  if (!project.data.repo) return <Banner tone="caution">{t('pr.noRepo')}</Banner>
  return <form className="flex flex-col gap-3" onSubmit={(event) => {
    event.preventDefault()
    if (valid) start.mutate({ url, conversationId: session.conversationId, projectId: session.projectId }, { onSuccess: ({ id }) => onStarted(id) })
  }}>
    {!project.data.connected ? <GitHubAccessHint /> : null}
    <Field type="url" label={t('pr.watchUrl')} value={url} onChange={(e) => setUrl(e.target.value)}
      placeholder={`https://github.com/${project.data.repo}/pull/42`} error={url && !valid ? t('pr.watchInvalid') : undefined} required />
    <div className="flex flex-wrap justify-between gap-2 text-sm text-ink-soft">
      <span>{t('pr.autonomy')}</span><strong>{t(`pr.autonomy.${project.data.settings.autonomy}`)}</strong>
    </div>
    {start.error ? <Banner>{start.error.message}</Banner> : null}
    <Button className="self-end" type="submit" disabled={!valid || !project.data.connected} busy={start.isPending}>{t('pr.start')}</Button>
  </form>
}

export function WatchDialog({ watches, initial, session, onClose }: {
  watches: Watch[]
  initial?: string
  session?: Session
  onClose: () => void
}) {
  const t = useTranslate()
  const [selected, setSelected] = useState(initial ?? 'new')
  const watch = watches.find((entry) => entry.id === selected)
  const projectId = session?.projectId ?? watch?.projectId
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
      <Dialog.Content aria-describedby={undefined}
        className="surface fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(30rem,95vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-line shadow-pop">
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
          <GitPullRequest size={16} className="shrink-0 text-accent" />
          <Dialog.Title className="flex-1 text-[0.9375rem] font-semibold tracking-tight">{t('pr.title')}</Dialog.Title>
          <Dialog.Close asChild><IconButton label={t('common.close')} size="sm"><X size={17} /></IconButton></Dialog.Close>
        </header>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain p-4 text-sm [&>*]:shrink-0">
          {session && watches.length ? <Select placeholder={t('pr.watches')} value={selected} onChange={setSelected} options={[
            ...watches.map((entry) => ({ value: entry.id, label: `#${entry.number} · ${watchStatus(entry)}`, icon: <WatchIcon watch={entry} /> })),
            { value: 'new', label: t('pr.watch') },
          ]} /> : null}
          {watch ? <WatchDetails watch={watch} showSession={!session} />
            : session ? <StartWatch session={session} onStarted={setSelected} /> : null}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-ink-soft">
          {projectId ? <Link className="inline-flex items-center gap-1 hover:underline" onClick={onClose} to={`/p/${projectId}?section=pullRequests`}>
            <Settings2 size={14} />{t('pr.project')}
          </Link> : null}
          {session ? <Link className="hover:underline" to="/automations?tab=pulls">{t('pr.list')}</Link> : null}
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
