import { TriangleAlert } from 'lucide-react'
import { useLayoutEffect, type ReactNode } from 'react'
import type { Slide } from './use-slide'
import './start.css'

/**
 * The page where something starts: a question, what to choose from, and the field in the middle of
 * the page, never at its bottom. Its top is set from the height of the page alone: what stands above
 * grows upwards, what stands under it comes and goes, and the caret never moves.
 *
 * `sent` is the page that follows: the first message above, and the same field at the foot, where the
 * conversation will have it. The field is not built again between the two (`useSlide`).
 */
export function StartStage({ question, choices, children, under, sent, slide, ...data }: {
  question: string
  /** Between the question and the field. */
  choices?: ReactNode
  /** The field, with its quiet row. */
  children: ReactNode
  under?: ReactNode
  sent?: ReactNode
  slide?: Slide
} & Record<`data-${string}`, string | undefined>) {
  const gone = Boolean(sent)
  const play = slide?.play
  useLayoutEffect(() => { if (gone) play?.() }, [gone, play])
  return (
    <div ref={slide?.stage} className={sent ? 'start-sent' : 'start'} {...data}>
      {sent ?? null}
      <div className={sent ? 'contents' : 'start-column'}>
        {sent ? null : (
          <div className="start-head">
            <h2 className="start-question">{question}</h2>
            {choices}
          </div>
        )}
        {children}
        {sent ? null : under}
      </div>
    </div>
  )
}

/** A sentence that may appear, always last: it pushes nothing. A caution has its triangle, as everywhere. */
export function StartNote({ caution = false, icon, action, children, role }: { caution?: boolean; icon?: ReactNode; action?: ReactNode; children: ReactNode; role?: 'status' | 'alert' }) {
  return (
    <div role={role} data-caution={caution ? '' : undefined} className="start-note">
      {icon ?? (caution ? <TriangleAlert aria-hidden="true" /> : null)}
      <div className="start-note-words">{children}</div>
      {action}
    </div>
  )
}
