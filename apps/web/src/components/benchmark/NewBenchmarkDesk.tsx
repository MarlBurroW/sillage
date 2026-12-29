import '../../styles/benchmark.css'
import { BadgeCheck, Bookmark, ArrowUpDown, FlaskConical, FileText, ListPlus, Loader, Paperclip, SquareTerminal, Swords, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_BENCHMARK_CHECK_CHARS,
  MAX_BENCHMARK_COMPARISONS,
  MAX_BENCHMARK_NAME_CHARS,
  MAX_BENCHMARK_PROMPT_CHARS,
  MAX_BENCHMARK_VARIANTS,
  MAX_CHECK_TIMEOUT_SECONDS,
  MIN_CHECK_TIMEOUT_SECONDS,
  type AgentConfig,
  type AttachmentDto,
} from '@sillage/protocol'
import { formatBytes, formatCount } from '../../lib/format'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import type { LineupRow } from '../../lib/benchmark-lineup'
import { useLineup } from '../../lib/use-lineup'
import type { MissingField, NewBenchmark } from '../../lib/use-new-benchmark'
import { ImageViewer } from '../chat/ImageViewer'
import { FormDialog } from '../settings/SettingsKit'
import {
  BarPiece, Bone, Bones, Button, Count, CutText, FieldLabel, GroupHead, IconButton, InfoHint, KeyTip, NumberField, Page, PageBar, PageBody, PageNotice, TextArea, Tooltip, cx,
} from '../ui'
import { AddModelsDialog } from './AddModelsDialog'
import { AddComparisonDialog } from './ComparisonsField'
import { AddCard, LineupCards } from './LineupCards'
import { AddVariantItems, ArrangeMenu } from './LineupMenus'
import { ManagePresetsDialog, SavePresetDialog } from './PresetDialogs'
import { PresetItems } from './PresetsMenu'
import { RunNumbers } from './RunSettingsFields'
import { VariantWindow } from './VariantWindow'

/** What a script finds in its environment. */
const SCRIPT_VARIABLES = ['SILLAGE_RUN_DIR', 'SILLAGE_RESPONSE_FILE', 'SILLAGE_RUN_STATUS', 'SILLAGE_VARIANT', 'SILLAGE_AGENT', 'SILLAGE_MODEL', 'SILLAGE_EFFORT', 'SILLAGE_REPETITION']

type Over = 'script' | 'models' | 'duel' | 'save' | 'manage'

/**
 * A new benchmark on one page: the request, who receives it, how much runs, and a foot that says what
 * launching starts, or what is still missing and where.
 */
export function NewBenchmarkDesk({ benchmark }: {
  /** Null until what it starts from is known. */
  benchmark: NewBenchmark | null
}) {
  const t = useTranslate()
  return benchmark ? <Form benchmark={benchmark} /> : (
    <Page>
      <PageBar back={{ to: '/benchmarks', label: t('benchmark.back') }} mark={<FlaskConical size={20} />} context={<BarPiece to="/benchmarks">{t('benchmark.title')}</BarPiece>} belongs={t('benchmark.title')} title={t('benchmark.new')} />
      <PageBody>
        <Bones label={t('schedule.loading')}>
          <div className="bench-new">
            <Bone className="bench-asked-bone" />
            <div className="bench-cards"><Bone className="bench-card-bone" /><Bone className="bench-card-bone" /></div>
            <Bone className="h-14 w-full rounded-xl" />
          </div>
        </Bones>
      </PageBody>
    </Page>
  )
}

