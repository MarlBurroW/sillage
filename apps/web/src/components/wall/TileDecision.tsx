import type { DecisionDto } from '@sillage/protocol'
import { CircleHelp } from 'lucide-react'
import { openDecision } from '../../lib/decisions'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { decisionContext, decisionOption, decisionQuestion } from '../decisions/decision-text'
import { decisionLeft } from '../decisions/DecisionSource'
import { Button, Tag } from '../ui'
import { keepAnswers } from './tile-fit'

/**
 * The decision a session waits for, at the foot of its card: its question, how long it has, and its
 * answers. Any of them opens the decision's window with it already chosen: what is sent stops an
 * agent's wait for good, and a click on a wall that moves is easily misplaced.
 */
export function TileDecision({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  // The time that is left goes on without anything else changing.
  useNow(60_000)
  const context = decisionContext(decision, t)
  return (
    <section ref={keepAnswers} className="wall-tile-decision sg-request" data-awaiting="" aria-label={t('decision.sidebar.heading')}>
      <CircleHelp size={16} aria-hidden="true" className="text-caution" />
      <div className="min-w-0">
        <h3>{decisionQuestion(decision, t)}</h3>
        {context ? <p className="wall-tile-decision-why">{context}</p> : null}
        <p className="wall-tile-decision-due">{decisionLeft(decision, t)}</p>
        <div className="wall-tile-decision-answers">
          {decision.options.map((option) => (
            <Button key={option} variant="secondary" size="low" onClick={() => openDecision(decision.id, option)}>
              {decisionOption(decision, option, t)}
              {option === decision.defaultOption ? <Tag>{t('decision.dialog.default')}</Tag> : null}
            </Button>
          ))}
          <Button variant={decision.options.length ? 'ghost' : 'secondary'} size="low" onClick={() => openDecision(decision.id, null, true)}>{t('wall.tile.decide')}</Button>
        </div>
      </div>
    </section>
  )
}
