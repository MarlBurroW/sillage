import { BookmarkPlus, ListOrdered, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { MAX_BENCHMARK_TOTAL_VARIANTS, type BenchmarkDto } from '@sillage/protocol'
import { useBenchmarkPresets } from '../../lib/benchmarks'
import { useTranslate } from '../../lib/i18n'
import { useContinuedLineup, type ContinuedLineup } from '../../lib/use-continued-lineup'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, Button, ConfirmDialog, IconButton } from '../ui'
import * as Sheet from '../ui/Sheet'
import { LineupEditor } from './LineupEditor'
import { LineupWindow } from './LineupWindow'
import { SavePresetDialog } from './PresetDialogs'

/** The variants of a benchmark that started: their order, their names, new ones and removals. */
export default function LineupDialog({ benchmark, intent, onClose }: {
  benchmark: BenchmarkDto
  /** `add` is asked by the page's own « add »: the window opens on what to add. */
  intent: 'edit' | 'add'
  onClose: () => void
}) {
  const phone = usePhoneLayout()
  const lineup = useContinuedLineup(benchmark, { seeded: phone && intent === 'add', onSaved: onClose })
  if (phone) return <PhoneLineup benchmark={benchmark} lineup={lineup} onClose={onClose} />
  return <LineupWindow benchmark={benchmark} lineup={lineup} adding={intent === 'add'} onClose={onClose} />
}

