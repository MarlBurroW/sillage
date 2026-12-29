import '../../styles/automations.css'
import { ArrowRight, ExternalLink, Layers, Pause, Play, SlidersHorizontal } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, watchPullRequestSchema, type PullRequestWatchDto as Watch } from '@sillage/protocol'
import { useAllConversations } from '../../lib/conversations'
import { formatDateTime, formatMoment, relativeDate } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useChangePullRequestWatch, usePullRequestProject, useWatchPullRequest, watching } from '../../lib/pull-requests'
import { AgentIcon } from '../AgentIcon'
import { Button, Count, Field, PageNotice, Select, Tag, Tooltip, buttonClass } from '../ui'
import * as Sheet from '../ui/Sheet'
import type { WatchDialogProps, WatchSession } from './WatchDialog'
import { WatchIcon, WatchMark, checkStatus, watchStatus } from './watch-marks'

/** « + follow one », where a session already follows others. */
const NEW = 'new'

/**
 * A followed pull request, on every screen but a phone's: why it waits with the way out, what it is
 * at, its story, and at the foot what one can do of it. From a conversation, it also starts one.
 */
export function WatchWindow({ watches, initial, session, onClose }: WatchDialogProps) {
  const t = useTranslate()
  const [selected, setSelected] = useState(initial ?? NEW)
  const watch = watches.find((entry) => entry.id === selected)
  const choice = session && watches.length > 0 ? (
    <Select label={t('pr.watches')} value={selected} onChange={setSelected} options={[
      ...watches.map((entry) => ({ value: entry.id, label: `${entry.repo}#${entry.number}`, hint: watchStatus(entry), icon: <WatchIcon watch={entry} size={16} /> })),
      { value: NEW, label: t('pr.watch') },
    ]} />
  ) : null
  if (watch) return <Followed key={watch.id} watch={watch} session={session} choice={choice} onClose={onClose} />
  return session ? <Start session={session} choice={choice} onStarted={setSelected} onClose={onClose} /> : null
}

