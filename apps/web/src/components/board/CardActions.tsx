import { ArrowRight, Check, Folder, Link, ListChecks, Minus, PanelRight, Play, Trash2, X } from 'lucide-react'
import { CARD_COLUMNS, type CardColumn, type CardDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useTopics } from '../../lib/topics'
import { TopicMark } from '../TopicMark'
import { MENU_KITS, type MenuKit } from '../menu-kits'
import { ColumnDot } from './CardMenus'
import { columnLabel } from './columns'

/** What a card answers from the board, without being opened. */
export interface CardActs {
  open: (card: CardDto) => void
  launch: (card: CardDto) => void
  pick: (card: CardDto) => void
  move: (card: CardDto, column: CardColumn) => void
  setTopic: (card: CardDto, topicId: string | null) => void
  copyLink: (card: CardDto) => void
  remove: (card: CardDto) => void
}

const mark = (on: boolean) => (on ? <Check size={14} className="shrink-0 text-accent" /> : null)

export function CardActions({ card, acts, picked, kind }: { card: CardDto; acts: CardActs; picked: boolean; kind: MenuKit }) {
  const t = useTranslate()
  const { data: topics = [] } = useTopics(card.projectId)
  const { Item, Sub, Separator } = MENU_KITS[kind]
  return (
    <>
      <Item icon={<PanelRight size={14} />} onSelect={() => acts.open(card)}>{t('board.card.open')}</Item>
      <Item icon={<Play size={14} />} onSelect={() => acts.launch(card)}>{t('board.card.launch')}</Item>
      <Item icon={picked ? <X size={14} /> : <ListChecks size={14} />} onSelect={() => acts.pick(card)}>{t(picked ? 'board.card.unselect' : 'board.select.toggle')}</Item>
      <Separator />
      <Sub icon={<ArrowRight size={14} />} label={t('board.card.moveTo')}>
        {CARD_COLUMNS.map((column) => (
          <Item key={column} icon={<span className="grid size-[14px] place-items-center"><ColumnDot column={column} silent className="size-2" /></span>} disabled={column === card.column} onSelect={() => acts.move(card, column)}>
            <span className="min-w-0 flex-1 truncate">{columnLabel(column)}</span>{mark(column === card.column)}
          </Item>
        ))}
      </Sub>
      {topics.length > 0 ? (
        <Sub icon={<Folder size={14} />} label={t('board.card.toTopic')}>
          {topics.map((topic) => (
            <Item key={topic.id} icon={<span className="grid size-[14px] place-items-center"><TopicMark topic={topic} /></span>} onSelect={() => acts.setTopic(card, topic.id)}>
              <span className="min-w-0 flex-1 truncate">{topic.name}</span>{mark(topic.id === card.topicId)}
            </Item>
          ))}
          <Separator />
          <Item icon={<Minus size={14} />} onSelect={() => acts.setTopic(card, null)}><span className="min-w-0 flex-1 truncate">{t('shell.topics.none')}</span>{mark(card.topicId === null)}</Item>
        </Sub>
      ) : null}
      <Item icon={<Link size={14} />} onSelect={() => acts.copyLink(card)}>{t('board.card.copyLink')}</Item>
      <Separator />
      <Item icon={<Trash2 size={14} />} tone="critical" onSelect={() => acts.remove(card)}>{t('board.card.remove')}</Item>
    </>
  )
}
