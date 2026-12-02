import { useMemo } from 'react'
import type { MessageItem } from '../lib/chat-fold'
import { useTranslate } from '../lib/i18n'
import { DEFAULT_THINKING_DISPLAY, THINKING_DISPLAYS, THINKING_DISPLAY_LABELS, useThinkingDisplay } from '../lib/thinking-display'
import { MessageBubble } from './chat/MessageBubble'
import { cx } from './ui'

/** Preview through the real message component, so it shows exactly what the thread will. */
export function ThinkingDisplayControls() {
  const [display, setDisplay] = useThinkingDisplay()
  const t = useTranslate()
  // Twelve seconds of reasoning that just ended, so the footer shows a plausible time.
  const sample = useMemo<MessageItem>(() => {
    const now = Date.now()
    return {
      kind: 'message', id: 'thinking-preview', role: 'assistant', ts: now - 12_000, seq: 0, thinkingEndedAt: now,
      streamingText: '', streamingThinking: '', parentToolCallId: null,
      blocks: [{ type: 'thinking', text: t('thinkingDisplay.sampleThinking') }, { type: 'text', text: t('thinkingDisplay.sampleAnswer') }],
    }
  }, [t])
  return <div className="flex flex-col gap-4">
    <div className="grid grid-cols-3 gap-2" role="group" aria-label={t('thinkingDisplay.title')}>
      {THINKING_DISPLAYS.map((option) => <button key={option} type="button" aria-pressed={display === option}
        onClick={() => setDisplay(option)} className={cx('rounded-md border px-3 py-2 text-xs', display === option ? 'border-accent bg-accent-wash' : 'border-line hover:border-line-strong')}>
        {t(THINKING_DISPLAY_LABELS[option])}
        {option === DEFAULT_THINKING_DISPLAY ? <span className="block text-[0.625rem] text-ink-faint">{t('toolStyle.default')}</span> : null}
      </button>)}
    </div>
    <div className="rounded-md border border-line bg-canvas p-3" data-thinking-display-preview>
      <p className="mb-2 text-xs text-ink-faint">{t('toolStyle.preview')}</p>
      {/* Remount per display: a block opened under one display must not carry over to the next. */}
      <MessageBubble key={display} message={sample} />
    </div>
  </div>
}
