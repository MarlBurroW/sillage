import { ChevronDown, FileText, FlaskConical, Paperclip, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type FocusEvent } from 'react'
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_BENCHMARK_CHECK_CHARS,
  MAX_CHECK_TIMEOUT_SECONDS,
  MIN_CHECK_TIMEOUT_SECONDS,
  MAX_BENCHMARK_NAME_CHARS,
  MAX_BENCHMARK_PROMPT_CHARS,
  MAX_BENCHMARK_VARIANTS,
} from '@sillage/protocol'
import { fieldAttributes } from '../../lib/field-kind'
import { formatBytes, formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import type { NewBenchmark } from '../../lib/use-new-benchmark'
import { useMediaQuery } from '../../lib/viewport'
import { AttachmentTray } from '../chat/AttachmentTray'
import { Banner, Button, Field, IconButton, InfoHint, Screen, ScreenHeader, cx } from '../ui'
import { ComparisonsField } from './ComparisonsField'
import { LineupEditor } from './LineupEditor'
import { ManagePresetsDialog, SavePresetDialog } from './PresetDialogs'
import { PresetsMenu } from './PresetsMenu'
import { RunSettingsFields } from './RunSettingsFields'

/**
 * Creation form on a phone: the task (name, prompt, starting files, check script), then the lineup,
 * and a launch bar that stays in view with the first thing still missing.
 */
export function NewBenchmarkPhone({ benchmark }: { benchmark: NewBenchmark }) {
  const t = useTranslate()
  const { form, update, files, presets, run, sessions, blocking, valid, create, openKey, setOpenKey } = benchmark
  const promptId = useId()
  const checkId = useId()
  const coarse = useMediaQuery('(pointer: coarse)')
  const back = usePhoneBack()
  const elsewhere = useWaitingElsewhere()
  const [checkOpen, setCheckOpen] = useState(() => benchmark.copied && form.checkScript !== '')
  const [typing, setTyping] = useState(false)
  const [dialog, setDialog] = useState<'save' | 'manage' | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const prompt = useRef<HTMLTextAreaElement>(null)

  // The prompt grows with its text up to most of the screen, then scrolls inside.
  useLayoutEffect(() => {
    const element = prompt.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight + 2}px`
  }, [form.prompt])

  // On a phone, the keyboard leaves little room: the launch bar steps aside while a field is edited.
  const onFocusChange = (event: FocusEvent<HTMLFormElement>, focused: boolean) => {
    const target = event.target as HTMLElement
    if (target.matches('input:not([type="file"]):not([type="checkbox"]), textarea')) setTyping(focused)
  }
  const checkFirstLine = form.checkScript.trim().split('\n')[0] ?? ''
  const promptLength = form.prompt.length

  return (
    <Screen>
      <ScreenHeader title={t('benchmark.new')} back={back} waiting={elsewhere} actions={<PresetsMenu {...presets} onSaveAs={() => setDialog('save')} onManage={() => setDialog('manage')} />} />
      <form
        className="@container/benchmark-form scroll-y flex min-h-0 flex-1 flex-col"
        onSubmit={benchmark.onFormSubmit}
        onKeyDown={benchmark.onFormKeyDown}
        onFocus={(event) => onFocusChange(event, true)}
        onBlur={(event) => onFocusChange(event, false)}
      >
        <div className="mx-auto grid w-full max-w-3xl flex-1 content-start gap-6 p-4 md:p-6 @min-[64rem]/benchmark-form:max-w-[90rem] @min-[64rem]/benchmark-form:grid-cols-[minmax(0,1fr)_minmax(30rem,36rem)] @min-[64rem]/benchmark-form:gap-8">
          <div className="flex min-w-0 flex-col gap-5" data-benchmark-task>
            <Field
              label={t('benchmark.form.name')}
              value={form.name}
              maxLength={MAX_BENCHMARK_NAME_CHARS}
              placeholder={t('benchmark.form.namePlaceholder')}
              onChange={(event) => update({ name: event.target.value })}
            />

            <div className="flex flex-col gap-1.5">
              <div className="flex items-end justify-between gap-2">
                <span className="flex items-center">
                  <label htmlFor={promptId} className="text-sm font-medium text-ink-soft">{t('benchmark.form.prompt')}</label>
                  <InfoHint label={t('benchmark.form.prompt')}>{t('benchmark.form.promptHint')}</InfoHint>
                </span>
                <span className={cx('text-xs tabular-nums', promptLength > MAX_BENCHMARK_PROMPT_CHARS * 0.9 ? 'text-caution' : 'text-ink-faint')} data-prompt-count>
                  {t('benchmark.form.promptCount', { count: formatCount(promptLength), max: formatCount(MAX_BENCHMARK_PROMPT_CHARS) })}
                </span>
              </div>
              <textarea
                ref={prompt}
                id={promptId}
                maxLength={MAX_BENCHMARK_PROMPT_CHARS}
                value={form.prompt}
                placeholder={t('benchmark.form.promptPlaceholder')}
                onChange={(event) => update({ prompt: event.target.value })}
                className="max-h-[60dvh] min-h-40 resize-none overflow-y-auto rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent md:min-h-56"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-ink-soft">{t('benchmark.form.inputs')}</span>
                <InfoHint label={t('benchmark.form.inputs')}>{t('benchmark.form.inputsHint', { max: MAX_ATTACHMENTS_PER_MESSAGE })}</InfoHint>
                <input ref={fileInput} type="file" multiple hidden onChange={(event) => { void files.add(event.target.files); event.target.value = '' }} />
                <IconButton type="button"
                  size="sm"
                  label={t('benchmark.form.addInput')}
                  title={t('benchmark.form.inputsHint', { max: MAX_ATTACHMENTS_PER_MESSAGE })}
                  disabled={files.count >= MAX_ATTACHMENTS_PER_MESSAGE}
                  onClick={() => fileInput.current?.click()}
                >
                  <Paperclip size={15} />
                </IconButton>
              </div>
              {form.inherited ? (
                <div className="flex items-start gap-2 rounded-md border border-line bg-surface-high px-3 py-2 text-xs" data-inherited-inputs>
                  <FileText size={14} className="mt-0.5 shrink-0 text-ink-faint" />
                  <div className="min-w-0 flex-1">
                    <p className="text-ink-soft">{t('benchmark.form.inherited', { name: form.inherited.name })}</p>
                    <p className="truncate text-ink-faint">{form.inherited.inputs.map((input) => `${input.filename} (${formatBytes(input.sizeBytes)})`).join(', ')}</p>
                  </div>
                  <IconButton type="button" size="sm" label={t('benchmark.form.inheritedRemove')} onClick={() => update({ inherited: null })}><X size={14} /></IconButton>
                </div>
              ) : null}
              <AttachmentTray attachments={files.inputs} uploading={files.uploading} onRemove={files.remove} />
              {files.error ? <Banner>{files.error}</Banner> : null}
            </div>

            <div className="rounded-lg border border-line" data-benchmark-check-block>
              <button
                type="button"
                aria-expanded={checkOpen}
                aria-controls={checkId}
                onClick={() => setCheckOpen((open) => !open)}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink-soft">{t('benchmark.form.check')}</span>
                  <span className="block truncate font-mono text-xs text-ink-faint">
                    {checkFirstLine ? t('benchmark.form.checkSummary', { line: checkFirstLine, seconds: form.checkTimeout }) : t('benchmark.form.checkNone')}
                  </span>
                </span>
                <ChevronDown size={16} className={cx('shrink-0 text-ink-faint transition-transform', checkOpen && 'rotate-180')} />
              </button>
              {checkOpen ? (
                <div id={checkId} className="flex flex-col gap-2 border-t border-line px-3 pt-2 pb-3">
                  <textarea
                    {...fieldAttributes('code')}
                    aria-label={t('benchmark.form.check')}
                    rows={5}
                    maxLength={MAX_BENCHMARK_CHECK_CHARS}
                    value={form.checkScript}
                    placeholder={t('benchmark.form.checkPlaceholder')}
                    onChange={(event) => update({ checkScript: event.target.value })}
                    className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-xs text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent"
                  />
                  <details className="text-xs text-ink-faint">
                    <summary className="cursor-pointer py-1 text-ink-soft">{t('benchmark.form.checkContext')}</summary>
                    <p className="mt-1">{t('benchmark.form.checkHint')}</p>
                    <p className="mt-1 font-mono">SILLAGE_RUN_DIR SILLAGE_RESPONSE_FILE SILLAGE_RUN_STATUS SILLAGE_VARIANT SILLAGE_AGENT SILLAGE_MODEL SILLAGE_EFFORT SILLAGE_REPETITION</p>
                  </details>
                  {form.checkScript.trim() ? (
                    <div className="max-w-56">
                      <Field
                        label={t('benchmark.form.checkTimeout')}
                        type="number"
                        min={MIN_CHECK_TIMEOUT_SECONDS}
                        max={MAX_CHECK_TIMEOUT_SECONDS}
                        error={benchmark.script.timeoutValid ? undefined : t('benchmark.form.checkTimeoutInvalid', { min: MIN_CHECK_TIMEOUT_SECONDS, max: MAX_CHECK_TIMEOUT_SECONDS })}
                        value={form.checkTimeout}
                        onChange={(event) => update({ checkTimeout: event.target.value })}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="@container/lineup flex min-w-0 flex-col gap-5" data-benchmark-lineup-column>
            <LineupEditor
              {...benchmark.lineup}
              expandedKey={openKey}
              onExpandedKeyChange={setOpenKey}
              maxRows={MAX_BENCHMARK_VARIANTS}
              addLimit={t('benchmark.lineup.limit', { max: MAX_BENCHMARK_VARIANTS })}
              undo={benchmark.undo}
              heading={<>
                <h2 className="text-sm font-medium text-ink-soft">{t('benchmark.form.variants')}</h2>
                <InfoHint label={t('benchmark.form.variantsInfo')}>
                  <span className="flex flex-col gap-1.5"><span>{t('benchmark.form.variantsHint')}</span><span>{t('benchmark.form.unattended')}</span></span>
                </InfoHint>
                {form.preset ? (
                  <span className="truncate text-xs text-ink-faint" data-preset-tag>
                    {t('benchmark.preset.from', { name: form.preset.name })}{presets.loaded?.modified ? ` · ${t('benchmark.preset.modified')}` : ''}
                  </span>
                ) : null}
              </>}
            />
            <ComparisonsField
              rows={form.rows}
              comparisons={form.comparisons}
              onChange={(comparisons) => update({ comparisons })}
            />
            <div className="grid items-start gap-4 @min-[34rem]/lineup:grid-cols-3">
              <RunSettingsFields draft={form.settings} onChange={(settings) => update({ settings })} />
            </div>
          </div>
        </div>

        <div className={cx('sticky bottom-0 z-10 mt-auto border-t border-line bg-surface/95 backdrop-blur-sm', coarse && typing && 'hidden')} data-benchmark-launch-bar>
          <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-6 @min-[64rem]/benchmark-form:max-w-[90rem]">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink tabular-nums" data-benchmark-total>
                {t('benchmark.form.sessions', {
                  variants: t(form.rows.length === 1 ? 'benchmark.preset.variants.one' : 'benchmark.preset.variants', { count: form.rows.length }),
                  runs: t((run?.repetitions ?? 0) === 1 ? 'benchmark.form.runsCount.one' : 'benchmark.form.runsCount', { count: run?.repetitions ?? '?' }),
                  sessions: t(sessions === 1 ? 'benchmark.form.sessionsCount.one' : 'benchmark.form.sessionsCount', { count: sessions }),
                })}
              </p>
              {create.isError ? <p className="text-xs sg-notice sg-notice-critical sg-notice-message">{create.error.message}</p>
                : blocking ? <p className="text-xs sg-notice sg-notice-caution sg-notice-message" data-benchmark-blocking>{blocking.text}</p>
                  : <p className="flex items-center gap-1 text-xs text-ink-faint">
                    <span className="truncate">{t('benchmark.form.isolationShort')}</span>
                    <InfoHint label={t('benchmark.form.isolationTitle')} size={13}>{t('benchmark.form.isolation')}</InfoHint>
                  </p>}
              {presets.updateError ? <p className="text-xs sg-notice sg-notice-critical sg-notice-message" data-preset-update-error>{t('benchmark.preset.updateFailed', { message: presets.updateError.message })}</p> : null}
            </div>
            <Button type="submit" disabled={!valid} busy={create.isPending} icon={<FlaskConical size={15} />} data-benchmark-launch>
              {t('benchmark.form.launch')}
            </Button>
          </div>
        </div>
      </form>

      {dialog === 'save' ? <SavePresetDialog open onOpenChange={(open) => { if (!open) setDialog(null) }} {...presets.save} /> : null}
      <ManagePresetsDialog open={dialog === 'manage'} onOpenChange={(open) => { if (!open) setDialog(null) }} presets={presets.all} onLoad={presets.load} />
    </Screen>
  )
}
