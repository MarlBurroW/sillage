import { ProjectSelector } from '../ProjectSelector'
import { SkillLoading } from './SkillLoading'
import { FileTerminal, FileText, Library, Search } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useRovingFocus } from '../../lib/roving-focus'
import { skillNameSchema, type LibrarySkillScope, type SourceSkillDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { usePhoneLayout } from '../../lib/viewport'
import { useTranslate } from '../../lib/i18n'
import {
  shortCommit,
  useInstallSourceSkill,
  useSkillSources,
  useSourceCatalog,
  useSourcePreview,
} from '../../lib/skill-sources'
import { fieldAttributes } from '../../lib/field-kind'
import { Badge, Banner, Button, CheckBox, CutText, EmptyState, Input, ListBones, LoadFailed, NothingHere, PageNotice, RowCause, Select, StateTile, Tag, Unfold, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useSkillPermissions } from './permissions'
import { NameField } from './SkillDialog'

/**
 * Source catalog for reviewing skills and installing selections without leaving. Preview raw
 * SKILL.md exactly as models receive it plus accompanying files: third-party skills enter agent
 * context and scripts run with agent permissions, so users inspect before installing.
 */
export function CatalogDialog(props: CatalogProps) {
  const catalog = useCatalog(props)
  return usePhoneLayout() ? <PhoneCatalog {...catalog} /> : <DeskCatalog {...catalog} />
}

interface CatalogProps {
  open: boolean
  onClose: () => void
  /** Initially opened source, otherwise the first fetched one. */
  sourceId?: string | null
  /** Initial skill name selected from skills.sh search. */
  skillName?: string | null
  scope: LibrarySkillScope
  projectId: string | null
}

function useCatalog({ open, onClose, sourceId, skillName, scope, projectId }: CatalogProps) {
  const t = useTranslate()
  const permissions = useSkillPermissions()
  const [target, setTarget] = useState(scope === 'global' ? 'global' : projectId ?? '')
  const destination = permissions.destinations.find((entry) => entry.value === target) ?? permissions.destinations[0]
  const install = useInstallSourceSkill()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  /** The names given here to skills whose own is taken, by path. */
  const [names, setNames] = useState<Record<string, string>>({})
  const [completed, setCompleted] = useState(0)
  const [progress, setProgress] = useState({ done: 0, total: 0, name: '' })
  const sources = useSkillSources()
  const { data, isLoading: sourcesLoading, error: sourcesError } = sources
  const fetched = (data?.sources ?? []).filter((source) => source.enabled && source.lastCommit !== null)
  const [chosen, setChosen] = useState<string | null>(sourceId ?? null)
  // An explicit source must never silently resolve to an unrelated first catalog.
  const current = chosen ? fetched.find((source) => source.id === chosen) ?? null : fetched[0] ?? null
  const listing = useSourceCatalog(open && current ? current.id : null)
  const { data: catalog, isPending, error: catalogError } = listing
  // Start filtering by requested skill so touch previews sit just below it. Clearing shows the
  // remaining repository.
  const [filter, setFilter] = useState(skillName ?? '')
  const [selected, setSelected] = useState<string | null>(null)
  const [wanted, setWanted] = useState(skillName ?? null)
  const needle = filter.trim().toLowerCase()
  const skills = (catalog?.skills ?? []).filter(
    (skill) =>
      !needle ||
      skill.name.toLowerCase().includes(needle) ||
      skill.path.toLowerCase().includes(needle) ||
      skill.description.toLowerCase().includes(needle),
  )
  const focused =
    skills.find((skill) => skill.path === selected) ?? (selected === null && wanted ? findByName(skills, wanted) : null)
  // Compare against the whole catalog: editing filters must not make repository skills appear absent.
  const missing = selected === null && wanted !== null && catalog !== undefined && findByName(catalog.skills, wanted) === null

  const eligible = (skill: SourceSkillDto) => !skill.problem && !skill.installed.some((entry) =>
    entry.scope === destination?.scope && entry.projectId === destination?.projectId)
  const available = skills.filter(eligible)
  const toggle = (path: string) => setChecked((previous) => {
    const next = new Set(previous)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    return next
  })
  const installSelected = async () => {
    if (!current || !destination || busy) return
    setBusy(true)
    setErrors({})
    setCompleted(0)
    const batch = (catalog?.skills ?? []).filter((item) => checked.has(item.path) && eligible(item))
    setProgress({ done: 0, total: batch.length, name: '' })
    // Retain every success: name conflicts do not block other skills.
    for (const skill of batch) {
      setProgress((previous) => ({ ...previous, name: skill.name }))
      try {
        const name = names[skill.path]
        await install.mutateAsync({ sourceId: current.id, path: skill.path, scope: destination.scope, projectId: destination.projectId, ...(name && name !== skill.name ? { name } : {}) })
        setCompleted((count) => count + 1)
        setChecked((previous) => { const next = new Set(previous); next.delete(skill.path); return next })
      } catch (error) {
        setErrors((previous) => ({ ...previous, [skill.path]: error instanceof ApiRequestError ? error.message : t('skills.batch.error') }))
      }
      setProgress((previous) => ({ ...previous, done: previous.done + 1 }))
    }
    setBusy(false)
    setProgress({ done: 0, total: 0, name: '' })
  }
  const close = () => { if (!busy) onClose() }
  const chooseSource = (id: string) => { setChosen(id); setSelected(null); setWanted(null); setChecked(new Set()); setErrors({}); setCompleted(0); setFilter('') }
  const chooseDestination = (value: string) => { setTarget(value); setChecked(new Set()); setErrors({}); setCompleted(0) }
  const everyChosen = available.length > 0 && available.every((skill) => checked.has(skill.path))
  const toggleAll = () => setChecked((previous) => {
    const next = new Set(previous)
    if (available.every((skill) => next.has(skill.path))) available.forEach((skill) => next.delete(skill.path))
    else available.forEach((skill) => next.add(skill.path))
    return next
  })
  /** The one being read was installed alone. */
  const installed = (path: string) => {
    setCompleted((count) => count + 1)
    setErrors((previous) => { const next = { ...previous }; delete next[path]; return next })
    setChecked((previous) => { const next = new Set(previous); next.delete(path); return next })
  }
  const leavePreview = () => { setSelected(null); setWanted(null) }
  return {
    open, close, scope, sources, sourcesLoading, sourcesError, listing, isPending, catalogError, fetched, chosen, current, chooseSource, filter, setFilter, skills, focused, setSelected, leavePreview,
    wanted, missing, permissions, destination, chooseDestination, eligible, available, checked, toggle, toggleAll, everyChosen, installSelected, installed, busy, setBusy, errors, completed, progress, names, setNames,
  }
}

type Catalog = ReturnType<typeof useCatalog>

function PhoneCatalog({
  open, close, scope, sourcesLoading, sourcesError, isPending, catalogError, fetched, chosen, current, chooseSource, filter, setFilter, skills, focused, setSelected, leavePreview,
  wanted, missing, permissions, destination, chooseDestination, eligible, available, checked, toggle, toggleAll, everyChosen, installSelected, installed, busy, setBusy, errors, completed, progress,
}: Catalog) {
  const t = useTranslate()

  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) close() }}>
      <Sheet.Content size="full" width="65rem" busy={busy} dirty={false} className="h-[min(80dvh,760px)]">
        <Sheet.Header title={t('skills.catalog.title')} busy={busy}
          onBack={focused && !busy ? leavePreview : undefined} />

        {busy && progress.total > 0 ? <div className="px-4"><SkillLoading label={t('skills.loading.installBatch')} detail={progress.name} progress={progress} /></div> : null}
        {sourcesLoading ? <SkillLoading label={t('skills.loading.catalog')} rows={2} />
        : sourcesError ? <div className="p-5"><Banner>{sourcesError.message}</Banner></div>
        : chosen && !current ? <div className="p-5"><Banner>{t('skills.install.sourceMissing')}</Banner></div>
        : fetched.length === 0 ? (
          <EmptyState icon={<Library size={22} />} title={t('skills.catalog.noSource')} description={t('skills.catalog.noSource.hint')} />
        ) : (
          // On phones preview replaces the list while retaining selection.
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
            <div className={cx('flex min-h-0 flex-1 flex-col gap-3 border-line p-4 md:w-80 md:flex-none md:border-r', focused && 'hidden md:flex')}>
              <Select
                label={t('skills.catalog.source')}
                value={current?.id ?? ''}
                disabled={busy}
                onChange={chooseSource}
                options={fetched.map((source) => ({
                  value: source.id,
                  label: `${source.name} · ${shortCommit(source.lastCommit)}`,
                }))}
              />
              <input
                {...fieldAttributes('search')}
                disabled={busy}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t('skills.catalog.filter')}
                aria-label={t('skills.catalog.filter')}
                className="tap-target rounded-md border border-line bg-sunken px-3 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-accent"
              />
              <Button size="sm" variant="ghost" disabled={busy || available.length === 0} onClick={toggleAll}>{t(everyChosen ? 'skills.batch.clearVisible' : 'skills.batch.selectVisible')}</Button>
              {isPending ? <SkillLoading label={t('skills.loading.catalog')} rows={2} /> : null}
              {catalogError ? <Banner>{catalogError.message}</Banner> : null}
              <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                {skills.map((skill) => (
                  <li key={skill.path}>
                    <div className="flex items-start gap-1">
                      <label className="flex min-h-11 w-9 shrink-0 items-center justify-center">
                        <input type="checkbox" aria-label={t('skills.batch.select', { name: skill.name })} checked={checked.has(skill.path)}
                          disabled={busy || !eligible(skill)} onChange={() => toggle(skill.path)} className="size-4 accent-accent" />
                      </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setSelected(skill.path)}
                      className={cx(
                        'flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
                        focused?.path === skill.path ? 'bg-accent-wash' : 'hover:bg-surface-high',
                      )}
                    >
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-medium text-ink">{skill.name}</span>
                        <CatalogBadges skill={skill} />
                      </span>
                      <span className="line-clamp-2 text-xs text-ink-faint">{skill.description}</span>
                    </button>
                    </div>
                    {errors[skill.path] ? <p role="alert" className="px-2 pb-2 text-xs sg-notice sg-notice-critical sg-notice-message">{errors[skill.path]}</p> : null}
                  </li>
                ))}
                {skills.length === 0 ? <li className="px-2.5 py-2 text-sm text-ink-faint">{t('skills.catalog.empty')}</li> : null}
              </ul>
            </div>

            <div className={cx('flex min-h-0 min-w-0 flex-1 flex-col border-line', !focused && 'hidden md:flex')}>
              {focused && current ? (
                <SkillPreview
                  key={`${current.id}:${focused.path}:${destination?.value}`}
                  sourceId={current.id}
                  skill={focused}
                  scope={destination?.scope ?? scope}
                  projectId={destination?.projectId ?? null}
                  onInstalled={() => installed(focused.path)}
                  disabled={busy}
                  onBusy={setBusy}
                />
              ) : (
                <p className="m-auto px-6 py-8 text-center text-sm text-ink-faint">
                  {missing ? t('skills.catalog.missing', { name: wanted ?? '' }) : t('skills.catalog.pick')}
                </p>
              )}
            </div>
          </div>
        )}
        {current && !sourcesError ? <Sheet.Footer className="flex-col items-stretch px-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <ProjectSelector label={t('skills.field.destination')} value={destination?.value ?? ''} disabled={busy}
              onChange={chooseDestination}
              options={permissions.destinations} />
            <Button busy={busy && progress.total > 0} disabled={busy || checked.size === 0 || !destination} onClick={() => void installSelected()}>
              {busy && progress.total > 0 ? t('skills.catalog.installing') : t('skills.batch.install', { count: checked.size })}
            </Button>
          </div>
          {completed > 0 ? <p role="status" className="mt-2 text-sm text-positive">{t('skills.batch.completed', { count: completed })}</p> : null}
        </Sheet.Footer> : null}
      </Sheet.Content>
    </Sheet.Root>
  )
}

