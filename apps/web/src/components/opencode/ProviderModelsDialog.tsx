import type { OpencodeProviderModelsDto } from '@sillage/protocol'
import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { useSetOpencodeShownModels } from '../../lib/opencode-providers'
import { fieldAttributes } from '../../lib/field-kind'
import { usePhoneLayout } from '../../lib/viewport'
import { hasWords, typedWords } from '../../lib/typed-words'
import { Banner, CheckBox, Input, Segmented } from '../ui'
import { FormDialog } from '../settings/SettingsKit'

/**
 * Which models of one provider the pickers offer. Some providers bring hundreds (NanoGPT,
 * OpenRouter): a search narrows the list, and the box above it acts on what it shows, so keeping
 * five models is one untick, five searches, five ticks.
 *
 * Everything checked is saved as « all », which also offers the models the provider adds later.
 * Mounted per opening: the boxes start from what is saved.
 */
export function ProviderModelsDialog({ provider, onClose }: { provider: OpencodeProviderModelsDto; onClose: () => void }) {
  const t = useTranslate()
  const save = useSetOpencodeShownModels()
  const [chosen, setChosen] = useState(() => new Set(provider.shown ?? provider.models.map((model) => model.value)))
  const [query, setQuery] = useState('')
  /** « Checked » lists what was checked when it was chosen: unticking a box there keeps its row. */
  const [onlyChecked, setOnlyChecked] = useState<Set<string> | null>(null)
  const prefix = `${provider.id}/`

  const visible = useMemo(() => {
    const words = typedWords(query)
    return provider.models.filter((model) =>
      (!onlyChecked || onlyChecked.has(model.value)) && hasWords(words, model.name, model.value))
  }, [provider.models, query, onlyChecked])

  const toggle = (values: string[], checked: boolean) => setChosen((current) => {
    const next = new Set(current)
    for (const value of values) {
      if (checked) next.add(value)
      else next.delete(value)
    }
    return next
  })
  const narrowed = query.trim() !== '' || onlyChecked !== null
  const visibleValues = visible.map((model) => model.value)
  const shownChecked = visibleValues.filter((value) => chosen.has(value)).length
  const all = chosen.size === provider.models.length
  const error = save.error instanceof ApiRequestError ? save.error.message : null
  const phone = usePhoneLayout()
  const rowsShown = narrowed
    ? t(visible.length === 1 ? 'opencodeProviders.models.found.one' : 'opencodeProviders.models.found.other', { count: visible.length })
    : t('opencodeProviders.models.everyModel')
  const view = (
    <Segmented<'all' | 'checked'>
      label={t('opencodeProviders.models.view')}
      low={!phone}
      value={onlyChecked ? 'checked' : 'all'}
      onChange={(next) => setOnlyChecked(next === 'checked' ? new Set(chosen) : null)}
      options={[
        { value: 'all', label: t('opencodeProviders.models.view.all', { count: provider.models.length }), text: t('opencodeProviders.models.view.all', { count: provider.models.length }) },
        { value: 'checked', label: t('opencodeProviders.models.view.checked', { count: chosen.size }), text: t('opencodeProviders.models.view.checked', { count: chosen.size }) },
      ]}
    />
  )

  return (
    <FormDialog
      open
      onOpenChange={(next) => { if (!next) onClose() }}
      title={t('opencodeProviders.models.dialog.title', { provider: provider.name })}
      hint={t('opencodeProviders.models.hint')}
      submitLabel={t('common.save')}
      busy={save.isPending}
      onSubmit={() => save.mutate(
        // In the catalog's order, whatever the order of the clicks.
        { provider: provider.id, shown: all ? null : provider.models.map((model) => model.value).filter((value) => chosen.has(value)) },
        { onSuccess: onClose },
      )}
    >
      {!phone ? <>
        <div className="desk-models-head">
          {/* Enter would save the window while a search is being typed. */}
          <Input kind="search" icon={<Search size={16} />} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
            aria-label={t('opencodeProviders.models.search')} placeholder={t('opencodeProviders.models.search')} className="w-full" autoFocus />
          <div className="flex items-center gap-2">
            {/* One box for all the rows shown: a search narrows what it checks. */}
            <CheckBox className="min-w-0 flex-1" disabled={visible.length === 0} checked={visible.length > 0 && shownChecked === visible.length ? true : shownChecked > 0 ? 'mixed' : false} onChange={(on) => toggle(visibleValues, on)}>{rowsShown}</CheckBox>
            {view}
          </div>
        </div>
        {/* A steady height: the search field must not move as the list shrinks. */}
        <ul className="desk-models">
          {visible.length === 0 ? <li className="desk-models-none">{t('opencodeProviders.models.none')}</li> : visible.map((model) => {
            const id = model.value.startsWith(prefix) ? model.value.slice(prefix.length) : model.value
            return (
              <li key={model.value}>
                <CheckBox checked={chosen.has(model.value)} onChange={(on) => toggle([model.value], on)}>
                  <span className="block truncate">{model.name}</span>
                  {/* The ID tells apart models that share a name. */}
                  {id !== model.name ? <span className="block truncate font-mono text-xs text-ink-faint">{id}</span> : null}
                </CheckBox>
              </li>
            )
          })}
        </ul>
      </> : <>
      {/* Stays in view while the list scrolls under it. */}
      <div className="sticky -top-4 z-10 -mx-5 -mt-4 flex flex-col gap-2 border-b border-line bg-surface px-5 pt-4 pb-3">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 focus-within:border-accent">
          <Search size={15} className="shrink-0 text-ink-faint" />
          <input
            {...fieldAttributes('search')}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            // Enter would save the dialog while a search is being typed.
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
            aria-label={t('opencodeProviders.models.search')}
            placeholder={t('opencodeProviders.models.search')}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint pointer-coarse:text-base"
          />
        </div>
        <div className="flex items-center gap-2">
          {/* One box for all the rows shown: a search narrows what it checks. */}
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-1 text-sm text-ink-soft">
            <input
              ref={(box) => { if (box) box.indeterminate = shownChecked > 0 && shownChecked < visible.length }}
              type="checkbox"
              disabled={visible.length === 0}
              checked={visible.length > 0 && shownChecked === visible.length}
              onChange={(event) => toggle(visibleValues, event.target.checked)}
            />
            <span className="truncate">{rowsShown}</span>
          </label>
          {view}
        </div>
      </div>

      {/* A steady height: the search field must not move as the list shrinks. */}
      <ul className="flex min-h-[min(20rem,45dvh)] flex-col">
        {visible.length === 0 ? (
          <li className="px-1 py-2 text-sm text-ink-faint">{t('opencodeProviders.models.none')}</li>
        ) : visible.map((model) => {
          const id = model.value.startsWith(prefix) ? model.value.slice(prefix.length) : model.value
          return (
            <li key={model.value}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-1 py-1.5 hover:bg-surface-high">
                <input type="checkbox" checked={chosen.has(model.value)} onChange={(event) => toggle([model.value], event.target.checked)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{model.name}</span>
                  {/* The ID tells apart models that share a name. */}
                  {id !== model.name ? <span className="block truncate font-mono text-xs text-ink-faint">{id}</span> : null}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      </>}

      {chosen.size === 0 ? <p className="text-xs text-caution">{t('opencodeProviders.models.noneChecked', { provider: provider.name })}</p> : null}
      {error ? <Banner>{error}</Banner> : null}
    </FormDialog>
  )
}
