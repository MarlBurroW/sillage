import { LoaderCircle, X } from 'lucide-react'
import { useState } from 'react'
import type { ConversationDto, ExportOptions, ExportSelectionDto } from '@sillage/protocol'
import { agentLabel } from '../../../lib/agent-identities'
import { exportImageUrl } from '../../../lib/conversation-export'
import { useTranslate } from '../../../lib/i18n'
import { useMediaQuery } from '../../../lib/viewport'
import { AgentIcon } from '../../AgentIcon'
import { Banner, Button, Field, IconButton, Select, cx } from '../../ui'
import { CheckField, textareaClass } from './controls'
import { exportChoices, useExportItems } from './use-export-items'
type ToolOptions = ExportOptions['tools']

function ToolSettings({ value, onChange }: { value: ToolOptions; onChange: (value: ToolOptions) => void }) {
  const t = useTranslate()
  return <div className="flex flex-col gap-2">
    <Select label={t('export.tools')} value={value.mode} onChange={mode => onChange({ ...value, mode })}
      options={(['summary', 'hidden', 'details'] as const).map(mode => ({ value: mode, label: t(('export.tools.' + mode) as 'export.tools.summary') }))} />
    {value.mode === 'details' && <div className="flex flex-wrap gap-x-5">
      <CheckField checked={value.input} onChange={input => onChange({ ...value, input })}>{t('export.tools.input')}</CheckField>
      <CheckField checked={value.output} onChange={output => onChange({ ...value, output })}>{t('export.tools.output')}</CheckField>
    </div>}
    <p className="text-xs leading-relaxed text-ink-faint">{t(('export.tools.' + value.mode + 'Hint') as 'export.tools.summaryHint')}</p>
  </div>
}