/**
 * On larger screens: the skills of a source at the left, what one is about to give the agents at the
 * right, and one action for both: the ticked ones, or the one being read when none is.
 */
function DeskCatalog(catalog: Catalog) {
  const t = useTranslate()
  const {
    open, close, sources, listing, fetched, chosen, current, chooseSource, filter, setFilter, skills, focused, setSelected, wanted, missing,
    permissions, destination, chooseDestination, eligible, available, checked, toggle, toggleAll, everyChosen, installSelected, installed, busy, setBusy, errors, completed, progress, names, setNames,
  } = catalog
  const install = useInstallSourceSkill()
  const alone = checked.size === 0 ? focused : null
  const nameOf = (skill: SourceSkillDto) => names[skill.path] ?? (skillNameSchema.safeParse(skill.name).success ? skill.name : '')
  const name = alone ? nameOf(alone) : ''
  const already = alone?.installed.some((entry) => entry.scope === destination?.scope && entry.projectId === destination?.projectId && entry.name === name)
  const ready = destination !== undefined && (checked.size > 0 || (alone !== null && !already && alone.problem !== 'skill_unreadable' && skillNameSchema.safeParse(name).success))
  const run = () => {
    if (!ready || busy || !current || !destination) return
    if (!alone) return void installSelected()
    setBusy(true)
    install.mutate({ sourceId: current.id, path: alone.path, scope: destination.scope, projectId: destination.projectId, ...(name !== alone.name ? { name } : {}) },
      { onSuccess: () => installed(alone.path), onSettled: () => setBusy(false) })
  }
  const status = busy ? progress.total > 0 ? `${t('skills.loading.installBatch')} ${progress.done} / ${progress.total}` : t('skills.catalog.installing')
    : completed > 0 ? t(completed > 1 ? 'skills.desk.installed.other' : 'skills.desk.installed.one', { count: completed })
      : current && permissions.destinations.length === 0 ? t('skills.catalog.noDestination') : undefined
  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) close() }}>
      <Sheet.Content width="browse" busy={busy} dirty={false} aria-describedby={undefined}>
        <Sheet.Header title={t('skills.catalog.title')} busy={busy} />
        {!sources.data ? <div className="p-5">{sources.error ? <LoadFailed icon={<Library size={20} />} title={t('skills.desk.sourcesFailed')} error={sources.error} retry={sources.refetch} /> : <ListBones tall rows={4} label={t('skills.loading.catalog')} />}</div>
          : chosen && !current ? <div className="p-5"><StateTile alert icon={<Library size={22} />} title={t('skills.desk.sourceGone')} text={t('skills.install.sourceMissing')} /></div>
            : fetched.length === 0 ? <div className="p-5"><StateTile icon={<Library size={22} />} title={t('skills.catalog.noSource')} text={t('skills.catalog.noSource.hint')} /></div>
              : (
                <div className="grid h-[min(520px,calc(100dvh-240px))] min-h-0 grid-cols-[384px_minmax(0,1fr)] overflow-hidden">
                  <div className="flex min-h-0 min-w-0 flex-col border-r border-line pt-4">
                    <div className="flex items-center gap-3 px-4 pb-3">
                      <Select className="min-w-0 flex-1" placeholder={t('skills.catalog.source')} value={current?.id ?? ''} disabled={busy} onChange={chooseSource} options={fetched.map((source) => ({ value: source.id, label: source.name }))} />
                      <span className="font-mono text-xs text-ink-faint">{shortCommit(current?.lastCommit ?? null)}</span>
                    </div>
                    <div className="px-4 pb-1"><Input data-first="" data-kept="" kind="search" icon={<Search size={16} />} value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t('skills.catalog.filter')} aria-label={t('skills.catalog.filter')} /></div>
                    <div className="border-b border-line px-4 py-1">
                      <CheckBox className="min-h-8" checked={everyChosen ? true : available.some((skill) => checked.has(skill.path)) ? 'mixed' : false} disabled={busy || available.length === 0} onChange={toggleAll}>{t(everyChosen ? 'skills.batch.clearVisible' : 'skills.batch.selectVisible')}</CheckBox>
                    </div>
                    <CatalogList>
                      {skills.map((skill) => (
                        <li key={skill.path}>
                          <div data-line="" className={cx('flex h-12 items-center gap-3 rounded-md pl-2 transition-colors', focused?.path === skill.path ? 'bg-accent-wash/55 hover:bg-accent-wash/75' : 'hover:bg-surface-high')}>
                            <CheckBox label={t('skills.batch.select', { name: skill.name })} checked={checked.has(skill.path)} disabled={busy || !eligible(skill)} onChange={() => toggle(skill.path)} />
                            <button type="button" disabled={busy} aria-current={focused?.path === skill.path || undefined} onClick={() => setSelected(skill.path)} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pr-2 text-left focus-visible:-outline-offset-2">
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate font-mono text-13 text-ink">{skill.name}</span>
                                <span className="truncate text-xs text-ink-faint">{skill.description}</span>
                              </span>
                              {skill.problem ? <Tag tone="critical">{t(`skills.problem.${skill.problem}`)}</Tag>
                                : skill.installed.some((entry) => entry.updateAvailable) ? <Tag tone="accent">{t('skills.desk.update')}</Tag>
                                  : skill.installed.length > 0 ? <span className="shrink-0 text-xs text-ink-faint">{t('skills.catalog.installed')}</span> : skill.scripts ? <Tag>{t('skills.badge.scripts')}</Tag> : null}
                            </button>
                          </div>
                          {errors[skill.path] ? <div className="px-2 pb-2 pl-9"><RowCause live tone="critical">{errors[skill.path]}</RowCause></div> : null}
                        </li>
                      ))}
                      {!listing.data ? listing.error ? <li className="p-2"><LoadFailed title={t('skills.desk.catalogFailed')} error={listing.error} retry={listing.refetch} /></li> : <li className="p-2"><ListBones tall rows={4} label={t('skills.loading.catalog')} /></li>
                        : skills.length === 0 ? <NothingHere>{t('skills.catalog.empty')}</NothingHere> : null}
                    </CatalogList>
                  </div>
                  <div className="min-h-0 min-w-0 overflow-y-auto">
                    {focused && current ? (
                      <DeskPreview key={`${current.id}:${focused.path}`} sourceId={current.id} skill={focused}
                        name={checked.size === 0 || checked.has(focused.path) ? <NameField value={nameOf(focused)} disabled={busy} onChange={(value) => setNames({ ...names, [focused.path]: value })} /> : null}
                        error={install.error?.message ?? null} />
                    ) : <StateTile icon={<Library size={22} />} title={missing ? t('skills.catalog.missing', { name: wanted ?? '' }) : t('skills.catalog.pick')} />}
                  </div>
                </div>
              )}
        <Sheet.Footer status={status}>
          {current ? (
            <div className="order-first mr-auto w-52 shrink-0">
              {permissions.destinations.length > 0
                ? <ProjectSelector bare label={t('skills.field.destination')} value={destination?.value ?? ''} disabled={busy} onChange={chooseDestination} options={permissions.destinations} />
                : null}
            </div>
          ) : null}
          <Sheet.Close asChild><Button size="sm" variant="ghost" disabled={busy}>{t(completed > 0 || !current ? 'common.close' : 'common.cancel')}</Button></Sheet.Close>
          {current && permissions.destinations.length > 0 ? (
            <Button size="sm" busy={busy} disabled={!ready} onClick={run}>
              <span className="max-w-56 truncate">{checked.size > 0 ? t('skills.batch.install', { count: checked.size }) : alone ? t('skills.install.title', { name: alone.name }) : t('skills.catalog.install')}</span>
            </Button>
          ) : null}
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** One stop for the keyboard, the arrows inside: a source holds hundreds. */
function CatalogList({ children }: { children: ReactNode }) {
  const list = useRovingFocus<HTMLUListElement>({ rows: '[data-line]', others: true })
  return <ul ref={list} className="min-h-0 flex-1 overflow-y-auto px-2 py-1">{children}</ul>
}

