import { ArrowUp } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { MessageItem } from '../../lib/chat-fold'
import { useAllConversations, useToggleFavorite } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { restWithin } from '../../lib/quiet-animations'
import { thinkingDisplay } from '../../lib/thinking-display'
import { toolActivity } from '../../lib/tool-presentation'
import { toolStyle } from '../../lib/tool-style'
import { typingIndicator } from '../../lib/typing-indicator'
import { Markdown } from '../chat/Markdown'
import { MessageBubble } from '../chat/MessageBubble'
import { ToolCallGroup } from '../chat/ToolCall'
import { TurnActivity } from '../chat/TurnActivity'
import { SessionRow } from '../nav/SessionRow'
import { TOOL_SAMPLE } from '../ToolStyleControls'
import { GroupHead, SideList } from '../ui'

/** As many as fill the height at the least a row takes. */
const ROWS = 18

/** How long an agent at work moves here: long enough to see how, then the page is as still as any other nobody touches. */
const MOVES_MS = 4000

/** Whether it moves: since the page opened, or since `choice` changed. */
export function useMoves(choice: string): boolean {
  const [moves, setMoves] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setMoves(false), MOVES_MS)
    return () => { clearTimeout(timer); setMoves(true) }
  }, [choice])
  return moves
}

/**
 * What the choices of Appearance change, drawn by what draws it in the app and with the reader's own
 * sessions: beside the choices, the same under every tab. Nothing in it answers: it is not a second way
 * into the sessions.
 */
export function AppearancePreview({ list, prose }: {
  /** With the navigation column, for the choices that show there. */
  list: boolean
  /** For the choices the words and the code show: over the choices, where there is less height, what the agent did leaves them the room. */
  prose: boolean
}) {
  const t = useTranslate()
  const style = toolStyle.use()
  const display = thinkingDisplay.use()
  const sessions = useLatest(ROWS)
  const box = useRef<HTMLDivElement>(null)
  const moves = useMoves(`${style} ${display} ${typingIndicator.use()}`)
  useEffect(() => moves ? undefined : restWithin(box.current!), [moves])
  // Twelve seconds of reasoning that just ended, so its line shows a plausible time.
  const thought = useMemo<MessageItem>(() => {
    const now = Date.now()
    return {
      kind: 'message', id: 'thinking-preview', role: 'assistant', ts: now - 12_000, seq: 0, thinkingEndedAt: now,
      streamingText: '', streamingThinking: '', parentToolCallId: null,
      blocks: [{ type: 'thinking', text: t('thinkingDisplay.sampleThinking') }],
    }
  }, [t])
  return (
    <section aria-label={t('toolStyle.preview')} className="desk-group desk-looks-side">
      <GroupHead title={t('toolStyle.preview')} />
      <div ref={box} className="desk-card desk-look" inert>
        <div className="desk-look-in" data-whole={list ? '' : undefined} data-prose={prose ? '' : undefined}>
          {list && sessions.length ? <SessionsPreview sessions={sessions} /> : null}
          <div className="desk-look-thread" data-tool-style-preview data-thinking-display-preview>
            <div className="desk-look-flow">
              <div className="flex justify-end"><div className="sg-user-bubble desk-look-ask flex min-w-0 flex-col border shadow-card"><Markdown text={t('appearance.preview.question')} /></div></div>
              <div className="desk-look-work">
                {/* Remount per display: a block opened under one must not carry over to the next. */}
                <MessageBubble key={display} message={thought} reveal={display === 'live'} />
                <ToolCallGroup tools={TOOL_SAMPLE} complete={false} conversationId="appearance-preview" />
              </div>
              {/* Every role a palette colours: comment, keyword, function, type, number, property, string. */}
              <Markdown text={t('appearance.preview.answer')} />
            </div>
            {/* With tools kept quiet it names the kind of work, not the tool. */}
            <TurnActivity label={style === 'sober' ? toolActivity(TOOL_SAMPLE.at(-1)!) : t('activity.writing')} />
            {list ? <div className="desk-look-field"><span className="min-w-0 flex-1 truncate">{t('appearance.preview.field')}</span><ArrowUp size={16} /></div> : null}
          </div>
        </div>
      </div>
    </section>
  )
}

function SessionsPreview({ sessions }: { sessions: ReturnType<typeof useLatest> }) {
  const t = useTranslate()
  const toggleFavorite = useToggleFavorite()
  return (
    <div className="desk-look-list" data-session-rows-preview>
      <p className="desk-group-title">{t('appearance.preview.sessions')}</p>
      <SideList>
        {sessions.map((conversation, index) => <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={false} current={index === 0} />)}
      </SideList>
    </div>
  )
}

function useLatest(count: number) {
  const { data } = useAllConversations()
  return useMemo(() => (data ?? [])
    .filter((entry) => entry.archivedAt === null && entry.scheduleId === null && entry.benchmarkId === null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, count), [data, count])
}

/** A theme in small: its navigation, its thread, in the hue and the intensity chosen. */
export function ThemePicture({ theme, hue, tint }: { theme: 'light' | 'dark' | 'dark-contrast'; hue: number; tint: number }) {
  const [canvas, surface, words, accent] = {
    light: [`oklch(0.975 ${0.016 * tint} ${hue})`, `oklch(0.995 ${0.007 * tint} ${hue})`, `oklch(0.8 ${0.05 * tint} ${hue})`, `oklch(0.54 0.19 ${hue})`],
    dark: [`oklch(0.168 ${0.055 * tint} ${hue})`, `oklch(0.238 ${0.072 * tint} ${hue})`, `oklch(0.42 ${0.09 * tint} ${hue})`, `oklch(0.71 0.17 ${hue})`],
    'dark-contrast': ['#000', '#0c0c0c', '#8a8a8a', `oklch(0.81 0.16 ${hue})`],
  }[theme]
  return (
    <span aria-hidden className="desk-mini" style={{ '--mini-canvas': canvas, '--mini-surface': surface, '--mini-words': words, '--mini-accent': accent } as CSSProperties}>
      <i /><i><b /><b /><b /></i><i><b /><b /><b /><b /></i>
    </span>
  )
}
