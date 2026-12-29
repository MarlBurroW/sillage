import { openDecision, useDecision, useOpenDecision } from '../../lib/decisions'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import * as Sheet from '../ui/Sheet'
import { DecisionSourceLine } from './DecisionSource'
import { DeskDecision, DecisionUnread } from './DeskDecision'
import { PhoneDecision } from './PhoneDecision'

/**
 * Answer decisions opened from sidebar, toast, history, or notifications without entering
 * conversations, still one click away. One window for all of them, mounted once by the shell.
 */
export function DecisionDialog() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const id = useOpenDecision()
  const query = useDecision(id)
  const { data: decision, isError } = query
  const kicker = t(!decision || decision.status === 'pending' ? 'decision.dialog.kicker' : `decision.status.${decision.status}`)

  return (
    <Sheet.Root open={id !== null} onOpenChange={(next) => { if (!next) openDecision(null) }}>
      <Sheet.Content width="38.75rem">
        {phone ? (
          <>
            <Sheet.Header title={kicker} detail={decision ? <DecisionSourceLine decision={decision} /> : null} />
            {decision ? <PhoneDecision key={decision.id} decision={decision} />
              : <Sheet.Body className="text-sm text-ink-soft">{isError ? t('decision.dialog.missing') : '…'}</Sheet.Body>}
          </>
        ) : decision ? <DeskDecision key={decision.id} decision={decision} /> : <DecisionUnread title={kicker} query={query} />}
      </Sheet.Content>
    </Sheet.Root>
  )
}
