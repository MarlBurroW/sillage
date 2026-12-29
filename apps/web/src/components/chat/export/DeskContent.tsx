import '../../../styles/export.css'
import { useId, useState } from 'react'
import { Search, SlidersHorizontal } from 'lucide-react'
import type { ConversationDto, ExportItemDto, ExportOptions, ExportSelectionDto } from '@sillage/protocol'
import { agentLabel } from '../../../lib/agent-identities'
import { exportImageUrl } from '../../../lib/conversation-export'
import { fieldAttributes } from '../../../lib/field-kind'
import { useTranslate } from '../../../lib/i18n'
import { AgentIcon } from '../../AgentIcon'
import { Button, CheckBox, Field, FieldLabel, InfoHint, MoreLine, NothingHere, PageNotice, Segmented, TextArea } from '../../ui'
import { exportChoices, useExportItems } from './use-export-items'

type ToolOptions = ExportOptions['tools']
const TOOLS = ['summary', 'hidden', 'details'] as const

/** What an export holds, on larger screens: how the page presents itself, then what of the conversation goes in it, a line each. */
export function DeskContent({ draftId, source, options, setOptions, total, selection }: {
  draftId: string; source: ConversationDto; options: ExportOptions; setOptions: (options: ExportOptions) => void; total: number; selection?: ExportSelectionDto
}) {
  const t = useTranslate()
  const introduction = useId()
  const { query, setQuery, items, more, loading, error, loadMore } = useExportItems(draftId)
  const choices = exportChoices(options, setOptions)
  const ranged = options.from !== null || options.to !== null
  return <>
    <div className="export-form">
      <Field label={t('export.document.title')} value={options.title} maxLength={200} onChange={(event) => choices.patch({ title: event.target.value })} />
      <Field label={t('export.document.author')} value={options.author} maxLength={100} onChange={(event) => choices.patch({ author: event.target.value })} />
      <div className="col-span-full">
        <FieldLabel htmlFor={introduction}>{t('export.document.introduction')}</FieldLabel>
        <TextArea id={introduction} rows={2} maxLength={5000} value={options.introduction} onChange={(event) => choices.patch({ introduction: event.target.value })} />
      </div>
    </div>
    <div className="export-picks">
      <ToolChoice value={options.tools} onChange={(tools) => choices.patch({ tools })} />
      <div>
        <FieldLabel>{t('export.document.language')}</FieldLabel>
        <Segmented label={t('export.document.language')} value={options.locale} onChange={(locale) => choices.patch({ locale })}
          options={[{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }]} />
      </div>
    </div>
    <section className="export-range" aria-label={t('export.range')}>
      <div className="export-range-head">
        <h3>{t('export.range')}</h3>
        <InfoHint label={t('export.range')}><span className="block">{t('export.range.hint')}</span><span className="mt-2 block">{t('export.images.hint')}</span></InfoHint>
        <span role="status" className="ml-auto text-xs text-ink-faint">{selection ? t('export.selection.count', { count: selection.included, total }) : t('export.loading')}</span>
      </div>
      {ranged || options.excluded.length > 0 ? (
        <div className="export-passage">
          {ranged ? <p className="min-w-0 flex-1">
            <span className="block truncate">{t('export.range.from')} : <span className="text-ink">{options.from ? selection?.from?.text.slice(0, 120) ?? '…' : t('export.range.start')}</span></span>
            <span className="block truncate">{t('export.range.to')} : <span className="text-ink">{options.to ? selection?.to?.text.slice(0, 120) ?? '…' : t('export.range.end')}</span></span>
          </p> : null}
          <span className="ml-auto flex shrink-0 gap-1">
            {ranged ? <Button size="low" variant="ghost" onClick={() => choices.setRange(null, null)}>{t('export.range.reset')}</Button> : null}
            {options.excluded.length > 0 ? <Button size="low" variant="ghost" onClick={() => choices.patch({ excluded: [] })}>{t('export.range.restore', { count: options.excluded.length })}</Button> : null}
          </span>
        </div>
      ) : null}
      <div className="export-list">
        <label className="set-find">
          <Search size={14} aria-hidden="true" />
          <input {...fieldAttributes('search')} type="search" value={query} maxLength={500} aria-label={t('export.search')} placeholder={t('export.search')}
            aria-describedby={query ? 'export-search-hint' : undefined} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {query ? <p id="export-search-hint" className="export-search-hint">{t('export.search.hint')}</p> : null}
        {error ? <PageNotice tone="critical">{error}</PageNotice> : null}
        {items.map((item) => <Line key={item.id} item={item} draftId={draftId} source={source} options={options} choices={choices} />)}
        {loading ? <p role="status" className="desk-nothing">{t('export.loading')}</p>
          : more ? <MoreLine onClick={() => void loadMore()}>{t('export.loadMore')}</MoreLine>
          : items.length === 0 && !error ? <NothingHere>{t(query ? 'export.search.none' : 'export.empty')}</NothingHere> : null}
      </div>
    </section>
  </>
}

