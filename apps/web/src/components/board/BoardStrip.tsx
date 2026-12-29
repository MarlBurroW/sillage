import { ArrowDownUp, Check, Folder, LayoutGrid, ListChecks, Minus, Settings2, Tag, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { TopicMark } from '../TopicMark'
import { Menu, MenuCheckboxItem, MenuItem, MenuSeparator, NothingHere, PageStrip, StripButton, StripSearch, StripSpace } from '../ui'
import { passes } from './board-layout'
import { GitHubMark } from './GitHubMark'
import type { Board, BoardSieve } from './use-board'

const BOX = 'grid size-[14px] place-items-center'

/** One choice of a filter: what it is, how many cards it would show, and whether it is the one that holds. */
function Choice({ icon, on, count, onSelect, children }: { icon: ReactNode; on: boolean; count?: number; onSelect: () => void; children: ReactNode }) {
  return (
    <MenuItem icon={icon} onSelect={onSelect}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count === undefined ? null : <span className="text-xs text-ink-faint tabular-nums">{count}</span>}
      <Check size={14} aria-hidden={!on} className={on ? 'shrink-0 text-accent' : 'invisible shrink-0'} />
    </MenuItem>
  )
}

/** What the board is narrowed to, in which order, and the way to pick several cards. */
export function BoardStrip({ board, sieve, onSieve, onManageTags, onPick }: {
  board: Board
  sieve: BoardSieve
  onSieve: (patch: Partial<BoardSieve>) => void
  onManageTags: () => void
  onPick: () => void
}) {
  const t = useTranslate()
  const { filters, link, topics, tags, order, shownTopic, picking } = board
  const cards = board.cards ?? []
  const count = (but: 'source' | 'tags' | 'topic', is: (card: (typeof cards)[number]) => boolean) => cards.filter((card) => passes(card, filters, but) && is(card)).length
  const picked = tags.filter((tag) => filters.tags.has(tag.id))

  return (
    <PageStrip label={t('project.board.title')}>
      <StripSearch label={t('board.search')} placeholder={t('board.desk.search')} value={sieve.query} onChange={(query) => onSieve({ query })} disabled={cards.length === 0} />
      {link ? (
        <Menu align="start" trigger={<StripButton opens icon={<GitHubMark size={14} />} label={t('board.github.filter')} value={filters.source === 'all' ? null : t(`board.github.filter.${filters.source}`)} />}>
          {(['all', 'local', 'github'] as const).map((value) => (
            <Choice key={value} icon={value === 'github' ? <GitHubMark size={14} /> : value === 'local' ? <Folder size={14} /> : <LayoutGrid size={14} />} on={filters.source === value}
              count={count('source', (card) => passes(card, { search: '', source: value, tags: new Set(), topic: null }))} onSelect={() => onSieve({ source: value })}>
              {t(`board.github.filter.${value}`)}
            </Choice>
          ))}
        </Menu>
      ) : null}
      {topics.length > 0 ? (
        <Menu align="start" scrollable trigger={
          <StripButton opens icon={shownTopic ? <TopicMark topic={shownTopic} /> : <Folder size={14} />} aria-label={t('board.topics.filter')} label={t('board.topics.title')}
            value={shownTopic?.name ?? (filters.topic === 'none' ? t('shell.topics.none') : null)} />
        }>
          <Choice icon={<LayoutGrid size={14} />} on={filters.topic === null} count={count('topic', () => true)} onSelect={() => board.setTopic(null)}>{t('board.topics.all')}</Choice>
          <MenuSeparator />
          {topics.map((topic) => (
            <Choice key={topic.id} icon={<span className={BOX}><TopicMark topic={topic} /></span>} on={filters.topic === topic.id} count={count('topic', (card) => card.topicId === topic.id)} onSelect={() => board.setTopic(topic.id)}>
              {topic.name}
            </Choice>
          ))}
          <Choice icon={<Minus size={14} />} on={filters.topic === 'none'} count={count('topic', (card) => card.topicId === null)} onSelect={() => board.setTopic('none')}>{t('shell.topics.none')}</Choice>
        </Menu>
      ) : null}
      <Menu align="start" scrollable trigger={
        <StripButton opens icon={<Tag size={14} />} aria-label={t('board.tags.filter')} label={t('board.tags.title')}
          value={picked.length === 0 ? null : picked.length === 1 ? picked[0]!.name : t('board.tags.several', { count: picked.length })} />
      }>
        {tags.map((tag) => (
          <MenuCheckboxItem key={tag.id} checked={filters.tags.has(tag.id)} onCheckedChange={(checked) => onSieve({ tags: [...[...filters.tags].filter((id) => id !== tag.id), ...(checked ? [tag.id] : [])] })}>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
            <span className="min-w-0 flex-1 truncate">{tag.name}</span>
            <span className="text-xs text-ink-faint tabular-nums">{count('tags', (card) => card.tags.some((one) => one.id === tag.id))}</span>
          </MenuCheckboxItem>
        ))}
        {tags.length === 0 ? <NothingHere className="px-2.5 py-2">{t('board.tags.none')}</NothingHere> : null}
        <MenuSeparator />
        {filters.tags.size > 0 ? <MenuItem icon={<X size={14} />} onSelect={() => onSieve({ tags: [] })}>{t('board.tags.clearFilter')}</MenuItem> : null}
        <MenuItem icon={<Settings2 size={14} />} onSelect={onManageTags}>{t('board.tags.manage')}</MenuItem>
      </Menu>
      <Menu align="start" trigger={<StripButton opens icon={<ArrowDownUp size={14} />} aria-label={t('board.order.label')} label={t('board.order.short.manual')} value={order === 'manual' ? null : t(`board.order.short.${order}`)} />}>
        {(['manual', 'recent', 'oldest'] as const).map((value) => (
          <Choice key={value} icon={<span className={BOX} />} on={value === order} onSelect={() => board.setOrder(value)}>{t(`board.order.${value}`)}</Choice>
        ))}
      </Menu>
      <StripSpace />
      <StripButton icon={<ListChecks size={14} />} label={t('board.select.toggle')} tip={t('board.select.tip')} aria-pressed={picking.on} on={picking.on} disabled={cards.length === 0} onClick={onPick} />
    </PageStrip>
  )
}
