import { Check, Search } from 'lucide-react'
import { useDeferredValue, useRef, useState, type FormEvent } from 'react'
import { cardRelationKindSchema, type CardDto, type CardLinkDto, type CardRelationKind } from '@sillage/protocol'
import { useCardSuggestions, type useChangeCardRelation } from '../../lib/cards'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { Banner, Button, CutText, Field, RowCause, Select } from '../ui'
import * as Sheet from '../ui/Sheet'
import { ColumnDot } from './CardMenus'
import { columnLabel } from './columns'

type Change = ReturnType<typeof useChangeCardRelation>

/** Which card, and what binds it to this one: the choice itself, whatever draws it. */
function useRelationForm(card: CardDto, projectId: string, change: Change, onDone: () => void) {
  const t = useTranslate()
  const [kind, setKind] = useState<CardRelationKind>('related')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<CardLinkDto | null>(null)
  const query = useDeferredValue(search.replace(/^#/, '').trim())
  const suggestions = useCardSuggestions(projectId, selected ? null : query)
  return {
    kind, setKind, search, setSearch, selected, setSelected, suggestions,
    kinds: cardRelationKindSchema.options.map((value) => ({ value, label: t(`board.relations.${value}`) })),
    candidates: suggestions.data?.filter((candidate) => candidate.id !== card.id) ?? [],
    submit: (event: FormEvent) => {
      event.preventDefault()
      if (!selected || change.isPending) return
      change.mutate({ target: selected.number, kind }, { onSuccess: onDone })
    },
  }
}

/** The same choice in a window, on every screen but a phone's. */
export function CardRelationWindow({ card, projectId, change, open, onClose }: { card: CardDto; projectId: string; change: Change; open: boolean; onClose: () => void }) {
  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      {open ? <RelationWindow card={card} projectId={projectId} change={change} onClose={onClose} /> : null}
    </Sheet.Root>
  )
}

const ROWS = { axis: 'y' } as const

function RelationWindow({ card, projectId, change, onClose }: { card: CardDto; projectId: string; change: Change; onClose: () => void }) {
  const t = useTranslate()
  const { kind, setKind, kinds, search, setSearch, selected, setSelected, suggestions, candidates, submit } = useRelationForm(card, projectId, change, onClose)
  const rows = useRovingFocus<HTMLDivElement>(ROWS)
  const field = useRef<HTMLInputElement>(null)
  return (
    <Sheet.Content width="form" busy={change.isPending} dirty={selected !== null}>
      <form className="contents" onSubmit={submit}>
        <Sheet.Header title={t('board.relations.window', { number: card.number })} hint={t('board.relations.hint')} busy={change.isPending} />
        <Sheet.Body className="flex flex-col gap-4">
          <Select label={t('board.relations.kind')} value={kind} onChange={setKind} disabled={change.isPending} options={kinds} />
          <div className="flex flex-col gap-1.5">
            <Field ref={field} data-first="" label={t('board.relations.search')} kind="search" name="relation-card" placeholder={t('board.relations.placeholder')} disabled={change.isPending}
              icon={<Search size={14} />} value={selected ? `#${selected.number} ${selected.title}` : search}
              onChange={(event) => { setSearch(selected ? '' : event.target.value); setSelected(null) }} />
            {/* As high from the first answer to the last: the window does not move under the pointer. */}
            <div ref={rows} role="listbox" aria-label={t('board.relations.results')} className="board-pick board-pick-steady">
              {(selected ? [selected] : candidates).map((candidate) => (
                <button key={candidate.id} type="button" role="option" aria-selected={candidate.id === selected?.id} disabled={change.isPending}
                  onClick={() => { setSelected(candidate.id === selected?.id ? null : candidate); field.current?.focus({ preventScroll: true }) }}>
                  <ColumnDot column={candidate.column} silent className="size-2!" />
                  <span className="shrink-0 text-ink-faint tabular-nums">#{candidate.number}</span>
                  <CutText text={candidate.title} className="flex-1" />
                  <span className="shrink-0 text-xs text-ink-faint">{columnLabel(candidate.column)}</span>
                  {candidate.id === selected?.id ? <Check size={16} aria-hidden className="shrink-0 text-accent" /> : null}
                </button>
              ))}
              {!selected && !suggestions.isFetching && candidates.length === 0 && !suggestions.isError ? <p>{t('card.picker.empty')}</p> : null}
            </div>
          </div>
          {change.isError || suggestions.isError ? <RowCause tone="critical" live>{(change.error ?? suggestions.error)?.message}</RowCause> : null}
        </Sheet.Body>
        <Sheet.Footer missing={selected ? null : { text: t('board.relations.missing'), field: 'relation-card' }}>
          <Sheet.Close asChild><Button type="button" variant="ghost" disabled={change.isPending}>{t('common.cancel')}</Button></Sheet.Close>
          <Button type="submit" busy={change.isPending} disabled={!selected}>{t('board.relations.save')}</Button>
        </Sheet.Footer>
      </form>
    </Sheet.Content>
  )
}

/** Which card, and what binds it to this one, in the sheet of a phone. */
export function RelationForm({ card, projectId, change, onDone }: {
  card: CardDto
  projectId: string
  /** The caller's own: it shows what went wrong. */
  change: Change
  onDone: () => void
}) {
  const t = useTranslate()
  const { kind, setKind, kinds, search, setSearch, selected, setSelected, suggestions, candidates, submit } = useRelationForm(card, projectId, change, onDone)

  return <form className="flex flex-col gap-3" onSubmit={submit}>
    <Select label={t('board.relations.kind')} value={kind} onChange={setKind} disabled={change.isPending}
      options={kinds} />
    <Field label={t('board.relations.search')} kind="search" placeholder={t('board.relations.placeholder')} value={search}
      autoFocus icon={<Search size={14} />} disabled={change.isPending}
      onChange={event => { setSearch(event.target.value); setSelected(null) }} />
    {selected ? <p className="text-sm text-accent" aria-label={t('board.relations.selected')}>#{selected.number} {selected.title}</p> :
      <ul aria-label={t('board.relations.results')} className="max-h-48 overflow-y-auto phone:max-h-none">
        {candidates.map(candidate => <li key={candidate.id}>
          <button type="button" onClick={() => setSelected(candidate)} className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-surface-high">
            <span className="shrink-0 text-ink-faint">#{candidate.number}</span><span className="min-w-0 flex-1 truncate">{candidate.title}</span>
            <span className="shrink-0 text-xs text-ink-faint">{columnLabel(candidate.column)}</span>
          </button>
        </li>)}
        {!suggestions.isFetching && candidates.length === 0 ? <li className="py-2 text-sm text-ink-faint">{t('card.picker.empty')}</li> : null}
      </ul>}
    {suggestions.isError ? <Banner>{suggestions.error.message}</Banner> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="secondary" size="sm" disabled={change.isPending} onClick={onDone}>{t('common.cancel')}</Button>
      <Button type="submit" size="sm" disabled={!selected || change.isPending}>{t('board.relations.save')}</Button>
    </div>
  </form>
}
