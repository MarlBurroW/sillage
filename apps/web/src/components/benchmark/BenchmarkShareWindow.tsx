import { Check, Download, Eye, Link2, MonitorPlay, RefreshCw, TriangleAlert, Unlink } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { MAX_BENCHMARK_NAME_CHARS, MAX_BENCHMARK_SHARE_NOTE_CHARS, variantAgent, type BenchmarkDto, type BenchmarkShareDto } from '@sillage/protocol'
import { openPagePreview, openSlides, useRefreshBenchmarkShare, useRevokeBenchmarkShare } from '../../lib/benchmarks'
import { copyText } from '../../lib/clipboard'
import { formatDate, formatDateTime } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { shareRuns, type BenchmarkSharePage } from '../../lib/use-benchmark-share'
import { AgentIcon } from '../AgentIcon'
import { FormDialog } from '../settings/SettingsKit'
import { CopyKey, Button, CheckBox, FieldLabel, IconButton, InfoHint, Input, KeyTip, ListBones, PageNotice, Segmented, Select, StateTile, Switch, TextArea, Tooltip, Unfold, buttonClass, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { Verdict } from './ShareVerdict'

const DAY = { day: 'numeric', month: 'short', year: 'numeric' } as const

/**
 * The page made from a benchmark, prepared then published, and the public links there are. A new link
 * is copied and shown among the others: there is one place to find it again.
 */
export function BenchmarkShareWindow({ benchmark, share, onClose }: { benchmark: BenchmarkDto; share: BenchmarkSharePage; onClose: () => void }) {
  const t = useTranslate()
  const field = useId()
  const { publicSharing, state, publish, published, cleaned, titled, titleTooLong, shown, ready, canPublish, links, archive } = share
  const [tab, setTab] = useState<'page' | 'links'>('page')
  const listed = tab === 'links'
  const missing = !cleaned.title ? { text: t('benchmark.share.needsTitle'), field } : titleTooLong ? { text: t('benchmark.share.titleTooLong', { max: MAX_BENCHMARK_NAME_CHARS }), field }
    : canPublish && ready && shown === 0 ? { text: t('benchmark.share.nothing') } : null
  const publishLink = () => share.publishLink((link) => { if (link.url) void copyText(link.url); setTab('links') })

  return (
    <FormDialog open width="parts" onOpenChange={(open) => { if (!open) onClose() }} title={t('benchmark.share')} hint={t(listed ? 'benchmark.share.links.hint' : 'benchmark.share.description')} busy={publish.isPending} dirty={false}
      onSubmit={canPublish && !listed ? publishLink : undefined}
      footer={listed ? <Sheet.Footer><Sheet.Close asChild><Button type="button" size="sm" variant="secondary">{t('common.close')}</Button></Sheet.Close></Sheet.Footer> : (
        <Sheet.Footer missing={missing}>
          <Sheet.Close asChild><Button type="button" size="sm" variant="ghost" disabled={publish.isPending}>{t('common.cancel')}</Button></Sheet.Close>
          {canPublish ? <Button type="submit" size="sm" busy={publish.isPending} disabled={!ready || shown === 0}>{t('benchmark.share.publish')}</Button> : <Archive href={archive} primary />}
        </Sheet.Footer>
      )}>
      <div className="flex flex-col gap-5" data-benchmark-share="">
        {publicSharing ? (
          <Segmented fill label={t('benchmark.share')} value={tab} onChange={setTab} options={[
            { value: 'page', label: t('benchmark.share.tab.page') },
            { value: 'links', label: t('benchmark.share.tab.linksShort'), count: links.length },
          ]} />
        ) : null}
        {state.isError ? <PageNotice box tone="critical">{state.error.message}</PageNotice> : null}
        {listed ? <Links benchmark={benchmark} links={links} pending={state.isPending} fresh={published?.id ?? null} /> : <>
          <div className="flex flex-col">
            <FieldLabel htmlFor={field}>{t('benchmark.share.title')}</FieldLabel>
            <Input id={field} value={share.options.title} maxLength={MAX_BENCHMARK_NAME_CHARS} autoComplete="off" autoFocus invalid={titleTooLong} onChange={(event) => share.set({ title: event.target.value })} />
          </div>
          <div className="flex flex-col">
            <FieldLabel htmlFor={`${field}-note`} optional={t('decision.dialog.optional')}>{t('benchmark.share.note')}</FieldLabel>
            <TextArea id={`${field}-note`} rows={2} maxLength={MAX_BENCHMARK_SHARE_NOTE_CHARS} value={share.options.note} placeholder={t('benchmark.share.noteDesk')} onChange={(event) => share.set({ note: event.target.value })} />
          </div>
          <div className="flex flex-col">
            <FieldLabel action={<>
              {/* Rendered live over the run folders: what the link or the archive would show, before making them. */}
              <Button type="button" size="low" variant="ghost" icon={<Eye size={14} />} disabled={!titled} title={t('benchmark.share.previewHint')} onClick={() => openPagePreview(benchmark.id, cleaned)} data-share-preview="">{t('benchmark.share.preview')}</Button>
              <Button type="button" size="low" variant="ghost" icon={<MonitorPlay size={14} />} disabled={!titled} title={t('benchmark.page.presentHint')} onClick={() => openSlides(benchmark.id, cleaned)} data-share-present="">{t('benchmark.page.present')}</Button>
            </>}>{t('benchmark.share.contents')}</FieldLabel>
            <Contents benchmark={benchmark} share={share} />
            {state.isPending ? <p role="status" className="mt-2 text-xs text-ink-faint">{t('benchmark.share.checking')}</p> : state.data ? <Shown benchmark={benchmark} share={share} /> : null}
          </div>
          {benchmark.comparisons.length > 0 ? (
            <div className="flex flex-col" data-share-comparisons="">
              <FieldLabel hint={t('benchmark.share.comparisonsHint')}>{t('benchmark.share.comparisons')}</FieldLabel>
              <ul className="bench-ticks">
                {benchmark.comparisons.map((comparison) => (
                  <li key={comparison.id}>
                    <CheckBox checked={share.featured(comparison.id)} onChange={(on) => share.toggleFeatured(comparison.id, on)}>
                      <span className="block truncate">{comparison.title || comparison.variantIds.map((id) => benchmark.variants.find((variant) => variant.id === id)?.label ?? id).join(t('benchmark.lineup.duels.vs'))}</span>
                    </CheckBox>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {canPublish ? (
            <div className="bench-pairs items-end">
              <div className="flex min-w-0 flex-col">
                <Select label={t('benchmark.share.expires')} value={share.expiry} onChange={share.setExpiry} options={[
                  { value: '7', label: t('benchmark.share.expiry.7') },
                  { value: '30', label: t('export.expiry.30') },
                  { value: 'never', label: t('export.expiry.never') },
                ]} />
              </div>
              <div className="flex min-w-0 flex-col items-start">
                <FieldLabel hint={t('benchmark.share.archiveHint')}>{t('benchmark.share.withoutLink')}</FieldLabel>
                <Archive href={archive} />
              </div>
            </div>
          ) : <PageNotice box tone="info">{t(publicSharing && state.data ? 'benchmark.share.needsAddress' : 'benchmark.share.archiveOnly')}</PageNotice>}
          {publish.error ? <PageNotice box tone="critical">{publish.error.message}</PageNotice> : null}
        </>}
      </div>
    </FormDialog>
  )
}

/** A plain link: the browser streams the archive to disk without holding it in memory. */
function Archive({ href, primary = false }: { href: string | undefined; primary?: boolean }) {
  const t = useTranslate()
  return <a href={href} aria-disabled={!href || undefined} className={buttonClass({ size: 'sm', variant: primary ? 'primary' : 'secondary', className: cx(!href && 'pointer-events-none opacity-45') })} data-share-archive=""><Download size={16} />{t('benchmark.share.archive')}</a>
}

function Contents({ benchmark, share: { options, set, rated, commented } }: { benchmark: BenchmarkDto; share: BenchmarkSharePage }) {
  const t = useTranslate()
  return (
    <div className="bench-options">
      <Option label={t('benchmark.share.option.prompt')} hint={benchmark.inputs.length ? t('benchmark.share.option.promptFilesHint') : undefined} checked={options.includePrompt} onChange={(includePrompt) => set({ includePrompt })} />
      <Option label={t('benchmark.share.option.responses')} checked={options.includeResponses} onChange={(includeResponses) => set({ includeResponses })} />
      <Option label={t('benchmark.share.option.metrics')} hint={t('benchmark.share.option.metricsHint')} checked={options.includeMetrics} onChange={(includeMetrics) => set({ includeMetrics })} />
      <Option label={t('benchmark.share.option.chart')} hint={t(options.includeMetrics ? 'benchmark.share.option.chartHint' : 'benchmark.share.option.chartNeedsMetrics')} checked={options.includeMetrics && options.includeChart} disabled={!options.includeMetrics} onChange={(includeChart) => set({ includeChart })} />
      {rated ? <Option label={t('benchmark.share.option.ratings')} checked={options.includeRatings} onChange={(includeRatings) => set({ includeRatings })} /> : null}
      {commented ? <Option label={t('benchmark.share.option.comments')} hint={t('benchmark.share.option.commentsHint')} checked={options.includeComments} onChange={(includeComments) => set({ includeComments })} /> : null}
      <Option label={t('benchmark.share.option.slides')} hint={t('benchmark.share.option.slidesHint')} checked={options.includeSlides} onChange={(includeSlides) => set({ includeSlides })} />
      <Option label={t('benchmark.share.option.blind')} hint={t('benchmark.share.option.blindHint')} checked={options.blind} onChange={(blind) => set({ blind })} />
      {options.blind ? (
        <div data-share-reveal="">
          <span className="min-w-0 flex-1 truncate">{t('benchmark.share.option.revealAt')}</span>
          <Segmented low label={t('benchmark.share.option.revealAt')} value={options.revealAt} onChange={(revealAt) => set({ revealAt })}
            options={[{ value: 'each', label: t('benchmark.share.option.revealEach') }, { value: 'end', label: t('benchmark.share.option.revealEnd') }]} />
        </div>
      ) : null}
    </div>
  )
}

function Option({ label, hint, checked, disabled = false, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div>
      <span className="flex min-w-0 flex-1 items-center"><span className="truncate">{label}</span>{hint ? <InfoHint label={label}>{hint}</InfoHint> : null}</span>
      <Switch label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

/** What readers will find of each run, in one line; run by run for whoever wonders why. */
function Shown({ benchmark, share: { runs, live, shown } }: { benchmark: BenchmarkDto; share: BenchmarkSharePage }) {
  const t = useTranslate()
  return (
    <div className="mt-2 flex flex-col gap-1">
      <p className="flex items-center text-xs text-ink-soft" data-share-summary="">
        <span>
          {t(live === 1 ? 'benchmark.share.summary.one' : 'benchmark.share.summary', { live, total: runs.length })}
          {shown > live ? ` ${t(shown - live === 1 ? 'benchmark.share.summary.files.one' : 'benchmark.share.summary.files', { count: shown - live })}` : ''}
          {runs.length > shown ? ` ${t('benchmark.share.summary.rest')}` : ''}
        </span>
        <InfoHint label={t('benchmark.share.contents')}>{t('benchmark.share.detection')}</InfoHint>
      </p>
      <Unfold label={t('benchmark.share.byRun')}>
        <ul className="bench-ways" data-share-runs="">
          {shareRuns(benchmark, runs).map(({ run, variant, verdict }) => (
            <li key={run.id} data-share-run={verdict?.mode ?? 'none'}>
              <AgentIcon agent={variantAgent(variant)} size={16} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-13">{variant.label}{benchmark.repetitions > 1 ? <span className="text-ink-faint">{`, ${t('benchmark.table.repetition', { n: run.repetition })}`}</span> : null}</p>
                <Verdict verdict={verdict} />
              </div>
            </li>
          ))}
        </ul>
      </Unfold>
    </div>
  )
}

function Links({ benchmark, links, pending, fresh }: {
  benchmark: BenchmarkDto
  links: BenchmarkShareDto[]
  pending: boolean
  /** Just made, and copied. */
  fresh: string | null
}) {
  const t = useTranslate()
  const revoke = useRevokeBenchmarkShare(benchmark.id)
  const refresh = useRefreshBenchmarkShare(benchmark.id)
  const [asking, setAsking] = useState<string | null>(null)
  const error = revoke.error ?? refresh.error
  if (pending) return <ListBones rows={2} tall label={t('benchmark.share.checking')} />
  return <>
    {error ? <PageNotice box tone="critical">{error.message}</PageNotice> : null}
    {links.length === 0 ? <StateTile className="py-10" icon={<Link2 size={20} />} title={t('benchmark.share.links.none')} /> : (
      <ul className="bench-ways" data-share-links="">
        {links.map((link) => asking === link.id ? (
          <li key={link.id} data-share-link={link.id}>
            <span className="min-w-0 flex-1 text-13 text-ink-soft">{t('benchmark.share.links.revoke')}</span>
            <Button type="button" size="low" variant="ghost" onClick={() => setAsking(null)}>{t('common.cancel')}</Button>
            <Button type="button" autoFocus size="low" variant="danger" busy={revoke.isPending} onClick={() => revoke.mutate(link.id, { onSuccess: () => setAsking(null) })}>{t('benchmark.share.links.revokeShort')}</Button>
          </li>
        ) : (
          // Measured runs, ratings and lineup edits all move the benchmark's update time.
          <LinkRow key={link.id} link={link} fresh={link.id === fresh} stale={benchmark.updatedAt > (link.refreshedAt ?? link.createdAt)} refreshing={refresh.isPending && refresh.variables === link.id}
            onRefresh={() => refresh.mutate(link.id)} onRevoke={() => setAsking(link.id)} />
        ))}
      </ul>
    )}
  </>
}

function LinkRow({ link, fresh, stale, refreshing, onRefresh, onRevoke }: {
  link: BenchmarkShareDto
  fresh: boolean
  /** The benchmark changed since the page was last written. */
  stale: boolean
  refreshing: boolean
  onRefresh: () => void
  onRevoke: () => void
}) {
  const t = useTranslate()
  const row = useRef<HTMLLIElement>(null)
  // The button that made it left with its tab: what one does next is here.
  useEffect(() => { if (fresh) giveFocus(row.current?.querySelector<HTMLElement>('[data-share-copy]')) }, [fresh])
  const when = [
    t('export.links.created', { date: formatDate(link.createdAt, DAY) }),
    link.refreshedAt ? t('benchmark.share.links.refreshed', { date: formatDateTime(link.refreshedAt, { dateStyle: 'medium', timeStyle: 'short' }) }) : null,
    link.expiresAt ? t('benchmark.share.links.expires', { date: formatDate(link.expiresAt, DAY) }) : t('benchmark.share.links.endless'),
  ].filter(Boolean).join(', ')
  const old = !link.refreshable
  return (
    <li ref={row} data-share-link={link.id} data-share-published={fresh ? '' : undefined}>
      <span className="flex min-w-0 flex-1 flex-col">
        <b className="truncate">{link.title}</b>
        <span className="flex min-w-0 items-center gap-3 text-xs text-ink-faint">
          {link.url ? <Tooltip label={<KeyTip label={link.url} detail={when} />}><a href={link.url} target="_blank" rel="noreferrer" className="bench-address">{link.url.replace(/^https?:\/\//, '')}</a></Tooltip> : null}
          {fresh && !link.refreshedAt ? <span role="status" className="inline-flex shrink-0 items-center gap-1 text-positive"><Check size={12} aria-hidden="true" />{t('export.published')}</span>
            : stale && !old ? <span className="inline-flex min-w-0 items-center gap-1 text-caution" data-share-link-stale=""><TriangleAlert size={12} aria-hidden="true" className="shrink-0" /><span className="truncate">{t('benchmark.share.links.staleShort')}</span></span>
            : <span className="truncate">{when}</span>}
        </span>
      </span>
      {stale && !old
        ? <Button type="button" size="low" variant="secondary" busy={refreshing} title={t('benchmark.share.links.refreshHint')} onClick={onRefresh} data-share-refresh="">{t('benchmark.share.links.refresh')}</Button>
        : <IconButton type="button" size="sm" label={t('benchmark.share.links.refreshPage')} aria-disabled={old || refreshing || undefined} className={old ? 'opacity-45' : undefined} title={<KeyTip label={t('benchmark.share.links.refreshPage')} detail={t(old ? 'benchmark.share.links.notRefreshable' : 'benchmark.share.links.sameAddress')} />} onClick={old || refreshing ? undefined : onRefresh} data-share-refresh=""><RefreshCw size={16} /></IconButton>}
      {link.url ? <CopyKey text={link.url} label={t('export.copy')} copied={t('export.copied')} failed={t('export.copyFailed')} data-share-copy="" /> : null}
      <IconButton type="button" size="sm" label={t('export.revoke')} onClick={onRevoke} data-share-revoke=""><Unlink size={16} /></IconButton>
    </li>
  )
}