function DeskPreview({ sourceId, skill, name, error }: { sourceId: string; skill: SourceSkillDto; name: ReactNode; error: string | null }) {
  const t = useTranslate()
  const { data, error: failed, refetch } = useSourcePreview(sourceId, skill.path)
  const files = data?.files ?? []
  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-6">
      <div className="flex min-w-0 items-center gap-2">
        <h3 className="flex min-w-0 font-mono text-sm font-semibold"><CutText text={skill.name} /></h3>
        {skill.scripts ? <Tag tone="caution">{t('skills.badge.scripts')}</Tag> : null}
        <span className="flex min-w-0 flex-1 justify-end font-mono text-xs text-ink-faint"><CutText text={skill.path || '/'} /></span>
      </div>
      {error ? <PageNotice box tone="critical">{error}</PageNotice> : null}
      {skill.scripts ? <RowCause>{t('skills.compat.runs_scripts')}</RowCause> : null}
      {skill.installed.length > 0 ? <RowCause tone="info">{t('skills.catalog.alreadyInstalled', { names: skill.installed.map((entry) => entry.name).join(', ') })}</RowCause> : null}
      {name}
      {!data ? failed ? <LoadFailed title={t('skills.desk.previewFailed')} error={failed} retry={refetch} /> : <ListBones rows={3} label={t('skills.loading.preview')} /> : <>
        <pre data-selectable="" tabIndex={0} aria-label="SKILL.md" className="font-mono text-13 whitespace-pre-wrap wrap-anywhere text-ink-soft">{data.main}</pre>
        {files.length > 0 ? (
          <Unfold open label={t('skills.catalog.files', { count: files.length })}>
            <ul className="flex flex-col gap-1">
              {files.map((file) => <li key={file} className="flex items-center gap-2 font-mono text-13 wrap-anywhere text-ink-soft">{/\.(sh|py|js|mjs|ts|rb)$/.test(file) ? <FileTerminal size={14} aria-hidden="true" className="shrink-0 text-ink-faint" /> : <FileText size={14} aria-hidden="true" className="shrink-0 text-ink-faint" />}{file}</li>)}
            </ul>
          </Unfold>
        ) : null}
      </>}
    </div>
  )
}

