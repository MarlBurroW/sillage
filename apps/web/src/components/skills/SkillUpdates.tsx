import { SkillLoading, SkillSpinner } from './SkillLoading'
import { useQueryClient } from '@tanstack/react-query'
import { BookOpen, Check, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { LibrarySkillDto } from '@sillage/protocol'
import { api } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { useApplySkillUpdate, useRefreshSkillSource, useSkillSources } from '../../lib/skill-sources'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, CheckBox, EmptyState, ListBones, ListCard, ListRow, LoadFailed, PageNotice, StateTile, Tag } from '../ui'
import { useSkillPermissions } from './permissions'
import { UpdateDialog } from './UpdateDialog'

/**
 * The updates of a list of skills: what waits, what is chosen, the check of their sources and the
 * update of the chosen ones, one after the other, each answered for by itself.
 */
export function useSkillUpdates(skills: LibrarySkillDto[]) {
  const t = useTranslate()
  const queryClient = useQueryClient()
  const permissions = useSkillPermissions()
  const sources = useSkillSources()
  const refresh = useRefreshSkillSource()
  const apply = useApplySkillUpdate()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [review, setReview] = useState<LibrarySkillDto | null>(null)
  const [busy, setBusy] = useState<'check' | 'apply' | null>(null)
  const [checked, setChecked] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [failedSources, setFailedSources] = useState<Set<string>>(new Set())
  const [completed, setCompleted] = useState(0)
  const [progress, setProgress] = useState({ done: 0, total: 0, name: '' })
  const linked = new Set(skills.map((skill) => skill.origin?.sourceId).filter(Boolean))
  const relevant = (sources.data?.sources ?? []).filter((source) => source.enabled && linked.has(source.id))
  const activeSources = new Set(relevant.map((source) => source.id))
  const pending = skills.filter((skill) => skill.updateAvailable && skill.origin?.sourceId && activeSources.has(skill.origin.sourceId))
  const eligible = (skill: LibrarySkillDto) => !skill.locallyModified && !skill.problem &&
    permissions.canWrite(skill.scope, skill.projectId) && !failedSources.has(skill.origin?.sourceId ?? '')
  const available = pending.filter(eligible)
  const selection = available.filter((skill) => selected.has(skill.id))
  const message = (error: unknown) => error instanceof Error ? error.message : t('skills.batch.error')

  const check = async () => {
    if (busy) return
    setBusy('check')
    setErrors([])
    setCompleted(0)
    setSelected(new Set())
    const failed = new Set<string>()
    setProgress({ done: 0, total: relevant.length, name: '' })
    for (const source of relevant) {
      setProgress((previous) => ({ ...previous, name: source.name }))
      try { await refresh.mutateAsync(source.id) }
      catch (error) {
        failed.add(source.id)
        setErrors((previous) => [...previous, `${source.name} : ${message(error)}`])
      }
      setProgress((previous) => ({ ...previous, done: previous.done + 1 }))
    }
    setFailedSources(failed)
    setChecked(true)
    setBusy(null)
  }

  const update = async () => {
    if (busy) return
    setBusy('apply')
    setErrors([])
    setCompleted(0)
    setProgress({ done: 0, total: selection.length, name: '' })
    // Recheck local state before each write because the list may predate edits.
    for (const skill of selection) {
      setProgress((previous) => ({ ...previous, name: skill.name }))
      try {
        const latest = await api.get<LibrarySkillDto>(`/api/skill-library/${skill.id}`)
        if (latest.locallyModified || latest.problem) throw new Error(t('skills.updates.reviewRequired'))
        if (latest.updateAvailable) {
          await apply.mutateAsync(skill.id)
          setCompleted((count) => count + 1)
        }
        setSelected((previous) => { const next = new Set(previous); next.delete(skill.id); return next })
      } catch (error) {
        setErrors((previous) => [...previous, `${skill.name} : ${message(error)}`])
      }
      setProgress((previous) => ({ ...previous, done: previous.done + 1 }))
    }
    await queryClient.invalidateQueries({ queryKey: ['skill-library'] })
    setBusy(null)
  }

  const toggle = (id: string) => setSelected((previous) => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAll = () => setSelected(selection.length === available.length ? new Set() : new Set(available.map((skill) => skill.id)))
  return { permissions, sources, linked: linked.size, relevant, pending, eligible, available, selected, selection, toggle, toggleAll, review, setReview, busy, checked, errors, completed, progress, check, update }
}

type Updates = ReturnType<typeof useSkillUpdates>

/** Combine discovery, review, and application without leaving the library. */
export function SkillUpdates({ skills, showEmpty = false }: { skills: LibrarySkillDto[]; showEmpty?: boolean }) {
  const updates = useSkillUpdates(skills)
  return usePhoneLayout() ? <PhoneUpdates updates={updates} showEmpty={showEmpty} /> : <DeskUpdates updates={updates} />
}

/** Asks the sources again, for an administrator: a key of the head of the list, or of its page's strip. */
export function CheckUpdates({ updates }: { updates: Updates }) {
  const t = useTranslate()
  const { permissions, relevant, sources, busy, check } = updates
  if (!permissions.isAdmin || !relevant.length) return null
  return (
    <Button size="low" variant="ghost" icon={busy === 'check' ? <SkillSpinner size={14} /> : <RefreshCw size={14} />} disabled={busy !== null || sources.isFetching} onClick={() => void check()}>
      {t(busy === 'check' ? 'skills.updates.checking' : 'skills.updates.check')}
    </Button>
  )
}

/** The same on larger screens: the skills that wait as lines, what went wrong over them. */
export function DeskUpdates({ updates, checkElsewhere = false }: { updates: Updates; checkElsewhere?: boolean }) {
  const t = useTranslate()
  const { permissions, sources, linked, relevant, pending, eligible, available, selected, selection, toggle, toggleAll, review, setReview, busy, checked, errors, completed, progress, check, update } = updates
  if (!sources.data && !sources.error) return <ListBones tall rows={2} label={t('skills.loading.sources')} />
  if (!sources.data) return <LoadFailed icon={<RefreshCw size={20} />} title={t('skills.desk.sourcesFailed')} error={sources.error} retry={sources.refetch} />
  if (linked === 0) return <ListCard content="bare"><StateTile icon={<RefreshCw size={22} />} title={t('skills.updates.none')} text={t('skills.updates.noneHint')} /></ListCard>
  const said = busy ? `${t(busy === 'check' ? 'skills.updates.checking' : 'skills.loading.applySkills')} ${progress.name} ${progress.done} / ${progress.total}`
    : completed > 0 ? t('skills.updates.completed', { count: completed })
      : checked ? t(errors.length ? 'skills.updates.partial' : pending.length ? 'skills.updates.found' : 'skills.updates.current', { count: pending.length }) : ''
  return (
    <div className="flex flex-col gap-4">
      {errors.length > 0 ? <PageNotice box tone="critical"><ul className="flex flex-col gap-1">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul></PageNotice> : null}
      {pending.length === 0 ? (
        <ListCard content="bare"><StateTile icon={busy ? <SkillSpinner size={22} /> : <Check size={22} />} title={t(busy ? 'skills.updates.checking' : errors.length ? 'skills.desk.noneFound' : 'skills.desk.current')} text={busy ? progress.name : t('skills.desk.currentText')}
          action={permissions.isAdmin && relevant.length ? <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={busy === 'check'} onClick={() => void check()}>{t('skills.updates.check')}</Button> : undefined} /></ListCard>
      ) : (
        <ListCard className={checkElsewhere ? undefined : 'mt-3'} title={t('skills.desk.available')} count={pending.length} hint={pending.some((skill) => skill.locallyModified) ? t('skills.updates.localHint') : undefined} action={<>
          {checkElsewhere ? null : <CheckUpdates updates={updates} />}
          {available.length > 0 ? <Button size="low" variant="secondary" busy={busy === 'apply'} disabled={busy !== null || selection.length === 0} onClick={() => void update()}>
            {t('skills.updates.applySelected', { count: selection.length })}
          </Button> : null}
        </>}>
          {available.length > 1 ? (
            <ListRow title={
              <CheckBox checked={selection.length === 0 ? false : selection.length === available.length ? true : 'mixed'} disabled={busy !== null} onChange={toggleAll} className="gap-4 text-13 font-normal">
                {t(selection.length === available.length ? 'skills.batch.clearVisible' : 'skills.batch.selectVisible')}
              </CheckBox>
            } />
          ) : null}
          {pending.map((skill) => {
            const free = eligible(skill)
            return (
              <ListRow key={skill.id} onClick={busy ? undefined : () => setReview(skill)}
                icon={<BookOpen size={16} />}
                lead={free ? <CheckBox checked={selected.has(skill.id)} label={t('skills.batch.select', { name: skill.name })} disabled={busy !== null} onChange={() => toggle(skill.id)} /> : undefined}
                title={<span className="truncate font-mono text-13">{skill.name}</span>}
                tag={skill.locallyModified ? <Tag tone="caution">{t('skills.badge.modified')}</Tag> : null}
                detail={skill.locallyModified ? t('skills.desk.reviewAlone') : skill.origin?.sourceName ?? undefined}
                trailing={<Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => setReview(skill)}>{t('skills.updates.review')}</Button>} />
            )
          })}
        </ListCard>
      )}
      <p role="status" className={busy || completed > 0 || checked ? 'px-5 text-xs text-ink-faint' : 'sr-only'}>{said}</p>
      {review ? <UpdateDialog key={review.id} open onClose={() => setReview(null)} skill={review} canWrite={permissions.canWrite(review.scope, review.projectId)} /> : null}
    </div>
  )
}

