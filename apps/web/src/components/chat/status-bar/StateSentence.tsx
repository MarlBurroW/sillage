import { CircleX, Flame, Snowflake } from 'lucide-react'
import { useContext, type ReactNode } from 'react'
import type { AgentKind } from '@sillage/protocol'
import { agentLabel } from '../../../lib/agent-identities'
import { formatDuration } from '../../../lib/format'
import { useTranslate } from '../../../lib/i18n'
import { useNow } from '../../../lib/now'
import { showAgentList } from '../../../lib/panel'
import { saidSignal, TurnNowContext } from '../../../lib/turn-now'
import { typingIndicator } from '../../../lib/typing-indicator'
import { cx, KeyTip, Tooltip } from '../../ui'
import { shortcutKeys } from '../../../lib/shortcuts'
import { OPENS_PANEL, SIGNAL_ICONS, SIGNAL_TEXT } from '../Signals'
import { TypingIndicator } from '../TypingIndicator'

/**
 * What the session is doing, in one sentence at one place: at the left of the line under the composer,
 * whatever happens. Nothing else in the page says it again. While a turn runs it carries the typing
 * indicator the account chose; a request that waits is a button that goes to it.
 */
export function StateSentence({ agent, warm }: { agent: AgentKind; warm: boolean | null }) {
  const said = useSentence(agent, warm)
  return <>
    {/* One element from the first sentence to the last: a screen reader says nothing of a region that comes already filled, as each new sentence does. */}
    <span role="status" className="sr-only">{said?.words}</span>
    {said ? <Sentence {...said} /> : null}
  </>
}

interface Said {
  words: string
  icon?: ReactNode
  tone?: string
  tip?: ReactNode
  /** After the words, and not read aloud. */
  since?: number | null
  onPress?: () => void
}

function useSentence(agent: AgentKind, warm: boolean | null): Said | null {
  const t = useTranslate()
  const now = useContext(TurnNowContext)
  const variant = typingIndicator.use()
  if (!now) return null
  const { signals, step, again, goToRequest } = now
  if (again) return { words: again, tone: 'text-ink' }

  const signal = saidSignal(signals)
  if (!signal && !step) {
    if (warm === null) return null
    return {
      words: t(warm ? 'composer.status.warm.label' : 'composer.status.cold.label'),
      tip: `${agentLabel(agent)}. ${t(warm ? 'composer.status.warm.title' : 'composer.status.cold.title')}`,
      icon: warm ? <Flame size={14} /> : <Snowflake size={14} />,
    }
  }

  // A message in the queue, a setting that waits: the turn goes on under them, and its beat says so.
  const beat = step ? <TypingIndicator variant={variant} size={16} /> : null
  if (!signal || signal.kind === 'running') return { words: step?.label ?? t('activity.starting'), tone: 'text-ink-soft', icon: beat, since: step?.since }
  // A failure has one sign on this screen, in the thread and here.
  const Icon = signal.kind === 'error' ? CircleX : SIGNAL_ICONS[signal.kind]
  if (signal.kind === 'awaiting') return {
    words: t('signal.awaiting.you'), tone: SIGNAL_TEXT.awaiting, icon: <Icon size={14} />, onPress: goToRequest,
    tip: <KeyTip label={t('signal.awaiting.go')} shortcut={shortcutKeys('goToRequest')} />,
  }
  return {
    words: signal.label, tone: SIGNAL_TEXT[signal.family], icon: beat ?? <Icon size={14} />, tip: signal.detail || undefined,
    onPress: OPENS_PANEL.has(signal.kind) ? showAgentList : undefined,
  }
}

function Sentence({ words, icon, tone, tip, since, onPress }: Said) {
  const content = <>{icon}<span className="truncate">{words}{since == null ? null : <Elapsed since={since} />}</span></>
  const className = cx('status-word', tone)
  const word = onPress
    ? <button type="button" onClick={onPress} data-state-word="" className={className}>{content}</button>
    : <span data-state-word="" className={className}>{content}</span>
  return tip ? <Tooltip label={<span className="whitespace-pre-line">{tip}</span>}>{word}</Tooltip> : word
}

/** From the first whole second: a call that answers at once shows no figure. Silent for a screen reader, which would read each one. */
function Elapsed({ since }: { since: number }) {
  const seconds = Math.floor((useNow(1000) - since) / 1000)
  return seconds < 1 ? null : <span aria-hidden="true" className="tabular-nums">, {formatDuration(seconds * 1000)}</span>
}