function Followed({ watch, session, choice, onClose }: { watch: Watch; session?: WatchSession; choice: ReactNode; onClose: () => void }) {
  const t = useTranslate()
  const update = useChangePullRequestWatch()
  const [stopping, setStopping] = useState(false)
  const safe = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { if (stopping) giveFocus(safe.current) }, [stopping])
  const { data: conversations } = useAllConversations()
  const agent = conversations?.find((entry) => entry.id === watch.conversationId)?.agent
  const paused = watch.state === 'paused'
  const place = conversationPath({ id: watch.conversationId, projectId: watch.projectId })
  const history = [...watch.history].reverse()
  const low = buttonClass({ variant: 'secondary', size: 'low' })
  const way = watch.issue === 'access' ? <Link className={low} to="/settings/git">{t('automations.followed.fix.access')}</Link>
    : watch.issue === 'attempts' || watch.issue === 'delivery' || watch.issue === 'archived' ? <Link className={low} to={place} onClick={onClose}>{t(watch.issue === 'attempts' ? 'automations.followed.fix.attempts' : 'pr.session')}</Link>
    : watch.issue === 'disabled' || watch.issue === 'moved' ? null
    : watch.issue ? <a className={low} href={watch.url} target="_blank" rel="noreferrer">{t('automations.followed.fix.pull')}</a> : null

  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="form" dirty={false} data-watch-window={watch.id}
        onEscapeKeyDown={(event) => { if (stopping) { event.preventDefault(); setStopping(false) } }}>
        <Sheet.Header title={`${watch.repo}#${watch.number}`} />
        <Sheet.Body className="flex flex-col gap-5">
          {choice}
          {watch.issue ? <PageNotice box action={way}>{t(`pr.issue.${watch.issue}`)}</PageNotice> : null}
          <dl className="watch-facts">
            <dt>{t('automations.followed.state')}</dt>
            <dd><Tag tone={paused ? 'caution' : watch.state === 'active' ? 'accent' : undefined}>{watchStatus(watch)}</Tag>{watch.draft ? <Tag>{t('worktrees.pr.draft')}</Tag> : null}</dd>
            <dt>{t('automations.followed.checks')}</dt>
            <dd><WatchMark watch={watch} />{checkStatus(watch)}</dd>
            {watch.branch ? <>
              <dt>{t('automations.followed.branch')}</dt>
              <dd className="font-mono text-xs"><span className="truncate">{watch.branch}</span><ArrowRight size={12} aria-hidden className="shrink-0 text-ink-faint" /><span className="shrink-0">{watch.base}</span></dd>
            </> : null}
            {session ? null : <>
              <dt>{t('automations.followed.session')}</dt>
              <dd><Link className="watch-link" to={place} onClick={onClose}>{agent ? <AgentIcon agent={agent} size={14} /> : null}<span className="truncate">{watch.conversationTitle || t('pr.session')}</span></Link></dd>
            </>}
            <dt>{t('pr.lastCheck')}</dt>
            <dd className="tabular-nums">{watch.checkedAt ? <Tooltip label={formatDateTime(watch.checkedAt)}><time dateTime={new Date(watch.checkedAt).toISOString()}>{relativeDate(watch.checkedAt)}</time></Tooltip> : t('pr.firstCheck')}</dd>
          </dl>
          <WatchLinks projectId={watch.projectId} url={watch.url} all={Boolean(session)} onLeave={onClose} />
          <section>
            <h3 className="mb-1.5 flex items-center gap-1 text-13 font-medium text-ink-soft">{t('pr.history')}<Count>{history.length}</Count></h3>
            <ol className="watch-history">
              {history.map(({ at, action, head, events, issue }, index) => (
                <li key={index}>
                  <span className="font-medium text-ink">{t(action === 'started' && watch.automatic ? 'pr.history.auto' : `pr.history.${action}`)}</span>
                  <span className="min-w-0 truncate">{issue ? t(`pr.issue.${issue}`) : events?.map((event) => t(`pr.event.${event}`)).join(', ')}</span>
                  {head ? <Tooltip label={head}><code className="text-ink-faint">{head.slice(0, 7)}</code></Tooltip> : <span />}
                  <Tooltip label={formatDateTime(at)}><time className="text-ink-faint tabular-nums" dateTime={new Date(at).toISOString()}>{formatMoment(at)}</time></Tooltip>
                </li>
              ))}
            </ol>
          </section>
          {update.error ? <PageNotice box tone="critical">{update.error.message}</PageNotice> : null}
        </Sheet.Body>
        {stopping ? (
          <Sheet.Footer status={t('automations.followed.stopAsk')}>
            <Button ref={safe} variant="ghost" onClick={() => setStopping(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" busy={update.isPending} onClick={() => update.mutate({ id: watch.id, action: 'stop' }, { onSettled: () => setStopping(false) })}>{t('pr.stop')}</Button>
          </Sheet.Footer>
        ) : (
          <Sheet.Footer>
            {watching(watch) ? <Tooltip label={t('pr.stop.hint')}><Button variant="danger" className="mr-auto -ml-3" disabled={update.isPending} onClick={() => setStopping(true)}>{t('pr.stop')}</Button></Tooltip> : null}
            <Sheet.Close asChild><Button variant="ghost">{t('common.close')}</Button></Sheet.Close>
            {watching(watch) ? (
              <Button variant="secondary" busy={update.isPending && !stopping} icon={paused ? <Play size={16} /> : <Pause size={16} />} data-first=""
                onClick={() => update.mutate({ id: watch.id, action: paused ? 'resume' : 'pause' })}>{t(paused ? 'pr.resume' : 'pr.pause')}</Button>
            ) : null}
          </Sheet.Footer>
        )}
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** Where to go from here: the rules every follow-up of the project obeys, GitHub, and all of them. */
function WatchLinks({ projectId, url, all, onLeave }: { projectId: string; url?: string; all: boolean; onLeave: () => void }) {
  const t = useTranslate()
  const look = buttonClass({ variant: 'ghost', size: 'low' })
  return (
    <div className="-mx-2 flex flex-wrap gap-1">
      {url ? <a className={look} href={url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden />{t('automations.followed.github')}</a> : null}
      <Link className={look} to={`/p/${projectId}?section=pullRequests`} onClick={onLeave}><SlidersHorizontal size={14} aria-hidden />{t('pr.project')}</Link>
      {all ? <Link className={look} to="/automations?tab=pulls" onClick={onLeave}><Layers size={14} aria-hidden />{t('pr.list')}</Link> : null}
    </div>
  )
}

function Start({ session, choice, onStarted, onClose }: { session: WatchSession; choice: ReactNode; onStarted: (id: string) => void; onClose: () => void }) {
  const t = useTranslate()
  const form = useId()
  const [url, setUrl] = useState(session.suggested ?? '')
  const project = usePullRequestProject(session.projectId)
  const start = useWatchPullRequest()
  const { data } = project
  const valid = watchPullRequestSchema.safeParse({ url }).success
  const able = Boolean(data?.repo && data.connected)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (valid && able && !start.isPending) start.mutate({ url, conversationId: session.conversationId, projectId: session.projectId }, { onSuccess: ({ id }) => onStarted(id) })
  }
  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="form" dirty={url !== (session.suggested ?? '')} busy={start.isPending}>
        <Sheet.Header title={t('pr.watch')} />
        <Sheet.Body className="flex flex-col gap-4">
          {choice}
          {project.error ? <PageNotice box tone="critical">{project.error.message}</PageNotice> : null}
          {data && !data.repo ? <PageNotice box>{t('pr.noRepo')}</PageNotice> : null}
          {data?.repo && !data.connected ? <PageNotice box action={<Link className={buttonClass({ variant: 'secondary', size: 'low' })} to="/settings/git">{t('automations.followed.fix.access')}</Link>}>{t('automations.followed.access')}</PageNotice> : null}
          {data && !data.repo ? null : (
            <form id={form} noValidate className="flex flex-col gap-4" onSubmit={submit}>
              <Field type="url" name="pull-url" label={t('pr.watchUrl')} value={url} onChange={(event) => setUrl(event.target.value)}
                placeholder={`https://github.com/${data?.repo ?? 'org/repo'}/pull/42`} error={url && !valid ? t('pr.watchInvalid') : undefined} />
              {data ? <dl className="watch-facts"><dt>{t('pr.autonomy')}</dt><dd>{t(`pr.autonomy.${data.settings.autonomy}`)}</dd></dl> : null}
            </form>
          )}
          <WatchLinks projectId={session.projectId} all onLeave={onClose} />
          {start.error ? <PageNotice box tone="critical">{start.error.message}</PageNotice> : null}
        </Sheet.Body>
        <Sheet.Footer missing={able && !url ? { text: t('automations.followed.link'), field: 'pull-url' } : null}>
          <Sheet.Close asChild><Button variant="ghost" disabled={start.isPending}>{t('common.cancel')}</Button></Sheet.Close>
          <Button type="submit" form={form} disabled={!valid || !able} busy={start.isPending}>{t('pr.start')}</Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