function Form({ benchmark }: { benchmark: NewBenchmark }) {
  const t = useTranslate()
  const { form, update, files, presets, run, sessions, blocking, valid, create, openKey, setOpenKey, lineup: source, undo, script } = benchmark
  const [over, setOver] = useState<Over | null>(null)
  const page = useRef<HTMLFormElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const prompt = useRef<HTMLTextAreaElement>(null)
  const lineup = useLineup({ ...source, onOpen: setOpenKey })
  const open = form.rows.find((row): row is LineupRow & { config: AgentConfig } => row.key === openKey && row.config !== null)

  // The prompt starts as tall as the page leaves it, and grows with its text up to most of the screen.
  useLayoutEffect(() => {
    const element = prompt.current
    if (!element) return
    element.style.height = ''
    if (element.scrollHeight > element.clientHeight) element.style.height = `${element.scrollHeight}px`
  }, [form.prompt])

  const lead = (field: MissingField) => {
    if (field === 'script') return setOver('script')
    if (typeof field === 'object' && form.rows.some((row) => row.key === field.row && row.config)) return setOpenKey(field.row)
    const places = {
      name: '[data-benchmark-task] input[maxlength]', prompt: '[data-benchmark-task] textarea', files: '[data-benchmark-files]', variants: '.bench-card-add, .bench-card-more', settings: '[data-run-setting] input',
    }
    giveFocus(page.current?.querySelector<HTMLElement>(typeof field === 'object' ? `[data-lineup-row="${field.row}"] .bench-card-more` : places[field]))
  }
  const full = files.count >= MAX_ATTACHMENTS_PER_MESSAGE
  const variants = t(form.rows.length === 1 ? 'benchmark.preset.variants.one' : 'benchmark.preset.variants', { count: form.rows.length })
  const runs = t((run?.repetitions ?? 0) === 1 ? 'benchmark.form.runsCount.one' : 'benchmark.form.runsCount', { count: run?.repetitions ?? '?' })
  const choices = { ...presets, onSaveAs: () => setOver('save'), onManage: () => setOver('manage') }

  return (
    <Page>
      <PageBar back={{ to: '/benchmarks', label: t('benchmark.back') }} mark={<FlaskConical size={20} />} context={<BarPiece to="/benchmarks">{t('benchmark.title')}</BarPiece>} belongs={t('benchmark.title')} title={t('benchmark.new')}
        primary={{
          variant: 'secondary', icon: <Bookmark size={16} />, label: presets.loaded?.name ?? t('benchmark.preset.menu'), state: presets.loaded?.modified ? t('benchmark.preset.changedSince') : undefined, hint: t('benchmark.preset.menuHint'),
          menu: <PresetItems {...choices} />, data: { 'data-presets-menu': '' },
        }} />
      {presets.updateError ? <PageNotice tone="critical"><span data-preset-update-error="">{t('benchmark.preset.updateFailed', { message: presets.updateError.message })}</span></PageNotice> : null}
      <form ref={page} className="contents" onSubmit={benchmark.onFormSubmit} onKeyDown={benchmark.onFormKeyDown}>
        <PageBody>
          <div className="bench-new">
            <section className="desk-card bench-asked" data-benchmark-task="" aria-label={t('benchmark.form.prompt')}>
              <input autoComplete="off" value={form.name} maxLength={MAX_BENCHMARK_NAME_CHARS} autoFocus={!benchmark.copied} aria-label={t('benchmark.form.name')} placeholder={t('benchmark.form.nameDesk')}
                onChange={(event) => update({ name: event.target.value })} />
              <textarea ref={prompt} value={form.prompt} maxLength={MAX_BENCHMARK_PROMPT_CHARS} aria-label={t('benchmark.form.prompt')} placeholder={t('benchmark.form.promptDesk')} onChange={(event) => update({ prompt: event.target.value })} />
              <footer>
                <StartingFiles benchmark={benchmark} />
                <input ref={fileInput} type="file" multiple hidden onChange={(event) => { void files.add(event.target.files); event.target.value = '' }} />
                <Tooltip label={<KeyTip label={t('benchmark.form.inputs')} detail={t('benchmark.form.inputsDetail', { max: MAX_ATTACHMENTS_PER_MESSAGE })} />}>
                  <Button type="button" size="low" variant="ghost" icon={<Paperclip size={14} />} disabled={full} onClick={() => fileInput.current?.click()} data-benchmark-files="">{t(files.count ? 'benchmark.form.addFile' : 'benchmark.form.inputs')}</Button>
                </Tooltip>
                <Tooltip label={<KeyTip label={script.written ? <span className="line-clamp-4 font-mono whitespace-pre-wrap">{form.checkScript.trim()}</span> : t('benchmark.form.checkNone')} detail={script.written ? `${form.checkTimeout} s` : t('benchmark.form.checkDetail')} />}>
                  <Button type="button" size="low" variant="ghost" onClick={() => setOver('script')} data-benchmark-check-block=""
                    icon={script.written ? <BadgeCheck size={14} className={script.timeoutValid ? 'text-positive' : 'text-caution'} /> : <SquareTerminal size={14} />}>{t('benchmark.form.check')}</Button>
                </Tooltip>
                <span className={cx('ml-auto tabular-nums', form.prompt.length > MAX_BENCHMARK_PROMPT_CHARS * 0.9 ? 'text-caution' : 'text-ink-faint')} data-prompt-count="">
                  {t('benchmark.form.promptCount', { count: formatCount(form.prompt.length), max: formatCount(MAX_BENCHMARK_PROMPT_CHARS) })}
                </span>
              </footer>
            </section>
            {files.error ? <PageNotice box tone="critical">{files.error}</PageNotice> : null}

            <section className="desk-group" data-benchmark-lineup-column="" data-lineup="">
              <GroupHead title={t('benchmark.form.variants')} aside={<>
                <span className="flex" data-lineup-count=""><Count>{t('benchmark.lineup.count', { count: form.rows.length, max: MAX_BENCHMARK_VARIANTS })}</Count></span>
                <InfoHint label={t('benchmark.form.variantsInfo')}><span className="mb-2 block">{t('benchmark.form.variantsHintCards')}</span>{t('benchmark.form.unattended')}</InfoHint>
                {undo ? <span role="status" className="bench-undone" data-lineup-undo=""><CutText text={undo.message} /><button type="button" className="bench-undo" onClick={undo.onUndo}>{t('benchmark.lineup.undo')}</button></span> : null}
              </>} action={<>
                <Button type="button" size="low" variant="ghost" icon={<ListPlus size={14} />} disabled={!source.canAdd} title={source.canAdd ? undefined : t('benchmark.lineup.limit', { max: MAX_BENCHMARK_VARIANTS })} onClick={() => setOver('models')} data-lineup-add-models="">{t('benchmark.lineup.addModels')}</Button>
                <ArrangeMenu lineup={lineup} trigger={<IconButton type="button" size="sm" label={t('benchmark.lineup.arrange')} disabled={form.rows.length < 2} data-lineup-arrange=""><ArrowUpDown size={16} /></IconButton>} />
              </>} />
              <LineupCards source={source} lineup={lineup} onEdit={setOpenKey} adding={source.canAdd ? (
                <AddCard><AddVariantItems source={source} lineup={lineup} onModels={() => setOver('models')} onDuel={form.comparisons.length < MAX_BENCHMARK_COMPARISONS ? () => setOver('duel') : undefined} /></AddCard>
              ) : null} />
              {form.comparisons.length ? (
                <ul className="bench-duels" data-lineup-comparisons="" aria-label={t('benchmark.lineup.duels')}>
                  {form.comparisons.map((comparison, index) => {
                    const names = comparison.keys.map((key) => lineup.titles.get(key) ?? '?').join(t('benchmark.lineup.duels.vs'))
                    const label = comparison.title ? `${comparison.title} · ${names}` : names
                    return (
                      <li key={index} data-lineup-comparison="">
                        <Swords size={14} aria-hidden="true" />
                        <CutText text={label} />
                        <IconButton type="button" size="sm" label={t('benchmark.lineup.duels.remove', { name: label })} title={t('benchmark.lineup.removeShort')} onClick={() => update({ comparisons: form.comparisons.filter((_, other) => other !== index) })}><X size={12} /></IconButton>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </section>

            <section className="desk-group">
              <GroupHead title={t('benchmark.form.runs')} />
              <div className="desk-card bench-steps"><RunNumbers draft={form.settings} onChange={(settings) => update({ settings })} /></div>
            </section>
          </div>
        </PageBody>

        <footer className="desk-foot bench-launch" data-benchmark-launch-bar="">
          <span className="flex min-w-0 items-baseline gap-2 tabular-nums" data-benchmark-total="">
            <b>{t(sessions === 1 ? 'benchmark.form.sessionsCount.one' : 'benchmark.form.sessionsCount', { count: sessions })}</b>
            <span className="truncate text-ink-faint">{t('benchmark.form.total', { variants, runs })}</span>
          </span>
          <span className="bench-launch-says">
            {create.isError ? <CutText className="text-critical" text={create.error.message} />
              : blocking ? <button type="button" className="bench-missing" onClick={() => lead(blocking.field)} data-benchmark-blocking="">{blocking.text}</button>
              : <><span className="truncate text-xs text-ink-faint">{t('benchmark.form.isolationShort')}</span><InfoHint label={t('benchmark.form.isolationTitle')}>{t('benchmark.form.isolation')}</InfoHint></>}
          </span>
          {benchmark.begun ? <Button type="button" size="sm" variant="ghost" disabled={create.isPending} onClick={() => { benchmark.startOver(); giveFocus(page.current?.querySelector<HTMLElement>('[data-benchmark-task] input[maxlength]')) }} data-benchmark-start-over="">{t('benchmark.form.startOver')}</Button> : null}
          <Button type="submit" size="sm" disabled={!valid} busy={create.isPending} icon={<FlaskConical size={16} />} data-benchmark-launch="">{t('benchmark.form.launch')}</Button>
        </footer>
      </form>

      {open ? <VariantWindow key={open.key} row={open} lineup={lineup} source={source} onClose={() => setOpenKey(null)} /> : null}
      {over === 'script' ? <ScriptWindow script={form.checkScript} timeout={form.checkTimeout} onSave={(checkScript, checkTimeout) => { update({ checkScript, checkTimeout }); setOver(null) }} onClose={() => setOver(null)} /> : null}
      {over === 'models' ? <AddModelsDialog rows={form.rows} availability={source.availability?.agents} remaining={source.remaining} defaults={source.defaults} onAdd={(more) => { source.onRowsChange([...form.rows, ...more]); setOver(null) }} onClose={() => setOver(null)} /> : null}
      {over === 'duel' ? <AddComparisonDialog rows={form.rows} titleOf={(key) => lineup.titles.get(key) ?? '?'} onAdd={(comparison) => { update({ comparisons: [...form.comparisons, comparison] }); setOver(null) }} onClose={() => setOver(null)} /> : null}
      {over === 'save' ? <SavePresetDialog open onOpenChange={(next) => { if (!next) setOver(null) }} {...presets.save} /> : null}
      <ManagePresetsDialog open={over === 'manage'} onOpenChange={(next) => { if (!next) setOver(null) }} presets={presets.all} onLoad={presets.load} />
    </Page>
  )
}

/** The files each run receives with the prompt: those of the benchmark this one copies, then the new ones. */
function StartingFiles({ benchmark: { form, update, files } }: { benchmark: NewBenchmark }) {
  const t = useTranslate()
  const [shown, setShown] = useState<string | null>(null)
  const images = files.inputs.filter((file) => file.inlineImage)
  const at = images.findIndex((file) => file.id === shown)
  const { inherited } = form
  const address = (file: AttachmentDto) => `/api/attachments/${file.id}`
  const named = (file: AttachmentDto) => <><Paperclip size={12} aria-hidden="true" /><span className="truncate">{file.filename}</span></>
  return <>
    {inherited ? (
      <span className="bench-file-chip" data-inherited-inputs="">
        <Tooltip label={<KeyTip label={t('benchmark.form.inherited', { name: inherited.name })} detail={<span className="block whitespace-pre-line">{inherited.inputs.map((file) => `${file.filename}, ${formatBytes(file.sizeBytes)}`).join('\n')}</span>} />}>
          <span tabIndex={0}><FileText size={12} aria-hidden="true" /><span className="truncate">{t('benchmark.form.inheritedFiles', { name: inherited.name })}</span></span>
        </Tooltip>
        <IconButton type="button" size="sm" label={t('benchmark.form.inheritedRemove')} onClick={() => update({ inherited: null })}><X size={12} /></IconButton>
      </span>
    ) : null}
    {files.inputs.map((file) => (
      <span key={file.id} className="bench-file-chip" data-benchmark-file="">
        <Tooltip label={<KeyTip label={file.filename} detail={formatBytes(file.sizeBytes)} />}>
          {file.inlineImage
            ? <button type="button" aria-label={t('image.open', { name: file.filename })} onClick={() => setShown(file.id)}>{named(file)}</button>
            // In a tab of its own: the server shows plain text as it is, so what was sent can be checked.
            : <a href={address(file)} target="_blank" rel="noreferrer">{named(file)}</a>}
        </Tooltip>
        <IconButton type="button" size="sm" label={t('composer.attachments.remove', { name: file.filename })} title={t('benchmark.lineup.removeShort')} onClick={() => files.remove(file.id)}><X size={12} /></IconButton>
      </span>
    ))}
    {files.uploading > 0 ? <span role="status" data-holds-page="" className="bench-file-chip"><span><Loader size={12} className="animate-spin" aria-hidden="true" />{t('composer.attachments.uploading', { count: files.uploading })}</span></span> : null}
    {at >= 0 ? <ImageViewer images={images.map((file) => ({ src: address(file), alt: file.filename }))} initialIndex={at} onClose={() => setShown(null)} /> : null}
  </>
}

/** What says whether a run succeeded. Emptied, there is none. */
function ScriptWindow({ script, timeout, onSave, onClose }: { script: string; timeout: string; onSave: (script: string, timeout: string) => void; onClose: () => void }) {
  const t = useTranslate()
  const [text, setText] = useState(script)
  const [limit, setLimit] = useState(timeout)
  return (
    <FormDialog open width="parts" onOpenChange={(open) => { if (!open) onClose() }} title={t('benchmark.form.check')} submitLabel={t('common.save')} dirty={text !== script || limit !== timeout} onSubmit={() => onSave(text, limit)}>
      <div className="flex flex-col" data-benchmark-script="">
        <FieldLabel htmlFor="benchmark-script" hint={<><span className="mb-2 block">{t('benchmark.form.checkHint')}</span><span className="mb-1 block">{t('benchmark.form.checkVariables')}</span>{SCRIPT_VARIABLES.map((name) => <code key={name} className="block font-mono text-xs">{name}</code>)}</>}>{t('benchmark.form.checkLabel')}</FieldLabel>
        <TextArea id="benchmark-script" code autoFocus rows={5} maxLength={MAX_BENCHMARK_CHECK_CHARS} value={text} placeholder={t('benchmark.form.checkPlaceholder')} onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="flex w-45 flex-col">
        <FieldLabel htmlFor="benchmark-script-limit">{t('benchmark.form.checkLimit')}</FieldLabel>
        <NumberField id="benchmark-script-limit" unit="s" min={MIN_CHECK_TIMEOUT_SECONDS} max={MAX_CHECK_TIMEOUT_SECONDS} value={Number(limit) || MIN_CHECK_TIMEOUT_SECONDS} onChange={(value) => { if (value !== null) setLimit(String(value)) }} />
      </div>
    </FormDialog>
  )
}
