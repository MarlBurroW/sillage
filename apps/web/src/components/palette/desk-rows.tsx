import { worktreeDisplayState, type ConversationDto } from '@sillage/protocol'
import { ChevronRight, CornerDownLeft, Globe } from 'lucide-react'
import type { ReactNode } from 'react'
import { compactRelativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import { PALETTE_SHORTCUT, type PaletteHit } from '../../lib/palette'
import { splitExcerpt } from '../../lib/search'
import { presentSignal } from '../../lib/signals'
import { useConversationWorktree } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { SignalDot } from '../chat/Signals'
import { useSessionState } from '../nav/session-state'
import { Caps } from '../ui'
import { WorktreeStateIcon } from '../WorktreeTag'
import { Highlighted } from './rows'
import type { PaletteRow } from './use-palette'

/** The lines of a computer's search: 36 px, 48 with the words the search was found in. */

interface LineProps {
  id: string
  selected: boolean
  /** The pointer moved over it: the line under it is the one in hand. */
  onHover: () => void
}

export function DeskHit({ hit, place, hot, narrows, id, selected, onHover, onSelect }: LineProps & {
  hit: PaletteHit
  /** Its project, where nothing around says it. */
  place?: string
  /** It waits for the reader: its state in words rather than its age. */
  hot: boolean
  /** Tab searches in it. */
  narrows: boolean
  /** `aside` asks for the result beside the current view: a new tab or window. */
  onSelect: (aside: boolean) => void
}) {
  const t = useTranslate()
  const { item } = hit
  // Found by words the line does not show: they are why it is here. A folder is at the end of its line already.
  const why = item.excerpt ? splitExcerpt(item.excerpt).map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : part.text))
    : item.detail && hit.detail.length > 0 && item.kind !== 'file' ? <Highlighted text={item.detail} positions={hit.detail} />
      : null
  // « #12 » stands back from the name of the card.
  const number = item.kind === 'card' ? item.title.indexOf(' ') : -1
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-kind={item.kind}
      data-two={why ? '' : undefined}
      onMouseMove={onHover}
      onClick={(event) => onSelect(modPressed(event))}
      // The other button that opens beside, on every link.
      onAuxClick={(event) => { if (event.button === 1) onSelect(true) }}
      className="desk-palette-row"
    >
      <span className="desk-palette-icon">{item.session ? <AgentIcon agent={item.session.agent} size={16} /> : item.icon}</span>
      <span className="desk-palette-text">
        <span className="desk-palette-title">
          {item.family ? <span>{t('search.family', { name: item.family })}</span> : null}
          {number > 0 ? <span className="desk-palette-number"><Highlighted text={item.title.slice(0, number)} positions={hit.title.filter((at) => at < number)} /></span> : null}
          <Highlighted text={number > 0 ? item.title.slice(number) : item.title} positions={number > 0 ? hit.title.filter((at) => at >= number).map((at) => at - number) : hit.title} />
          {item.key.startsWith('create:') && item.detail ? <> <span className="desk-palette-number">{t('search.quoted', { text: item.detail })}</span></> : null}
        </span>
        {why ? <span className="desk-palette-why">{why}</span> : null}
      </span>
      {item.session && item.kind === 'conversation'
        ? <SessionEnd session={item.session} place={place} hot={hot} note={item.note} />
        : <>
          {place ? <span className="desk-palette-place">{place}</span> : null}
          {item.shortcut ? <Caps keys={item.shortcut} /> : item.note ? <span className="desk-palette-note" data-hot={hot ? '' : undefined}>{item.kind === 'file' ? <Highlighted text={item.note} positions={hit.detail} /> : item.note}</span> : null}
        </>}
      {narrows && selected ? <Caps keys="Tab" /> : null}
      {item.target.type === 'step' ? <ChevronRight size={14} aria-hidden className="shrink-0 text-ink-faint" /> : null}
    </div>
  )
}

/** The marks a session wears in the column, in the same order. Mounted for the lines on screen only. */
function SessionEnd({ session, place, hot, note }: { session: ConversationDto; place: string | undefined; hot: boolean; note: string | undefined }) {
  const t = useTranslate()
  const { signals } = useSessionState(session)
  const signal = presentSignal(signals)
  const tree = useConversationWorktree(session)
  const waits = signal?.family === 'awaiting' || (hot && signal !== null)
  return <>
    {session.card ? <span className="desk-side-card" aria-label={t('shell.conversation.card', { number: session.card.number, title: session.card.title })}>#{session.card.number}</span> : null}
    {tree ? <WorktreeStateIcon state={worktreeDisplayState(tree)} size={16} /> : null}
    {signal && !waits && !note ? <SignalDot signal={signal} /> : null}
    {place ? <span className="desk-palette-place">{place}</span> : null}
    <span className="desk-palette-note" data-hot={note || waits ? '' : undefined} data-tone={!note && waits && signal?.family === 'broken' ? 'critical' : undefined}>
      {note ?? (waits ? signal.kind === 'awaiting' ? t('signal.awaiting.you') : signal.label : session.archivedAt !== null ? t('search.desk.archived') : compactRelativeDate(session.updatedAt))}
    </span>
  </>
}

/** A line that is no result: it lifts the project, or answers a step with what was typed. */
export function DeskLine({ row, id, selected, onHover, onSelect }: LineProps & {
  row: PaletteRow & { type: 'widen' | 'action' }
  onSelect: () => void
}) {
  const t = useTranslate()
  const off = row.type === 'action' && row.disabled
  const [icon, label, end]: [ReactNode, string, ReactNode] = row.type === 'widen'
    ? [<Globe key="icon" size={16} />, t('search.widen'), <>
      {row.count > 0 ? <span className="desk-palette-note">{t('search.widen.elsewhere', { count: row.count })}</span> : null}
      <Caps keys={PALETTE_SHORTCUT} />
    </>]
    : [<CornerDownLeft key="icon" size={16} />, row.label, null]
  return (
    <div id={id} role="option" aria-selected={selected && !off} aria-disabled={off || undefined} data-kind={row.type} onMouseMove={onHover} onClick={off ? undefined : onSelect} className="desk-palette-row">
      <span className="desk-palette-icon">{icon}</span>
      <span className="desk-palette-text"><span className="desk-palette-title">{label}</span></span>
      {end}
    </div>
  )
}