/**
 * Skill identified by skills.sh result. Both directory and catalog use frontmatter names, falling
 * back to directory names when SKILL.md lacks one.
 */
function findByName(skills: SourceSkillDto[], name: string): SourceSkillDto | null {
  return skills.find((skill) => skill.name === name) ?? skills.find((skill) => skill.path.split('/').pop() === name) ?? null
}

function CatalogBadges({ skill }: { skill: SourceSkillDto }) {
  const t = useTranslate()
  return (
    <>
      {skill.scripts ? <Badge tone="caution">{t('skills.badge.scripts')}</Badge> : null}
      {skill.installed.length > 0 ? (
        <Badge tone={skill.installed.some((entry) => entry.updateAvailable) ? 'accent' : 'positive'}>
          {skill.installed.some((entry) => entry.updateAvailable) ? t('skills.badge.update') : t('skills.catalog.installed')}
        </Badge>
      ) : null}
      {skill.problem ? <Badge tone="critical">{t(`skills.problem.${skill.problem}`)}</Badge> : null}
    </>
  )
}

function SkillPreview({
  sourceId,
  skill,
  scope,
  projectId,
  onInstalled,
  disabled,
  onBusy,
}: {
  sourceId: string
  skill: SourceSkillDto
  scope: LibrarySkillScope
  projectId: string | null
  onInstalled: () => void
  disabled: boolean
  onBusy: (busy: boolean) => void
}) {
  const t = useTranslate()
  const permissions = useSkillPermissions()
  const { data: preview, isLoading, error: previewError } = useSourcePreview(sourceId, skill.path)
  const install = useInstallSourceSkill()
  const destination = permissions.destinations.find((entry) => entry.scope === scope && entry.projectId === projectId)
  const [name, setName] = useState(skillNameSchema.safeParse(skill.name).success ? skill.name : '')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="font-mono text-base font-semibold">{skill.name}</h3>
          <span className="font-mono text-xs text-ink-faint">{skill.path || '/'}</span>
        </div>
        {skill.scripts ? <div className="mb-3"><Banner tone="caution">{t('skills.compat.runs_scripts')}</Banner></div> : null}
        {skill.installed.length > 0 ? (
          <div className="mb-3">
            <Banner tone="info">
              {t('skills.catalog.alreadyInstalled', { names: skill.installed.map((entry) => entry.name).join(', ') })}
            </Banner>
          </div>
        ) : null}
        {previewError ? <Banner>{previewError.message}</Banner> : isLoading || !preview ? (
          <SkillLoading label={t('skills.loading.preview')} rows={2} />
        ) : (
          <>
            <pre className="rounded-md border border-line bg-sunken p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-ink-soft">
              {preview.main}
            </pre>
            <p className="mt-3 mb-1 text-xs font-semibold text-ink-soft">{t('skills.catalog.files', { count: preview.files.length })}</p>
            <ul className="font-mono text-xs text-ink-faint">
              {preview.files.map((file) => <li key={file}>{file}</li>)}
            </ul>
          </>
        )}
      </div>

      <footer className="flex shrink-0 flex-col gap-3 border-t border-line p-4">
        {permissions.destinations.length === 0 ? (
          <p className="text-sm text-ink-faint">{t('skills.catalog.noDestination')}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <NameField value={name} onChange={setName} disabled={disabled} />
          </div>
        )}
        {install.error instanceof ApiRequestError ? <Banner>{install.error.message}</Banner> : null}
        <Button
          className="self-end"
          busy={install.isPending}
          disabled={disabled || skill.installed.some((entry) => entry.scope === scope && entry.projectId === projectId && entry.name === name) || !destination || !skillNameSchema.safeParse(name).success || skill.problem === 'skill_unreadable' || install.isPending}
          onClick={() => {
            if (!destination) return
            onBusy(true)
            install.mutate(
              {
                sourceId,
                path: skill.path,
                scope: destination.scope,
                projectId: destination.projectId,
                ...(name !== skill.name ? { name } : {}),
              },
              { onSuccess: onInstalled, onSettled: () => onBusy(false) },
            )
          }}
        >
          {install.isPending ? t('skills.catalog.installing') : t('skills.catalog.install')}
        </Button>
      </footer>
    </div>
  )
}