function PhoneUpdates({ updates, showEmpty }: { updates: Updates; showEmpty: boolean }) {
  const t = useTranslate()
  const { permissions, sources, linked, relevant, pending, eligible, available, selected, selection, toggle, toggleAll, review, setReview, busy, checked, errors, completed, progress, check, update } = updates
  if (sources.isLoading) return <SkillLoading label={t('skills.loading.sources')} rows={2} />
  if (linked === 0) return showEmpty ? <EmptyState icon={<RefreshCw />} title={t('skills.updates.none')} description={t('skills.updates.noneHint')} /> : null
  return <section className="rounded-lg border border-line p-4" aria-label={t('skills.updates.title')}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold">{t('skills.updates.title')}</h2>
        <p className="mt-1 text-xs text-ink-faint">{t('skills.updates.description')}</p>
      </div>
      {permissions.isAdmin ? <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />}
        busy={busy === 'check'} disabled={busy !== null || relevant.length === 0 || sources.isFetching} onClick={() => void check()}>
        {t(busy === 'check' ? 'skills.updates.checking' : 'skills.updates.check')}
      </Button> : null}
    </div>
    {busy ? <SkillLoading label={t(busy === 'check' ? 'skills.loading.checkSource' : 'skills.loading.applySkills')}
      detail={progress.name} progress={progress} /> : null}
    {sources.error ? <Banner>{sources.error.message}</Banner> : null}
    {checked && !busy ? <p role="status" className="mt-3 text-sm text-ink-soft">
      {t(errors.length > 0 ? 'skills.updates.partial' : pending.length === 0 ? 'skills.updates.current' : 'skills.updates.found', { count: pending.length })}
    </p> : null}
    {pending.length > 0 ? <>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <Button size="sm" variant="ghost" disabled={busy !== null || available.length === 0} onClick={toggleAll}>
          {t(selection.length === available.length && available.length > 0 ? 'skills.batch.clearVisible' : 'skills.batch.selectVisible')}
        </Button>
        <Button size="sm" busy={busy === 'apply'} disabled={busy !== null || selection.length === 0} onClick={() => void update()}>
          {t(busy === 'apply' ? 'skills.update.applying' : 'skills.updates.applySelected', { count: selection.length })}
        </Button>
      </div>
      <ul className="divide-y divide-line">
        {pending.map((skill) => <li key={skill.id} className="flex items-center gap-3 py-3">
          <label className="flex min-h-11 w-7 shrink-0 items-center justify-center">
            <input type="checkbox" aria-label={t('skills.batch.select', { name: skill.name })} checked={eligible(skill) && selected.has(skill.id)}
              disabled={busy !== null || !eligible(skill)} onChange={() => toggle(skill.id)} className="size-4 accent-accent" />
          </label>
          <div className="min-w-0 flex-1">
            <p className="break-words text-sm font-medium">{skill.name}</p>
            <p className="break-words text-xs text-ink-faint">{skill.origin?.sourceName}</p>
            {skill.locallyModified ? <Badge tone="caution">{t('skills.badge.modified')}</Badge> : null}
          </div>
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setReview(skill)}>{t('skills.updates.review')}</Button>
        </li>)}
      </ul>
      {pending.some((skill) => skill.locallyModified) ? <p className="mt-2 text-xs text-ink-faint">{t('skills.updates.localHint')}</p> : null}
    </> : null}
    {!busy && completed > 0 ? <p role="status" className="mt-3 text-sm text-positive">{t('skills.updates.completed', { count: completed })}</p> : null}
    {errors.map((error, index) => <div key={index} className="mt-2"><Banner>{error}</Banner></div>)}
    {review ? <UpdateDialog key={review.id} open onClose={() => setReview(null)} skill={review} canWrite={permissions.canWrite(review.scope, review.projectId)} /> : null}
  </section>
}