function ToolChoice({ value, onChange, low = false }: { value: ToolOptions; onChange: (value: ToolOptions) => void; low?: boolean }) {
  const t = useTranslate()
  return <div className="min-w-0">
    <FieldLabel hint={<ul className="flex flex-col gap-2">{TOOLS.map((mode) => <li key={mode}><strong>{t(`export.tools.${mode}`)}</strong>{' : '}{t(`export.tools.${mode}Hint`)}</li>)}</ul>}>{t('export.tools')}</FieldLabel>
    <Segmented low={low} label={t('export.tools')} value={value.mode} onChange={(mode) => onChange({ ...value, mode })} options={TOOLS.map((mode) => ({ value: mode, label: t(`export.tools.${mode}`) }))} />
    {value.mode === 'details' ? <div className="mt-2 flex flex-wrap gap-x-6">
      <CheckBox checked={value.input} onChange={(input) => onChange({ ...value, input })}>{t('export.tools.input')}</CheckBox>
      <CheckBox checked={value.output} onChange={(output) => onChange({ ...value, output })}>{t('export.tools.output')}</CheckBox>
    </div> : null}
  </div>
}

function Line({ item, draftId, source, options, choices }: { item: ExportItemDto; draftId: string; source: ConversationDto; options: ExportOptions; choices: ReturnType<typeof exportChoices> }) {
  const t = useTranslate()
  const [own, setOwn] = useState(false)
  const { excluded, outside, override, hidden, included } = choices.state(item)
  const text = `export-item-${item.id}`
  return <article className="export-line" data-export-item={item.id} data-out={included ? undefined : ''}>
    <CheckBox label={t('export.include')} aria-describedby={text} checked={included} disabled={outside || hidden} onChange={() => choices.toggleItem(item)} />
    <div className="min-w-0 flex-1">
      <div className="export-who">
        {item.role === 'assistant' ? <AgentIcon agent={source.agent} size={14} /> : null}
        <span className="truncate">{item.kind === 'tool' ? t('export.page.activity') : item.role === 'user' ? t('export.page.author') : agentLabel(source.agent)}{hidden ? `, ${t('export.tools.omitted').toLocaleLowerCase()}` : null}</span>
        <span className="export-ends">
          {item.kind === 'tool' ? excluded ? null : (
            <button type="button" aria-expanded={own} onClick={() => setOwn(!own)} data-on={override ? '' : undefined}><SlidersHorizontal size={12} aria-hidden="true" />{t('export.tools.override')}</button>
          ) : <>
            <button type="button" aria-pressed={options.from === item.id} onClick={() => choices.beginAt(item.id)}>{t('export.range.beginHere')}</button>
            <button type="button" aria-pressed={options.to === item.id} onClick={() => choices.endAt(item.id)}>{t('export.range.endHere')}</button>
          </>}
        </span>
      </div>
      <p id={text} className="export-words">{item.text}</p>
      {own && item.kind === 'tool' && !excluded ? <div className="export-own">
        <CheckBox checked={!override} onChange={() => choices.inherit(item)}>{t('export.tools.inherit')}</CheckBox>
        {override ? <ToolChoice low value={override} onChange={(value) => choices.override(item.id, value)} /> : null}
      </div> : null}
      {!excluded && !outside ? item.images.map((image) => {
        const taken = options.images.includes(image.id)
        return <div key={image.id} className="mt-1">
          <CheckBox checked={taken} disabled={!image.available} onChange={() => choices.toggleImage(image.id)}>{image.label || t('export.images.select')}</CheckBox>
          {image.available ? null : <p className="text-xs text-ink-faint">{t('export.images.unavailable')}</p>}
          {taken ? <img src={exportImageUrl(draftId, image.id)} alt={image.label} className="export-image" /> : null}
        </div>
      }) : null}
    </div>
  </article>
}