export function ContentSelection({ draftId, source, options, setOptions, total, selection }: {
  draftId: string; source: ConversationDto; options: ExportOptions; setOptions: (options: ExportOptions) => void; total: number; selection?: ExportSelectionDto
}) {
  const t = useTranslate()
  const { query, setQuery, items, more, loading, error, loadMore } = useExportItems(draftId)
  const { patch, setRange, beginAt, endAt, state, toggleItem, toggleImage, inherit, override: setOverride } = exportChoices(options, setOptions)
  const wide = useMediaQuery('(min-width: 1024px)')
  const [settingsOpen, setSettingsOpen] = useState(false)
  return <div className="min-h-0 flex-1 overflow-y-auto">
    <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      <details open={wide || settingsOpen} onToggle={event => { if (!wide) setSettingsOpen(event.currentTarget.open) }}
        className="self-start rounded-md border border-line p-3 lg:rounded-none lg:border-0 lg:p-0">
        <summary className="cursor-pointer text-sm font-medium text-ink-soft lg:hidden">{t('export.document.presentation')}
          <span className="mt-1 block text-xs font-normal text-ink-faint">{t(('export.tools.' + options.tools.mode) as 'export.tools.summary')}</span>
        </summary>
        <div className="mt-4 flex flex-col gap-5 lg:mt-0">
        <Field label={t('export.document.title')} value={options.title} maxLength={200} onChange={event => patch({ title: event.target.value })} />
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft">{t('export.document.introduction')}
          <textarea className={textareaClass} maxLength={5000} value={options.introduction} onChange={event => patch({ introduction: event.target.value })} />
        </label>
        <Field label={t('export.document.author')} value={options.author} maxLength={100} onChange={event => patch({ author: event.target.value })} />
        <Select label={t('export.document.language')} value={options.locale} onChange={locale => patch({ locale })}
          options={[{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }]} />
        <ToolSettings value={options.tools} onChange={tools => patch({ tools })} />
        <p className="text-xs leading-relaxed text-ink-faint">{t('export.images.hint')}</p>
        </div>
      </details>
      <div className="min-w-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{t('export.range')}</h2><span className="text-xs text-accent" role="status">{selection ? t('export.selection.count', { count: selection.included, total }) : t('export.loading')}</span>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-ink-faint">{t('export.range.hint')}</p>
        <div className="mb-3 space-y-1 border-l-2 border-accent pl-3 text-xs text-ink-soft">
          <p className="truncate">{t('export.range.from')}: {options.from ? selection?.from?.text.slice(0, 85) ?? '…' : t('export.range.start')}</p>
          <p className="truncate">{t('export.range.to')}: {options.to ? selection?.to?.text.slice(0, 85) ?? '…' : t('export.range.end')}</p>
          <div className="flex flex-wrap">
            {(options.from || options.to) && <Button variant="ghost" size="sm" onClick={() => setRange(null, null)}>{t('export.range.reset')}</Button>}
            {options.excluded.length > 0 && <Button variant="ghost" size="sm" onClick={() => patch({ excluded: [] })}>{t('export.range.restore', { count: options.excluded.length })}</Button>}
          </div>
        </div>
        <div className="flex items-end gap-1">
          <div className="flex-1"><Field label={t('export.search')} kind="search" value={query} maxLength={500} onChange={event => setQuery(event.target.value)} /></div>
          {query && <IconButton label={t('export.search.clear')} onClick={() => setQuery('')}><X size={17} /></IconButton>}
        </div>
        {query && <p className="mt-2 text-xs text-ink-faint">{t('export.search.hint')}</p>}
        {error && <Banner>{error}</Banner>}
        <div className="mt-4 divide-y divide-line">
          {items.map(item => {
            const { excluded, outside, override, hidden, included } = state(item)
            return <article key={item.id} className={cx('py-4', (excluded || outside || hidden) && 'opacity-60')} data-export-item={item.id}>
              <div className="flex items-start gap-3">
                <input aria-label={t('export.include')} aria-describedby={'export-item-' + item.id} type="checkbox" checked={included} disabled={outside || hidden}
                  onChange={() => toggleItem(item)} className="mt-1 size-4 shrink-0 accent-[var(--sg-accent)]" />
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center gap-2 text-xs font-medium text-ink-faint">
                    {item.role === 'assistant' && <AgentIcon agent={source.agent} size={14} />}
                    {item.kind === 'tool' ? t('export.page.activity') : item.role === 'user' ? t('export.page.author') : agentLabel(source.agent)}
                  </div>
                  <p id={'export-item-' + item.id} className="line-clamp-4 whitespace-pre-wrap break-words text-sm leading-relaxed">{item.text}</p>
                  {hidden && <p className="mt-1 text-xs text-ink-faint">{t('export.tools.omitted')}</p>}
                  {item.kind !== 'tool' && <div className="mt-2 flex flex-wrap gap-1">
                    <Button size="sm" variant="ghost" className={options.from === item.id ? 'bg-accent/10 text-accent' : undefined} aria-pressed={options.from === item.id} onClick={() => beginAt(item.id)}>{t('export.range.beginHere')}</Button>
                    <Button size="sm" variant="ghost" className={options.to === item.id ? 'bg-accent/10 text-accent' : undefined} aria-pressed={options.to === item.id} onClick={() => endAt(item.id)}>{t('export.range.endHere')}</Button>
                  </div>}
                  {item.kind === 'tool' && !excluded && <details className="mt-2 text-xs text-ink-faint">
                    <summary className="min-h-8 cursor-pointer">{t('export.tools.override')}</summary>
                    <CheckField checked={!override} onChange={() => inherit(item)}>{t('export.tools.inherit')}</CheckField>
                    {override && <ToolSettings value={override} onChange={value => setOverride(item.id, value)} />}
                  </details>}
                  {!excluded && !outside && item.images.map(image => <div key={image.id} className="mt-3">
                    <CheckField checked={options.images.includes(image.id)} disabled={!image.available}
                      onChange={() => toggleImage(image.id)}>{image.label || t('export.images.select')}</CheckField>
                    {!image.available && <p className="text-xs text-ink-faint">{t('export.images.unavailable')}</p>}
                    {options.images.includes(image.id) && <img src={exportImageUrl(draftId, image.id)} alt={image.label} className="mt-1 max-h-60 max-w-full rounded border border-line object-contain" />}
                  </div>)}
                </div>
              </div>
            </article>
          })}
        </div>
        {loading && <p role="status" className="flex items-center gap-2 py-4 text-sm text-ink-faint"><LoaderCircle size={15} className="motion-safe:animate-spin" />{t('export.loading')}</p>}
        {!loading && more && <Button variant="secondary" onClick={() => void loadMore()}>{t('export.loadMore')}</Button>}
        {!loading && !items.length && <p className="py-6 text-sm text-ink-faint">{t(query ? 'export.search.none' : 'export.empty')}</p>}
      </div>
    </div>
  </div>
}
