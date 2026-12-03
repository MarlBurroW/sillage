import type { TopicRefDto } from '@sillage/protocol'
import { cx } from './ui'

/**
 * A topic's mark: a small square in its colour. Square, where tags are round, so a card shows its
 * topic and its tags without confusing them; the same mark everywhere a topic appears.
 */
export function TopicMark({ topic, size = 8, className }: { topic: Pick<TopicRefDto, 'color'>; size?: number; className?: string }) {
  return <span aria-hidden className={cx('topic-mark', className)} style={{ width: size, height: size, background: topic.color }} />
}

/**
 * A topic named as its heading names it in the session list: the mark, then the name in small
 * capitals. Used where a topic is a fact about something else (a board card), never a control.
 */
export function TopicLabel({ topic, className }: { topic: TopicRefDto; className?: string }) {
  return (
    <span className={cx('topic-label', className)}>
      <TopicMark topic={topic} size={7} />
      <span className="truncate">{topic.name}</span>
    </span>
  )
}
