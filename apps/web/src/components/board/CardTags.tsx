import { Check, Plus, Search } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { CARD_TAGS_PER_CARD_MAX, cardTagKey, normalizeCardTagName, type CardDto, type CardTagRefDto } from '@sillage/protocol'
import { useCardTags, useCreateCardTag } from '../../lib/card-tags'
import { useUpdateCard } from '../../lib/cards'
import { useTranslate } from '../../lib/i18n'
import { fieldAttributes } from '../../lib/field-kind'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, Button, CutText, RowCause, cx } from '../ui'

const PICK_ROWS = { axis: 'y' } as const

/**
 * A tag as a colored chip. The tint stays light so a row of tags reads as classification rather
 * than competing with the card title; the dot carries the color at full strength.
 */
export function TagChip({ tag, className }: { tag: CardTagRefDto; className?: string }) {
  return (
    <span
      className={cx('inline-flex max-w-40 items-center gap-1 rounded-full px-1.5 py-px text-[0.6875rem] font-medium text-ink-soft', className)}
      style={{ backgroundColor: `color-mix(in oklch, ${tag.color} 16%, transparent)` }}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
      <span className="truncate">{tag.name}</span>
    </span>
  )
}

/** Every tag of the project with a check, a search that creates the one it does not find. */
export function TagPicker({ card, projectId }: { card: CardDto; projectId: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const rows = useRovingFocus<HTMLDivElement>(PICK_ROWS)
  const { data: catalog } = useCardTags(projectId)
  const update = useUpdateCard(projectId)
  const create = useCreateCardTag(projectId)
  const [query, setQuery] = useState('')
  const name = normalizeCardTagName(query)
  const key = cardTagKey(query)
  const tags = catalog?.tags ?? []
  const shown = key ? tags.filter((tag) => tag.name.toLocaleLowerCase().includes(key)) : tags
  const exact = tags.find((tag) => tag.name.toLocaleLowerCase() === key)
  const selected = new Set(card.tags.map((tag) => tag.id))
  const full = selected.size >= CARD_TAGS_PER_CARD_MAX
  const busy = update.isPending || create.isPending

  const apply = (ids: string[]) => update.mutate({ id: card.id, tagIds: ids })
  const toggle = (id: string) => apply(selected.has(id) ? [...selected].filter((value) => value !== id) : [...selected, id])
  const createAndApply = () => {
    if (!name || exact || full || busy) return
    create.mutate({ name }, {
      onSuccess: (next) => {
        const made = next.tags.find((tag) => tag.name.toLocaleLowerCase() === key)
        if (made) apply([...selected, made.id])
        setQuery('')
      },
    })
  }

  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (exact) toggle(exact.id)
    else createAndApply()
  }

  if (!phone) return (
    <div className="flex min-h-0 flex-col">
      <label className="board-pick-find">
        <Search size={14} aria-hidden="true" />
        <input {...fieldAttributes('search')} type="search" data-kept autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onEnter}
          aria-label={t('board.tags.search')} placeholder={t('board.tags.search')} />
      </label>
      <div ref={rows} role="group" aria-label={t('board.tags.title')} className="board-pick">
        {shown.map((tag) => {
          const checked = selected.has(tag.id)
          return (
            <button key={tag.id} type="button" role="checkbox" aria-checked={checked} aria-disabled={busy || (!checked && full) || undefined}
              onClick={() => { if (!busy && (checked || !full)) toggle(tag.id) }}>
              <Check size={16} aria-hidden className={cx('shrink-0 text-accent', !checked && 'invisible')} />
              <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: tag.color }} />
              <CutText text={tag.description ? `${tag.name}, ${tag.description}` : tag.name}>{tag.name}{tag.description ? <span className="text-ink-faint"> {tag.description}</span> : null}</CutText>
            </button>
          )
        })}
        {name && !exact ? (
          <button type="button" aria-disabled={busy || full || undefined} onClick={createAndApply}><Plus size={16} aria-hidden className="shrink-0 text-ink-faint" /><CutText text={t('board.tags.create', { name })} /></button>
        ) : null}
        {shown.length === 0 && !name ? <p>{t('board.tags.empty')}</p> : null}
      </div>
      {full ? <p className="shrink-0 border-t border-line px-3 py-2 text-xs text-ink-faint">{t('board.tags.full', { max: CARD_TAGS_PER_CARD_MAX })}</p> : null}
      {update.isError || create.isError ? <div className="shrink-0 border-t border-line p-3"><RowCause tone="critical" live>{(update.error ?? create.error)?.message}</RowCause></div> : null}
    </div>
  )
  return (
    <div className="flex min-h-0 flex-col">
      <label className="flex items-center gap-2 border-b border-line px-3">
        <Search size={14} className="shrink-0 text-ink-faint" />
        <input
          {...fieldAttributes('search')}
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onEnter}
          aria-label={t('board.tags.search')}
          placeholder={t('board.tags.search')}
          className="min-h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-faint"
        />
      </label>
      <ul className="min-h-0 overflow-y-auto p-1" aria-label={t('board.tags.title')}>
        {shown.map((tag) => {
          const checked = selected.has(tag.id)
          return (
            <li key={tag.id}>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={checked}
                disabled={busy || (!checked && full)}
                onClick={() => toggle(tag.id)}
                title={tag.description || undefined}
                className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-ink-soft hover:bg-surface-high hover:text-ink disabled:opacity-45 pointer-coarse:min-h-11"
              >
                <Check size={13} className={cx('shrink-0 text-accent', !checked && 'invisible')} />
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{tag.name}</span>
                  {tag.description ? <span className="block truncate text-xs text-ink-faint">{tag.description}</span> : null}
                </span>
              </button>
            </li>
          )
        })}
        {shown.length === 0 && !name ? <li className="px-2 py-3 text-sm text-ink-faint">{t('board.tags.empty')}</li> : null}
      </ul>
      {name && !exact ? (
        <div className="border-t border-line p-1">
          <Button variant="ghost" size="sm" icon={<Plus size={14} />} disabled={busy || full} onClick={createAndApply} className="w-full justify-start">
            {t('board.tags.create', { name })}
          </Button>
        </div>
      ) : null}
      {full ? <p className="border-t border-line px-3 py-2 text-xs text-ink-faint">{t('board.tags.full', { max: CARD_TAGS_PER_CARD_MAX })}</p> : null}
      {update.isError || create.isError ? <div className="p-2"><Banner>{(update.error ?? create.error)?.message}</Banner></div> : null}
    </div>
  )
}
