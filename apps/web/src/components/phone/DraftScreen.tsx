import { Ellipsis, Maximize2, Minimize2, PanelRight, SquareKanban, Zap } from 'lucide-react'
import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AgentKind } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { toggleConcentration, useConcentration } from '../../lib/concentration'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { CardRefContext } from '../../lib/card-refs'
import type { OutgoingItem } from '../../lib/outbox'
import { setPanelOpen, setPanelTab, usePanelOpen } from '../../lib/panel'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import { THREAD_COLUMN } from '../../routes/conversation/ConversationThreadContent'
import { AgentIcon } from '../AgentIcon'
import { ChatThread } from '../chat/ChatThread'
import { tourAnchor } from '../tour/anchors'
import { Menu, MenuItem, Screen, ScreenButton, ScreenHeader, cx, useFinePointer } from '../ui'

/**
 * A conversation not yet created, on a phone: who will answer and where in the middle of an empty
 * page, what can still be chosen on one line above the message field, and the field where the
 * conversation will have it, so that sending the first message moves nothing under the thumb.
 */
export function DraftScreen({ title, place, note, projectId, agent, leaving, notice, usage, chips, voice, panel, drop, children }: {
  title: string
  /** The project, or what stands for it. */
  place: string
  /** For someone who has not done this often: what the field is for. */
  note?: string
  projectId: string | undefined
  agent: AgentKind
  /** The first message, sent: the page is already that of its conversation. */
  leaving: OutgoingItem | null
  /** Why the message cannot leave, or the agent may not answer it. */
  notice?: ReactNode
  /** What is left of the account's plan. */
  usage?: ReactNode
  chips: ReactNode
  voice?: ReactNode
  panel?: ReactNode
  drop: HTMLAttributes<HTMLElement>
  /** The message field. */
  children: ReactNode
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const features = useFeatures()
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  const concentration = useConcentration()
  const panelOpen = usePanelOpen()
  const dock = useRef<HTMLDivElement>(null)

  // Ready to type where that shows no keyboard: a finger asks for its own by touching the field.
  const fine = useFinePointer()
  useLayoutEffect(() => {
    if (fine) dock.current?.querySelector('textarea')?.focus({ preventScroll: true })
    // Once, as the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className={cx('relative h-full overflow-clip', concentration && 'sg-concentration')}>
      <Screen data-draft-screen {...drop}>
        <ScreenHeader
          lined
          title={title}
          detail={<span className="truncate">{place}</span>}
          mark={leaving ? <span role="img" aria-label={agentLabel(agent)}><AgentIcon agent={agent} size={24} /></span> : undefined}
          back={back}
          waiting={waiting}
          actions={concentration ? (
            <ScreenButton label={t('concentration.exit')} data-concentration-toggle aria-pressed onClick={toggleConcentration}><Minimize2 /></ScreenButton>
          ) : <>
            {projectId ? (
              <ScreenButton label={t(panelOpen ? 'conversation.panel.close' : 'conversation.panel.open')} {...tourAnchor('panel')} onClick={() => setPanelOpen(!panelOpen)}><PanelRight /></ScreenButton>
            ) : null}
            {leaving ? null : <Menu trigger={<ScreenButton label={t('toolbar.more')} data-draft-menu><Ellipsis /></ScreenButton>}>
              {projectId ? <MenuItem icon={<SquareKanban size={18} />} onSelect={() => navigate(`/p/${projectId}/board`)}>{t('draft.board')}</MenuItem> : null}
              {projectId && features('terminals') ? (
                <MenuItem icon={<Zap size={18} />} onSelect={() => { setPanelTab('actions'); setPanelOpen(true) }}>{t('actions.launcher.label')}</MenuItem>
              ) : null}
              <MenuItem icon={<Maximize2 size={18} />} onSelect={toggleConcentration}>{t('concentration.enter')}</MenuItem>
            </Menu>}
          </>}
        />
        {leaving ? (
          // A message longer than the screen shows its end, as the conversation opens on it.
          <div className="draft-thread" ref={(node) => { if (node) node.scrollTop = node.scrollHeight }}>
            <CardRefContext.Provider value={projectId ?? null}>
              <div className={THREAD_COLUMN}><ChatThread rows={[{ kind: 'item', key: leaving.id, item: leaving }]} conversationId="" /></div>
            </CardRefContext.Provider>
          </div>
        ) : (
          <div className="draft-page">
            <div className="draft-mark">
              <span role="img" aria-label={agentLabel(agent)} key={agent}><AgentIcon agent={agent} size={52} /></span>
              <p className="type-20 line-clamp-2 max-w-full font-semibold tracking-tight text-balance">{place}</p>
              {note ? <p className="type-15 text-ink-faint">{note}</p> : null}
              {usage}
            </div>
          </div>
        )}
        <div ref={dock} className="thread-dock draft-dock">
          {voice}
          {notice ? <div className="px-3 pb-2">{notice}</div> : null}
          <div className="draft-options mx-auto w-full sg-conversation-width" inert={leaving !== null}>{chips}</div>
          {/* Until the card it opens with is known, its place. */}
          {children ?? <div className="composer-phone" data-form="pill" />}
        </div>
      </Screen>
      {panel}
    </div>
  )
}
