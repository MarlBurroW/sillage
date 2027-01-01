import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Check, Copy, Loader2, MessageCircleQuestion, Quote, Square, X } from 'lucide-react'
import { SIDE_QUESTION_LIMITS } from '@sillage/protocol'
import { sideQuestionHistory } from '../../lib/side-question'
import { useThreadActions } from '../../lib/thread-host'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { useKeptText } from '../../lib/kept-text'
import { keepTyping, returnSends, usePhoneLayout } from '../../lib/viewport'
import { Button, IconButton, cx } from '../ui'
import { InfoHint } from '../ui/InfoHint'
import { Markdown } from './Markdown'

interface Exchange {
  id: number
  question: string
  /** Null while the CLI answers. */
  answer: string | null
  error: string | null
}

/**
 * A side question (the CLIs' `/btw`) asked above the composer, beside the thread rather than in
 * it: the answer never enters the conversation. Exchanges live only while the panel is open, like
 * the CLIs' own; each follow-up sends the earlier ones back, since no CLI keeps them. Closing
 * cancels a question still being answered, and keeps one not asked yet.
 */
export function SideQuestionPanel({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { askSideQuestion } = useThreadActions()
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [draft, setDraft] = useKeptText(`aside:${conversationId}`)
  const pending = useRef<AbortController | null>(null)
  const nextId = useRef(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const asking = exchanges.some((exchange) => exchange.answer === null && exchange.error === null)

  useEffect(() => {
    input.current?.focus()
    return () => pending.current?.abort()
  }, [])

  // The newest exchange stays in view as answers arrive.
  useEffect(() => {
    const node = list.current
    if (node) node.scrollTop = node.scrollHeight
  }, [exchanges])

  const ask = (event?: FormEvent) => {
    event?.preventDefault()
    const question = draft.trim()
    if (!question || asking) return
    const history = sideQuestionHistory(exchanges)
    const id = nextId.current++
    const controller = new AbortController()
    pending.current = controller
    setExchanges((current) => [...current, { id, question, answer: null, error: null }])
    setDraft('')
    const settle = (patch: Partial<Exchange>) =>
      setExchanges((current) => current.map((exchange) => (exchange.id === id ? { ...exchange, ...patch } : exchange)))
    askSideQuestion(conversationId, question, history, controller.signal).then(
      (answer) => settle({ answer }),
      (err: unknown) => {
        // Stopped by the user: the question goes back to the field, nothing to report.
        if (controller.signal.aborted) {
          setExchanges((current) => current.filter((exchange) => exchange.id !== id))
          setDraft((current) => current || question)
          return
        }
        settle({ error: err instanceof Error ? err.message : String(err) })
      },
    ).finally(() => {
      if (pending.current === controller) pending.current = null
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (returnSends(event)) {
      event.preventDefault()
      ask()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  if (!phone) {
    // Over the end of the thread and beside it, not a window: one reads what the question is about while it answers, and every key of the page still goes where it did.
    return (
      <section aria-label={t('conversation.aside.title')} data-side-question className="aside"
        onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose() } }}>
        <header>
          <h2>{t('conversation.aside.title')}</h2>
          <InfoHint label={t('conversation.aside.title')}>{t('conversation.aside.hint')}</InfoHint>
          <span className="flex-1" />
          <IconButton label={t('conversation.aside.close')} size="sm" onClick={onClose}><X size={16} /></IconButton>
        </header>
        {exchanges.length > 0 ? (
          <div ref={list} role="log" aria-live="polite" className="aside-said">
            {exchanges.map((exchange) => <Answered key={exchange.id} exchange={exchange} />)}
          </div>
        ) : null}
        <form onSubmit={ask}>
          <textarea ref={input} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} rows={1} maxLength={SIDE_QUESTION_LIMITS.question}
            placeholder={t('conversation.aside.placeholder')} aria-label={t('conversation.aside.placeholder')} />
          {/* Distinct keys, as below. */}
          {asking ? <Button key="stop" size="sm" onMouseDown={keepTyping} onClick={() => pending.current?.abort()}>{t('conversation.aside.stop')}</Button>
            : <Button key="send" size="sm" type="submit" disabled={!draft.trim()} onMouseDown={keepTyping}>{t('conversation.aside.send')}</Button>}
        </form>
      </section>
    )
  }

  return (
    <section
      aria-label={t('conversation.aside.title')}
      data-side-question
      className="mb-2 flex max-h-[min(26rem,calc(var(--sg-app-height,100dvh)*0.45))] flex-col rounded-lg border border-line bg-surface shadow-sm"
    >
      <header className="flex shrink-0 items-center gap-1.5 border-b border-line py-0.5 pr-0.5 pl-3">
        <MessageCircleQuestion size={14} className="shrink-0 text-accent" />
        <h2 className="min-w-0 truncate text-xs font-medium text-ink-soft">{t('conversation.aside.title')}</h2>
        <InfoHint label={t('conversation.aside.title')}>{t('conversation.aside.hint')}</InfoHint>
        <span className="flex-1" />
        <IconButton label={t('conversation.aside.close')} size="sm" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </header>

      {exchanges.length > 0 ? (
        <div ref={list} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-2" aria-live="polite">
          {exchanges.map((exchange) => (
            <ExchangeView key={exchange.id} exchange={exchange} />
          ))}
        </div>
      ) : null}

      <form onSubmit={ask} className="flex shrink-0 items-end gap-1 p-1.5">
        <textarea
          ref={input}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          enterKeyHint="enter"
          maxLength={SIDE_QUESTION_LIMITS.question}
          placeholder={t('conversation.aside.placeholder')}
          aria-label={t('conversation.aside.placeholder')}
          className={cx(
            'field-sizing-content max-h-32 min-h-9 min-w-0 flex-1 resize-none rounded-md bg-transparent px-2 py-1.5 text-sm text-ink',
            'placeholder:text-ink-faint focus-visible:outline-none',
          )}
        />
        {/* Distinct keys: a reused element would turn back into the submit button while the stop
            click is still being handled, and its default action would ask the question again. */}
        {asking ? (
          <IconButton key="stop" label={t('conversation.aside.stop')} type="button" onMouseDown={keepTyping} onClick={() => pending.current?.abort()}>
            <Square size={13} className="fill-current" />
          </IconButton>
        ) : (
          <IconButton key="send" label={t('conversation.aside.send')} type="submit" disabled={!draft.trim()} onMouseDown={keepTyping}
            className="text-accent hover:bg-accent-wash hover:text-accent">
            <ArrowUp size={17} />
          </IconButton>
        )}
      </form>
    </section>
  )
}

function Answered({ exchange: { question, answer, error } }: { exchange: Exchange }) {
  const { prefillComposer } = useThreadActions()
  const t = useTranslate()
  const { state, copy } = useCopy()
  return (
    <div className="aside-turn">
      <p className="aside-asked">{question}</p>
      {error ? <p role="alert" className="text-critical">{error}</p>
        : answer === null ? <p role="status" className="flex items-center gap-1.5 text-ink-faint"><Loader2 size={13} className="animate-spin roomy:size-3.5" />{t('conversation.aside.thinking')}</p>
        : answer.trim() === '' ? <p className="text-ink-faint">{t('conversation.aside.empty')}</p>
        : <>
          <Markdown text={answer} />
          <div className="aside-keys">
            <Button variant="ghost" size="low" onClick={() => copy(answer)} className={cx(state === 'failed' && 'text-critical')}>{state === 'copied' ? <Check size={14} /> : <Copy size={14} />}{t('conversation.aside.copy')}</Button>
            <Button variant="ghost" size="low" onClick={() => prefillComposer(quoted(t('conversation.aside.quote', { question }), answer))}><Quote size={14} />{t('conversation.aside.toComposer')}</Button>
          </div>
        </>}
    </div>
  )
}

function ExchangeView({ exchange }: { exchange: Exchange }) {
  const { prefillComposer } = useThreadActions()
  const t = useTranslate()
  const { state, copy } = useCopy()
  const { question, answer, error } = exchange

  return (
    <div className="group space-y-1">
      <p className="text-xs whitespace-pre-wrap break-words text-ink-soft">{question}</p>
      {error ? (
        <p role="alert" className="text-sm text-critical">{error}</p>
      ) : answer === null ? (
        <p className="animate-pulse text-sm text-ink-faint">{t('conversation.aside.thinking')}</p>
      ) : answer.trim() === '' ? (
        <p className="text-sm text-ink-faint">{t('conversation.aside.empty')}</p>
      ) : (
        <>
          <div className="text-sm"><Markdown text={answer} /></div>
          <div className="flex justify-end gap-0.5">
            <IconButton label={t('conversation.aside.copy')} size="sm" onClick={() => copy(answer)}
              className={cx(state === 'failed' && 'text-critical')}>
              {state === 'copied' ? <Check size={13} /> : <Copy size={13} />}
            </IconButton>
            <IconButton label={t('conversation.aside.toComposer')} size="sm" onClick={() => prefillComposer(quoted(t('conversation.aside.quote', { question }), answer))}>
              <Quote size={13} />
            </IconButton>
          </div>
        </>
      )}
    </div>
  )
}

/** The exchange as a Markdown quote the user completes before sending: the agent never saw it. */
function quoted(heading: string, answer: string): string {
  const lines = [...heading.split('\n'), '', ...answer.trim().split('\n')]
  return lines.map((line) => (line ? `> ${line}` : '>')).join('\n')
}
