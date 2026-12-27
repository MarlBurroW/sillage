import { Minimize2, PanelRight, SquareKanban } from 'lucide-react'
import { memo } from 'react'
import type { ConversationDto, ProjectDto } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { toggleConcentration } from '../../lib/concentration'
import { useToggleFavorite } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen, usePanelOpen } from '../../lib/panel'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import type { Signal, SignalKind } from '../../lib/signals'
import { AgentIcon } from '../AgentIcon'
import { SIGNAL_ICONS, SIGNAL_TEXT } from '../chat/Signals'
import { ConversationMenuItems } from '../nav/SessionRow'
import { tourAnchor } from '../tour/anchors'
import { ContextMenu, ScreenButton, ScreenHeader, cx } from '../ui'

/** What makes the text on screen out of date. The session line says it, and leaves while one types. */
const STALE = new Set<SignalKind>(['error', 'interrupted', 'offline'])

/**
 * The bar of a conversation on a phone: the way back, whose session it is, and the panel. Its tools
 * are under the thumb instead, on the session line and in its sheet. Holding the bar opens the menu
 * the session has in every list, where it is renamed or archived.
 *
 * Memoized, as the composer is: the page renders at each beat of a streamed reply.
 */
export const ConversationBar = memo(function ConversationBar({ conversation, project, signals, concentration, onRename, onClose }: {
  conversation: ConversationDto
  project: ProjectDto | undefined
  signals: Signal[]
  concentration: boolean
  onRename: () => void
  /** Present when the conversation is a window over the wall, which has no page above it. */
  onClose?: () => void
}) {
  const t = useTranslate()
  const page = usePhoneBack()
  const waiting = useWaitingElsewhere(conversation.id)
  const toggleFavorite = useToggleFavorite()
  const panel = usePanelOpen()
  const stale = signals.findLast((signal) => STALE.has(signal.kind))
  const StaleIcon = stale ? SIGNAL_ICONS[stale.kind] : null
  const { card } = conversation
  const place = conversation.projectId ? project?.name
    : t(conversation.benchmarkId ? 'benchmark.runOf' : conversation.scheduleId ? 'schedule.runOf' : 'discussions.personal')

  return (
    <ContextMenu
      trigger={
        <ScreenHeader
          data-window-top
          lined
          // Held sideways, the keyboard leaves room for the thread and the field alone.
          className="conversation-bar sideways:kb:hidden"
          title={conversation.title}
          mark={<span role="img" aria-label={agentLabel(conversation.agent)}><AgentIcon agent={conversation.agent} size={24} /></span>}
          back={onClose ? { label: t('wall.session.back'), go: onClose } : page}
          waiting={onClose ? 0 : waiting}
          detail={
            <>
              {stale && StaleIcon ? (
                <span className={cx('hidden shrink-0 items-center gap-1 kb:flex', SIGNAL_TEXT[stale.family])}><StaleIcon size={11} aria-hidden />{stale.label} ·</span>
              ) : null}
              {place ? <span className={card ? 'max-w-[45%] shrink-0 truncate' : 'truncate'}>{place}</span> : null}
              {card && place ? <span aria-hidden>·</span> : null}
              {card ? <><SquareKanban size={11} aria-hidden className="shrink-0" /><span className="truncate">#{card.number} {card.title}</span></> : null}
            </>
          }
          actions={concentration ? (
            // Focus mode takes the session line away: its way out stands here.
            <ScreenButton label={t('concentration.exit')} data-concentration-toggle aria-pressed onClick={toggleConcentration}><Minimize2 /></ScreenButton>
          ) : (
            <ScreenButton label={t(panel ? 'conversation.panel.close' : 'conversation.panel.open')} {...tourAnchor('panel')} onClick={() => setPanelOpen(!panel)}><PanelRight /></ScreenButton>
          )}
        />
      }
    >
      <ConversationMenuItems variant="context" conversation={conversation} toggleFavorite={toggleFavorite} onRename={onRename} />
    </ContextMenu>
  )
})