function PhoneLineup({ benchmark, lineup, onClose }: { benchmark: BenchmarkDto; lineup: ContinuedLineup; onClose: () => void }) {
  const t = useTranslate()
  const presets = useBenchmarkPresets()
  const [discarding, setDiscarding] = useState(false)
  const [savingPreset, setSavingPreset] = useState(false)
  const { openKey, setOpenKey, save, submit, stale, reload, blind, confirming, setConfirming, needsConfirmation, changed, problem, kept, added, removing, launches } = lineup

  const requestClose = () => {
    if (save.isPending) return
    if (changed) setDiscarding(true)
    else onClose()
  }

  /**
   * Escape belongs first to what is open inside the window: a keyboard move in progress, then an
   * open row. Only then does it close the window, and not over unsaved edits without asking.
   */
  const onEscapeKeyDown = (event: KeyboardEvent) => {
    // A save under way lands whatever happens to the window: nothing to discard, nothing to close.
    if (save.isPending) {
      event.preventDefault()
      return
    }
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('[data-lineup-row]') && active.getAttribute('aria-pressed') === 'true') {
      event.preventDefault()
      return
    }
    if (openKey !== null) {
      event.preventDefault()
      const key = openKey
      setOpenKey(null)
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-lineup-row="${CSS.escape(key)}"] button[aria-controls]`)?.focus())
      return
    }
    if (changed) {
      event.preventDefault()
      setDiscarding(true)
    }
  }

  const summary = [
    added.length
      ? t(added.length === 1 ? 'benchmark.lineup.dialog.new.one' : 'benchmark.lineup.dialog.new', { count: added.length })
      : null,
    launches
      ? t(launches === 1 ? 'benchmark.lineup.dialog.launch.one' : 'benchmark.lineup.dialog.launch', { count: launches })
      : null,
    removing.length
      ? t(removing.length === 1 ? 'benchmark.lineup.dialog.removing.one' : 'benchmark.lineup.dialog.removing', { count: removing.length })
      : null,
  ].filter(Boolean).join(' · ') || t('benchmark.lineup.dialog.unchanged')

  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) requestClose() }}>
      {/* It asks before dropping the changes by itself: `dirty` would ask twice. */}
      <Sheet.Content size="full" width="56rem" dirty={false} busy={save.isPending} className="h-[calc(100dvh-3rem-var(--sg-window-bar,0px))] max-h-none"
        onEscapeKeyDown={onEscapeKeyDown} data-benchmark-lineup-dialog>
        <Sheet.Header title={t('benchmark.lineup.dialog.title', { name: benchmark.name })} icon={<ListOrdered size={18} />} hint={t('benchmark.lineup.dialog.description')} />

        <Sheet.Body className="@container/lineup px-4 sm:px-6">
          <div className="flex flex-col gap-3">
            {blind ? <Banner tone="caution">{t('benchmark.lineup.dialog.blind')}</Banner> : null}
            {stale ? (
              <div className="flex flex-wrap items-center gap-2 sg-notice sg-notice-caution px-3 py-2 text-sm" role="alert" data-lineup-stale>
                <p className="min-w-0 flex-1 text-ink">{t('benchmark.lineup.dialog.changed')}</p>
                <Button type="button" size="sm" variant="secondary" icon={<RotateCcw size={14} />} busy={!lineup.reloadable} onClick={reload} data-lineup-reload>{t('benchmark.lineup.dialog.reload')}</Button>
              </div>
            ) : null}
            <LineupEditor
              {...lineup.source}
              expandedKey={openKey}
              onExpandedKeyChange={setOpenKey}
              maxRows={MAX_BENCHMARK_TOTAL_VARIANTS}
              addLimit={lineup.limit}
              undo={lineup.undo}
              heading={<h3 className="text-sm font-medium text-ink-soft">{t('benchmark.form.variants')}</h3>}
              // Never disabled: above the preset limit its window says why it cannot save, which a
              // greyed-out icon could only tell a mouse, not a keyboard or a finger.
              toolbar={
                <IconButton type="button" size="sm" label={t('benchmark.lineup.dialog.savePreset')} onClick={() => setSavingPreset(true)}>
                  <BookmarkPlus size={15} />
                </IconButton>
              }
            />
          </div>
        </Sheet.Body>

        <Sheet.Footer className="flex-wrap gap-x-4 gap-y-2 px-4 sm:px-6">
          <div className="mr-auto min-w-0 flex-1 basis-56">
            <p className="text-sm text-ink" data-lineup-summary>{summary}</p>
            {problem ? <p className="text-xs sg-notice sg-notice-caution sg-notice-message">{problem}</p> : null}
            {save.error && !stale ? <p className="text-xs sg-notice sg-notice-critical sg-notice-message" role="alert" data-lineup-error>{save.error.message}</p> : null}
          </div>
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={requestClose}>{t('dialog.cancel')}</Button>
          <Button
            type="button"
            disabled={!changed || problem !== null || stale}
            busy={save.isPending && !confirming}
            onClick={() => (needsConfirmation ? setConfirming(true) : submit(false))}
            data-lineup-save
          >
            {t('benchmark.lineup.dialog.save')}
          </Button>
        </Sheet.Footer>

        <ConfirmDialog
          open={confirming}
          onOpenChange={(open) => { if (!open && !save.isPending) setConfirming(false) }}
          title={t(removing.length === 1 ? 'benchmark.lineup.dialog.confirmTitle.one' : 'benchmark.lineup.dialog.confirmTitle', { count: removing.length })}
          confirmLabel={t('benchmark.lineup.dialog.confirm')}
          tone="critical"
          busy={save.isPending}
          onConfirm={() => submit(true)}
        >
          <p>{t('benchmark.lineup.dialog.confirmBody')}</p>
        </ConfirmDialog>

        <ConfirmDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title={t('benchmark.lineup.dialog.discardTitle')}
          confirmLabel={t('benchmark.lineup.dialog.discard')}
          tone="critical"
          confirmDisabled={save.isPending}
          onConfirm={() => { if (save.isPending) return; setDiscarding(false); onClose() }}
        >
          <p>{t('benchmark.lineup.dialog.discardBody')}</p>
        </ConfirmDialog>

        {savingPreset ? (
          <SavePresetDialog
            open
            onOpenChange={(open) => { if (!open) setSavingPreset(false) }}
            presets={presets.data}
            defaultName={benchmark.name}
            prompt={benchmark.prompt}
            checkScript={benchmark.checkScript}
            variantCount={kept.length}
            blocked={null}
            build={lineup.preset}
          />
        ) : null}
      </Sheet.Content>
    </Sheet.Root>
  )
}
