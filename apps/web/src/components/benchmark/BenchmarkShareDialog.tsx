import { Check, Copy, Download, ExternalLink, Eye, Link2, MonitorPlay, RefreshCw, Share2 } from 'lucide-react'
import { useState } from 'react'
import {
  MAX_BENCHMARK_NAME_CHARS,
  MAX_BENCHMARK_SHARE_NOTE_CHARS,
  variantAgent,
  type BenchmarkDto,
  type BenchmarkShareDto,
} from '@sillage/protocol'
import { openPagePreview, openSlides, useRefreshBenchmarkShare, useRevokeBenchmarkShare } from '../../lib/benchmarks'
import { useCopy } from '../../lib/clipboard'
import { formatDate, formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { shareRuns, useBenchmarkSharePage, type BenchmarkSharePage } from '../../lib/use-benchmark-share'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { Banner, Button, ConfirmDialog, Field, IconButton, Segmented, Select, Switch, Tabs, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { BenchmarkShareWindow } from './BenchmarkShareWindow'
import { Verdict } from './ShareVerdict'

/**
 * Turns a benchmark into a page for people who do not have Sillage: what each variant built, live
 * when it is made of plain files, with the numbers beside it. The same page leaves as a public
 * link where the instance has a public address, and as a zip everywhere.
 */
export default function BenchmarkShareDialog({ benchmark, onClose }: { benchmark: BenchmarkDto; onClose: () => void }) {
  const phone = usePhoneLayout()
  const share = useBenchmarkSharePage(benchmark)
  return phone ? <PhoneShare benchmark={benchmark} share={share} onClose={onClose} /> : <BenchmarkShareWindow benchmark={benchmark} share={share} onClose={onClose} />
}

function PhoneShare({ benchmark, share, onClose }: { benchmark: BenchmarkDto; share: BenchmarkSharePage; onClose: () => void }) {
  const t = useTranslate()
  const { publicSharing, state, publish, published, options, set, cleaned, expiry, setExpiry, featured, toggleFeatured, runs, shown, live, rated, commented, titleTooLong, titled, ready, canPublish, links } = share
  const [tab, setTab] = useState<'page' | 'links'>('page')

  const page = (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <Field
          label={t('benchmark.share.title')}
          value={options.title}
          maxLength={MAX_BENCHMARK_NAME_CHARS}
          error={titleTooLong ? t('benchmark.share.titleTooLong', { max: MAX_BENCHMARK_NAME_CHARS }) : undefined}
          onChange={(event) => set({ title: event.target.value })}
        />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink-soft">{t('benchmark.share.note')}</span>
          <textarea
            rows={3}
            maxLength={MAX_BENCHMARK_SHARE_NOTE_CHARS}
            value={options.note}
            placeholder={t('benchmark.share.notePlaceholder')}
            onChange={(event) => set({ note: event.target.value })}
            className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent"
          />
        </label>
        <div className="flex flex-col divide-y divide-line rounded-lg border border-line">
          <Option label={t('benchmark.share.option.prompt')} hint={benchmark.inputs.length ? t('benchmark.share.option.promptFilesHint') : undefined} checked={options.includePrompt} onChange={(includePrompt) => set({ includePrompt })} />
          <Option label={t('benchmark.share.option.responses')} checked={options.includeResponses} onChange={(includeResponses) => set({ includeResponses })} />
          <Option label={t('benchmark.share.option.metrics')} hint={t('benchmark.share.option.metricsHint')} checked={options.includeMetrics} onChange={(includeMetrics) => set({ includeMetrics })} />
          <Option
            label={t('benchmark.share.option.chart')}
            hint={t(options.includeMetrics ? 'benchmark.share.option.chartHint' : 'benchmark.share.option.chartNeedsMetrics')}
            checked={options.includeMetrics && options.includeChart}
            disabled={!options.includeMetrics}
            onChange={(includeChart) => set({ includeChart })}
          />
          {rated ? <Option label={t('benchmark.share.option.ratings')} checked={options.includeRatings} onChange={(includeRatings) => set({ includeRatings })} /> : null}
          {commented ? <Option label={t('benchmark.share.option.comments')} hint={t('benchmark.share.option.commentsHint')} checked={options.includeComments} onChange={(includeComments) => set({ includeComments })} /> : null}
          <Option label={t('benchmark.share.option.slides')} hint={t('benchmark.share.option.slidesHint')} checked={options.includeSlides} onChange={(includeSlides) => set({ includeSlides })} />
          <Option label={t('benchmark.share.option.blind')} hint={t('benchmark.share.option.blindHint')} checked={options.blind} onChange={(blind) => set({ blind })} />
          {options.blind ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2" data-share-reveal>
              <p className="min-w-0 flex-1 text-sm">{t('benchmark.share.option.revealAt')}</p>
              <Segmented
                label={t('benchmark.share.option.revealAt')}
                value={options.revealAt}
                onChange={(revealAt) => set({ revealAt })}
                options={[
                  { value: 'each', label: t('benchmark.share.option.revealEach'), text: t('benchmark.share.option.revealEach') },
                  { value: 'end', label: t('benchmark.share.option.revealEnd'), text: t('benchmark.share.option.revealEnd') },
                ]}
              />
            </div>
          ) : null}
        </div>
        {benchmark.comparisons.length > 0 ? (
          <div className="flex flex-col gap-1.5" data-share-comparisons>
            <h3 className="text-sm font-medium text-ink-soft">{t('benchmark.share.comparisons')}</h3>
            <p className="text-xs leading-relaxed text-ink-faint">{t('benchmark.share.comparisonsHint')}</p>
            <div className="flex flex-col divide-y divide-line rounded-lg border border-line">
              {benchmark.comparisons.map((comparison) => (
                <Option
                  key={comparison.id}
                  label={comparison.title || comparison.variantIds.map((id) => benchmark.variants.find((variant) => variant.id === id)?.label ?? id).join(' vs ')}
                  checked={featured(comparison.id)}
                  onChange={(on) => toggleFeatured(comparison.id, on)}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-medium text-ink-soft">{t('benchmark.share.contents')}</h3>
        {state.isPending ? <p role="status" className="text-sm text-ink-faint">{t('benchmark.share.checking')}</p>
          : state.isError ? <Banner>{state.error.message}</Banner>
          : <>
            <p className="text-xs text-ink-faint" data-share-summary>
              {t('benchmark.share.summary', { live, total: runs.length })}
              {shown > live ? ` ${t('benchmark.share.summary.files', { count: shown - live })}` : ''}
              {runs.length > shown ? ` ${t('benchmark.share.summary.rest')}` : ''}
            </p>
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" data-share-runs>
              {shareRuns(benchmark, runs).map(({ run, variant, verdict }) => (
                <li key={run.id} className="flex items-start gap-2.5 px-3 py-2.5" data-share-run={verdict?.mode ?? 'none'}>
                  <span className="mt-0.5 shrink-0"><AgentIcon agent={variantAgent(variant)} size={15} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">
                      {variant.label}
                      {benchmark.repetitions > 1 ? <span className="text-ink-faint"> · {t('benchmark.table.repetition', { n: run.repetition })}</span> : null}
                    </p>
                    <Verdict verdict={verdict} className="leading-relaxed" />
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-xs leading-relaxed text-ink-faint">{t('benchmark.share.detection')}</p>
          </>}
      </div>
    </div>
  )

  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content size="full" width="65rem" busy={publish.isPending} className="h-[calc(100dvh-3rem-var(--sg-window-bar,0px))] max-h-none" data-benchmark-share>
        <Sheet.Header title={t('benchmark.share')} icon={<Share2 size={18} />} hint={t('benchmark.share.description')} />

        {/* No top padding above pinned tabs: what scrolls under them would show through it. */}
        <Sheet.Body className={cx('px-4 sm:px-6', publicSharing && 'pt-0')}>
          {publicSharing ? (
            <Tabs label={t('benchmark.share')} value={tab} onChange={setTab} tabs={[
              { value: 'page', label: t('benchmark.share.tab.page') },
              { value: 'links', label: t('benchmark.share.tab.links', { count: links.length }) },
            ]}>
              {tab === 'page' ? page : <Links benchmark={benchmark} links={links} pending={state.isPending} />}
            </Tabs>
          ) : page}
        </Sheet.Body>

        {tab === 'page' ? (
          <Sheet.Footer className="flex-col items-stretch gap-3 px-4 sm:px-6">
            {publish.error ? <Banner>{publish.error.message}</Banner> : null}
            {published?.url ? <PublishedLink url={published.url} /> : null}
            {publicSharing && state.data && !state.data.canPublish ? <Banner tone="info">{t('benchmark.share.needsAddress')}</Banner> : null}
            <div className="flex flex-wrap items-end justify-end gap-2">
              <p className="mr-auto min-w-0 flex-1 basis-56 text-xs leading-relaxed text-ink-faint">
                {t(publicSharing ? 'benchmark.share.archiveHint' : 'benchmark.share.archiveOnly')}
              </p>
              {/* Rendered live over the run folders: what the link or the archive would show, before making them. */}
              <Button size="sm" variant="secondary" icon={<Eye size={15} />} disabled={!titled} onClick={() => openPagePreview(benchmark.id, cleaned)} title={t('benchmark.share.previewHint')} data-share-preview>
                {t('benchmark.share.preview')}
              </Button>
              <Button size="sm" variant="secondary" icon={<MonitorPlay size={15} />} disabled={!titled} onClick={() => openSlides(benchmark.id, cleaned)} title={t('benchmark.page.presentHint')} data-share-present>
                {t('benchmark.page.present')}
              </Button>
              {/* A plain link: the browser streams the archive to disk without holding it in memory. */}
              <a
                href={share.archive}
                aria-disabled={!ready}
                className={cx(
                  'inline-flex h-11 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap md:h-9 pointer-coarse:h-11',
                  !ready && 'pointer-events-none opacity-45',
                  canPublish ? 'surface border border-line text-ink transition-colors hover:border-line-strong' : 'sg-primary',
                )}
                data-share-archive
              >
                <Download size={15} />{t('benchmark.share.archive')}
              </a>
              {canPublish ? <>
                <Select
                  className="w-40"
                  value={expiry}
                  onChange={setExpiry}
                  options={[
                    { value: '7', label: t('benchmark.share.expiry.7') },
                    { value: '30', label: t('export.expiry.30') },
                    { value: 'never', label: t('export.expiry.never') },
                  ]}
                />
                <Button
                  size="sm"
                  icon={<Link2 size={15} />}
                  busy={publish.isPending}
                  disabled={!ready || shown === 0}
                  onClick={() => share.publishLink()}
                >
                  {t('benchmark.share.publish')}
                </Button>
              </> : null}
            </div>
          </Sheet.Footer>
        ) : null}
      </Sheet.Content>
    </Sheet.Root>
  )
}

function Option({ label, hint, checked, disabled = false, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className={cx('flex items-center gap-3 px-3 py-2', disabled && 'opacity-60')}>
      <div className="min-w-0 flex-1">
        <p className="text-sm">{label}</p>
        {hint ? <p className="text-xs leading-relaxed text-ink-faint">{hint}</p> : null}
      </div>
      <Switch label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

function PublishedLink({ url }: { url: string }) {
  const t = useTranslate()
  const copy = useCopy()
  return (
    <div className="flex items-center gap-2 rounded-md border border-positive/35 bg-positive/10 py-1 pr-1 pl-3" role="status" data-share-published>
      <Check size={15} className="shrink-0 text-positive" />
      <a href={url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm text-ink hover:underline">{url}</a>
      <IconButton size="sm" label={t(copy.state === 'copied' ? 'export.copied' : 'export.copy')} onClick={() => copy.copy(url)}>
        {copy.state === 'copied' ? <Check size={15} /> : <Copy size={15} />}
      </IconButton>
      <a href={url} target="_blank" rel="noreferrer"><IconButton size="sm" label={t('benchmark.outputs.open')} tabIndex={-1}><ExternalLink size={15} /></IconButton></a>
    </div>
  )
}

function Links({ benchmark, links, pending }: { benchmark: BenchmarkDto; links: BenchmarkShareDto[]; pending: boolean }) {
  const t = useTranslate()
  const revoke = useRevokeBenchmarkShare(benchmark.id)
  const refresh = useRefreshBenchmarkShare(benchmark.id)
  const [removing, setRemoving] = useState<BenchmarkShareDto | null>(null)
  if (pending) return <p role="status" className="text-sm text-ink-faint">{t('benchmark.share.checking')}</p>
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm leading-relaxed text-ink-faint">{t('benchmark.share.links.hint')}</p>
      {revoke.error ? <Banner>{revoke.error.message}</Banner> : null}
      {refresh.error ? <Banner>{refresh.error.message}</Banner> : null}
      {links.length === 0 ? <p className="py-10 text-center text-sm text-ink-faint">{t('benchmark.share.links.none')}</p> : (
        <ul className="divide-y divide-line" data-share-links>
          {links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              // Measured runs, ratings and lineup edits all move the benchmark's update time.
              stale={benchmark.updatedAt > (link.refreshedAt ?? link.createdAt)}
              refreshing={refresh.isPending && refresh.variables === link.id}
              onRefresh={() => refresh.mutate(link.id)}
              onRevoke={() => setRemoving(link)}
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => { if (!open) setRemoving(null) }}
        title={t('export.revoke.title')}
        confirmLabel={t('export.revoke')}
        tone="critical"
        busy={revoke.isPending}
        onConfirm={() => removing && revoke.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      >
        {t('benchmark.share.links.revoke')}
      </ConfirmDialog>
    </div>
  )
}

function LinkRow({ link, stale, refreshing, onRefresh, onRevoke }: {
  link: BenchmarkShareDto
  /** The benchmark changed since the page was last written. */
  stale: boolean
  refreshing: boolean
  onRefresh: () => void
  onRevoke: () => void
}) {
  const t = useTranslate()
  const copy = useCopy()
  return (
    <li className="flex flex-wrap items-center gap-2 py-3" data-share-link={link.id}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{link.title}</p>
        {link.url ? <a href={link.url} target="_blank" rel="noreferrer" className="block truncate text-xs text-accent hover:underline">{link.url}</a> : null}
        <p className="mt-0.5 text-xs text-ink-faint">
          {t('export.links.created', { date: formatDate(link.createdAt) })}
          {link.refreshedAt ? ` · ${t('benchmark.share.links.refreshed', { date: formatDateTime(link.refreshedAt, { dateStyle: 'medium', timeStyle: 'short' }) })}` : ''}
          {' · '}{t('export.expiry')}: {link.expiresAt ? formatDate(link.expiresAt) : t('export.expiry.never')}
        </p>
        {link.refreshable
          ? (stale ? <p className="mt-0.5 text-xs sg-notice sg-notice-caution sg-notice-message" data-share-link-stale>{t('benchmark.share.links.stale')}</p> : null)
          : <p className="mt-0.5 text-xs text-ink-faint">{t('benchmark.share.links.notRefreshable')}</p>}
      </div>
      {link.url ? (
        <IconButton label={t(copy.state === 'copied' ? 'export.copied' : 'export.copy')} onClick={() => copy.copy(link.url!)}>
          {copy.state === 'copied' ? <Check size={16} /> : <Copy size={16} />}
        </IconButton>
      ) : null}
      <Button
        variant={stale && link.refreshable ? 'primary' : 'secondary'}
        size="sm"
        icon={<RefreshCw size={14} />}
        disabled={!link.refreshable}
        busy={refreshing}
        title={t('benchmark.share.links.refreshHint')}
        onClick={onRefresh}
        data-share-refresh
      >
        {t('benchmark.share.links.refresh')}
      </Button>
      <Button variant="danger" size="sm" onClick={onRevoke}>{t('export.revoke')}</Button>
    </li>
  )
}
