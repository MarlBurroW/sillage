import { TooltipButton } from '../ui/Tooltip'
import { MoreHorizontal, ChevronRight, FileText, GitFork, GitPullRequest, MessagesSquare } from 'lucide-react'
import { memo, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { conversationPath, isAcpAgent, isAudioType, isPlayableMediaType, parsePullRequestWake, parseSessionMessage, type ContentBlock, type SessionMessageEnvelope } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { formatBytes } from '../../lib/format'
import { RemoteMessageFiles } from '../machines/RemoteAttachments'
import { renderableBlocks, type MessageItem } from '../../lib/chat-fold'
import type { MessageResources } from '../../lib/markdown'
import { MessageMenuContext, useHeldMessage, type HeldMessage } from '../../lib/message-menu'
import { AgentMessageContext } from '../../lib/mockups'
import { isOutgoing } from '../../lib/outbox'
import { formatDateTime, formatMoment } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { sessionHref, useSessionReferences } from '../../lib/session-references'
import { useLinkedThread } from '../../lib/thread-host'
import { usePlainThread } from '../../lib/plain-thread'
import { thinkingDisplay as thinkingDisplayPreference, thinkingDuration, type ThinkingDisplay } from '../../lib/thinking-display'
import { Tooltip, cx } from '../ui'
import { Hint } from '../ui/InfoHint'
import { CopyButton } from './CopyButton'
import { ImageGallery } from './ImageGallery'
import { Markdown } from './Markdown'
import { OutgoingFooter } from './OutgoingFooter'
import { StepLine, StepTime, ThreadRule } from './StepLine'

/**
 * What stands under a message on a larger screen: when, then what can be done with it. The answer a
 * turn ended on and what the user wrote have it in the page, in a line of 16 px; what the agent wrote on
 * its way there shows it under the pointer, over the gap below, and takes no room for it.
 */
function MessageMeta({ held: { text, ts, summarized, onFork }, label, align = 'start' }: {
  held: HeldMessage
  label: string
  align?: 'start' | 'end'
}) {
  const t = useTranslate()
  return (
    <div className="sg-message-footer thread-meta" data-align={align}>
      <Tooltip label={formatDateTime(ts)}><time dateTime={new Date(ts).toISOString()}>{formatMoment(ts)}</time></Tooltip>
      {summarized ? (
        <Hint label={t('message.summarized')} content={t('message.summarized.hint')}>
          <button type="button" className="thread-act" data-shown="">{t('message.summarized')}</button>
        </Hint>
      ) : null}
      <CopyButton text={text} label={label} meta />
      {onFork ? (
        <Tooltip label={t('message.fork.title')}>
          <button type="button" onClick={onFork} className="thread-act"><GitFork size={12} aria-hidden="true" />{t('message.fork.action')}</button>
        </Tooltip>
      ) : null}
    </div>
  )
}

/**
 * What a phone shows of a message's actions. The last answer has its time and a copy button; the
 * others a « … » that opens the menu a held finger opens too; one still being written, nothing.
 */
export type PhoneActions = 'full' | 'more' | 'none'

function PhoneMessageActions({ held, actions, copyLabel }: { held: HeldMessage; actions: PhoneActions; copyLabel: string }) {
  const t = useTranslate()
  const open = useContext(MessageMenuContext)
  if (actions === 'none') return null
  if (actions === 'full') {
    return (
      <div className="sg-message-footer -mt-1.5 flex h-9 items-center type-13 text-ink-faint" data-last-answer>
        <time dateTime={new Date(held.ts).toISOString()}>{formatMoment(held.ts)}</time>
        {held.summarized ? <Hint label={t('message.summarized')} content={t('message.summarized.hint')}>
          <button type="button" className="hit ml-1">· {t('message.summarized')}</button>
        </Hint> : null}
        <CopyButton text={held.text} label={copyLabel} bare />
      </div>
    )
  }
  return (
    <TooltipButton type="button" aria-haspopup="menu" aria-label={t('concentration.actions')} title={t('concentration.actions')}
      className="sg-message-reveal flex size-11 shrink-0 items-center justify-center text-ink-faint"
      onClick={(event) => open?.(held, event.currentTarget.getBoundingClientRect())}><MoreHorizontal size={16} /></TooltipButton>
  )
}

/**
 * Memoize: only the last message changes per delta batch. Otherwise 200-message threads redraw
 * entirely sixteen times per second. The fold replaces changed objects, making reference
 * comparisons exact.
 */
export const MessageBubble = memo(function MessageBubble({
  message,
  thinkingNow = false,
  onFork,
  reveal = false,
  actions = 'none',
}: {
  message: MessageItem
  thinkingNow?: boolean
  /** Absent in read-only or nonforkable conversations. */
  onFork?: (message: MessageItem) => void
  /** Thread search is open: folded reasoning opens so matches inside are found. */
  reveal?: boolean
  /** For an answer. A larger screen has two forms only: in the page, or under the pointer (`MessageMeta`). */
  actions?: PhoneActions
}) {
  const t = useTranslate()
  const phone = useContext(MessageMenuContext) !== null
  const chosenDisplay = thinkingDisplayPreference.use()
  // A plain thread (the welcome conversation) keeps the reasoning out, whatever the setting.
  const thinkingDisplay: ThinkingDisplay = usePlainThread() ? 'hidden' : chosenDisplay
  const blocks = renderableBlocks(message.blocks)
  const thinking = blocks
    .filter((block) => block.type === 'thinking')
    .map((block) => block.text)
    .join('\n\n')
  const text = blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n\n')
  // What left with a user message beyond its text, tinted like the composer showed it.
  const resources = useMemo(() => messageResources(message.blocks), [message.blocks])
  // Images and HTML mockups switch from the live file to the copy taken on completion.
  const writing = !text
  const agentMessage = useMemo(() => ({ id: message.id, writing }), [message.id, writing])
  const images = blocks.filter((block) => block.type === 'image')
  const files = blocks.filter((block) => block.type === 'file')

  // A whitespace delta before the first words must not open an empty Markdown area.
  const liveThinking = message.streamingThinking.trim() ? message.streamingThinking : ''
  const liveText = message.streamingText
  // Final text takes precedence over streaming buffers cleared on completion. Copy the same text to clipboard.
  const shown = text || liveText
  // Hidden reasoning leaves no trace in the thread: the activity line already says the agent thinks.
  const reasoning = thinkingDisplay === 'hidden' ? '' : thinking || liveThinking
  // Reasoning that has started without text yet (Codex sends it whole at the end) still shows its line.
  const reasoningShown = thinkingDisplay !== 'hidden' && (!!reasoning || !!message.thinkingPending)

  const heldMessage: HeldMessage = {
    text: shown, ts: message.ts, summarized: blocks.some((block) => block.type === 'text' && block.summarized),
    onFork: onFork ? () => onFork(message) : undefined,
  }
  const held = useHeldMessage(heldMessage)
  const linked = useLinkedThread()

  const hasAttachments = images.length > 0 || files.length > 0
  if (!shown && !reasoningShown && !hasAttachments) return null

  // Other-session messages use the CLI's user-message channel; specialized rendering prevents
  // mistaking them for typed instructions.
  const peer = !linked && message.role === 'user' && text ? parseSessionMessage(text) : null
  if (peer) {
    return (
      <PeerMessage
        envelope={peer}
        ts={message.ts}
        onFork={onFork ? () => onFork(message) : undefined}
      />
    )
  }

  if (message.role === 'user') {
    const wake = !linked && !hasAttachments && parsePullRequestWake(text)
    if (wake) {
      if (!phone) return <WakeLine wake={wake} text={text} held={heldMessage} />
      return <div className="group flex flex-col gap-1">
        <div {...held} className="sg-bubble border-l-2 border-accent bg-accent-wash px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <GitPullRequest size={15} className="text-accent" />{t('pr.history.woke')}
            <a className="min-w-0 truncate text-accent hover:underline" href={wake.url} target="_blank" rel="noreferrer">
              {wake.url.split('/').slice(3, 5).join('/')}#{wake.url.split('/')[6]}
            </a>
          </div>
          <div className="mt-1 text-ink-soft">{wake.events.map((event) => t(`pr.event.${event}`)).join(' · ')}</div>
          <details className="mt-1 text-xs text-ink-faint">
            <summary className="cursor-pointer hover:text-ink">{t('pr.prompt')}</summary>
            <pre className="mt-2 text-ink-soft whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
          </details>
        </div>
      </div>
    }
    const sending = isOutgoing(message)
    const bubble = (
      <div {...(shown ? held : null)} className="sg-bubble sg-user-bubble flex min-w-0 max-w-[85%] flex-col gap-2 rounded-lg rounded-br-sm border px-3.5 py-2.5 shadow-card">
        {shown ? <Markdown text={shown} resources={resources} /> : null}
        <Attachments images={images} files={files} />
      </div>
    )
    return (
      <div className="group flex flex-col items-end gap-0.5 roomy:gap-2">
        {phone ? <div className="flex w-full items-end justify-end">
          {shown && !sending ? <PhoneMessageActions held={heldMessage} actions="more" copyLabel={t('message.copy.user')} /> : null}
          {bubble}
        </div> : bubble}
        {sending ? <OutgoingFooter id={message.id} /> : shown && !phone ? <MessageMeta held={heldMessage} label={t('message.copy.user')} align="end" /> : null}
      </div>
    )
  }

  return (
    <div className={cx('group flex flex-col gap-2 roomy:gap-3', !phone && 'relative')}>
      {reasoningShown ? (
        <ThinkingBlock
          text={reasoning}
          live={thinkingNow}
          display={thinkingDisplay}
          reveal={reveal}
          durationMs={message.thinkingEndedAt === undefined ? null : message.thinkingEndedAt - message.ts}
        />
      ) : null}
      <Attachments images={images} files={files} />
      {shown ? (
        <>
          {/*
           * sg-bubble targets turn/search highlights. Agent replies have no bubble, so their
           * content serves as the target.
           */}
          <div {...held} className="sg-bubble min-w-0 rounded-lg">
            <AgentMessageContext.Provider value={agentMessage}>
              <Markdown text={shown} />
            </AgentMessageContext.Provider>
          </div>
          {phone ? <PhoneMessageActions held={heldMessage} actions={actions} copyLabel={t('message.copy.agent')} />
            : <MessageMeta held={heldMessage} label={t('message.copy.agent')} />}
        </>
      ) : null}
    </div>
  )
})

/** What woke the agent, across the thread: nobody wrote it here. The words it was given open under it. */
function WakeLine({ wake, text, held }: { wake: NonNullable<ReturnType<typeof parsePullRequestWake>>; text: string; held: HeldMessage }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const parts = wake.url.split('/')
  return (
    <div className="group flex flex-col gap-2">
      <ThreadRule icon={<GitPullRequest size={14} aria-hidden="true" className="shrink-0" />} data-pr-wake="">
        {t('pr.history.woke')}{', '}
        <a href={wake.url} target="_blank" rel="noreferrer" className="rounded-xs text-accent hover:underline">{parts.slice(3, 5).join('/')}#{parts[6]}</a>
        {', '}{wake.events.map((event) => t(`pr.event.${event}`)).join(', ')}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="ml-3 rounded-xs underline underline-offset-3 hover:text-ink">{t('pr.prompt')}</button>
      </ThreadRule>
      {open ? <>
        <pre className="text-xs text-ink-soft whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
        <MessageMeta held={held} label={t('message.copy.user')} />
      </> : null}
    </div>
  )
}

const PEER_LABELS = {
  message: 'message.peer.from',
  broadcast: 'message.peer.broadcast',
  done: 'message.peer.done',
  launch: 'message.peer.launch',
} as const

/**
 * Message from another project session. Left-aligned rather than user-right because it is not the
 * user's speech, with dashed border distinguishing agent replies. Heading links to the sender; omit
 * the model-facing note after the envelope.
 */
function PeerMessage({
  envelope,
  ts,
  onFork,
}: {
  envelope: SessionMessageEnvelope
  ts: number
  onFork?: () => void
}) {
  const t = useTranslate()
  const { projectId } = useParams()
  // A sender from another project (cross-project sessions) lives under that project's route.
  const { sessions } = useSessionReferences(null)
  const known = sessions.get(envelope.from)
  const phone = useContext(MessageMenuContext) !== null
  const heldMessage: HeldMessage = { text: envelope.body, ts, onFork }
  const held = useHeldMessage(heldMessage)
  const href = known ? sessionHref(known) : projectId && !envelope.project ? conversationPath({ projectId, id: envelope.from }) : null
  const sender = envelope.title || envelope.from

  return (
    <div className={cx('group flex', phone ? 'items-end' : 'flex-col items-start gap-2')} data-peer="">
      <div {...held} className="sg-bubble flex min-w-0 max-w-[85%] flex-col gap-2 rounded-lg rounded-bl-sm border border-dashed border-accent/50 bg-accent-wash/40 px-3.5 py-2.5 roomy:gap-1 roomy:border-solid roomy:border-line roomy:bg-surface">
        {/* Wraps so another project's name moves to its own line rather than being cut on phones. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-soft">
          <MessagesSquare size={13} className="shrink-0 text-accent roomy:size-3.5" />
          <span className="shrink-0">{t(PEER_LABELS[envelope.kind])}</span>
          {href ? (
            <Link
              to={href}
              title={t('message.peer.open')}
              className="min-w-0 truncate font-medium text-ink hover:text-accent hover:underline"
            >
              {sender}
            </Link>
          ) : (
            <span className="min-w-0 truncate font-medium text-ink">{sender}</span>
          )}
          {envelope.project ? <span className="min-w-0 max-w-full truncate text-ink-faint">· {t('message.peer.project', { project: envelope.project })}</span> : null}
          {/* A built-in CLI by its value, always short; an added agent by its name, which can be long. */}
          {isAcpAgent(envelope.agent) ? <span className="min-w-0 truncate text-ink-faint">· {agentLabel(envelope.agent)}</span>
            : envelope.agent ? <span className="shrink-0 text-ink-faint">· {envelope.agent}</span> : null}
        </div>
        <Markdown text={envelope.body} />
      </div>
      {phone ? <PhoneMessageActions held={heldMessage} actions="more" copyLabel={t('message.copy.peer')} /> : <MessageMeta held={heldMessage} label={t('message.copy.peer')} />}
    </div>
  )
}

/** Message attachments: display images, play audio and video, link the rest, omitting agent-facing disk paths. */
function Attachments({
  images,
  files,
}: {
  images: Extract<ContentBlock, { type: 'image' }>[]
  files: Extract<ContentBlock, { type: 'file' }>[]
}) {
  const t = useTranslate()
  const linked = useLinkedThread()
  if (linked) return <RemoteMessageFiles files={files} />
  if (images.length === 0 && files.length === 0) return null

  return (
    <div className="flex flex-col gap-2">
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <ImageGallery maxHeight={224} images={images.map((image) => ({ src: image.url, width: image.width, height: image.height, alt: t('message.attachment.alt') }))} className="max-h-56 rounded-md border border-line object-contain" />
        </div>
      ) : null}

      {files.map((file) => (
        <div key={file.url} className="flex flex-col gap-1">
          {isPlayableMediaType(file.mimeType) ? (
            isAudioType(file.mimeType)
              ? <audio controls preload="metadata" src={file.url} className="w-full max-w-xl" title={file.name} />
              : <video controls preload="metadata" src={file.url} className="max-h-80 max-w-full rounded-md bg-black" title={file.name} />
          ) : null}
          <a
            href={file.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cx(
              'flex items-center gap-2 rounded-md border border-line bg-surface-high',
              'px-2.5 py-1.5 text-xs text-ink-soft transition-colors hover:text-ink',
            )}
          >
            <FileText size={14} className="shrink-0 text-ink-faint" />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <span className="shrink-0 text-ink-faint">{formatBytes(file.sizeBytes)}</span>
          </a>
        </div>
      ))}
    </div>
  )
}

/**
 * The agent's reasoning, set apart from tool calls: tools are actions shown as rows or cards,
 * reasoning is prose, so it gets no frame, only a left rule and the agent's own words. In the
 * live display it unfolds as the words arrive and folds on the first reply or call, unless the
 * reader chose; folded, it stays one line with its duration until clicked, without a preview,
 * since its text is what that reader keeps out of sight. Running state belongs to turn activity,
 * which remains visible after reasoning completes.
 */
function ThinkingBlock({ text, live, display, reveal, durationMs }: {
  text: string
  live: boolean
  display: Exclude<ThinkingDisplay, 'hidden'>
  reveal: boolean
  /** From the reasoning's start to its end, null while it runs or when the log cannot tell. */
  durationMs: number | null
}) {
  // null follows the display; a click pins the reader's choice for this message.
  const [chosen, setChosen] = useState<boolean | null>(null)
  // Opening the search unfolds every block once so its matches are found, but the reader's later
  // clicks still win: forcing `reveal` over them left every block stuck open while search stayed up.
  const [revealed, setRevealed] = useState(reveal)
  if (reveal !== revealed) {
    setRevealed(reveal)
    if (reveal) setChosen(null)
  }
  // Nothing to unfold before the first words: the pulsing label alone says reasoning is under way.
  const follow = display === 'live' && live && !reveal && chosen === null
  const open = !!text && (chosen ?? (reveal || follow))
  const className = cx('sg-thinking', live && 'sg-thinking-live', follow && 'sg-thinking-follow',
    live && !open && durationMs === null && 'sg-thinking-pending')
  const t = useTranslate()
  const preview = display === 'live' ? thinkingPreview(text) : ''
  const duration = durationMs === null ? null : thinkingDuration(durationMs)
  const body = useRef<HTMLDivElement>(null)
  const [clipped, setClipped] = useState(false)
  const phone = useContext(MessageMenuContext) !== null
  // Fade the top only once early lines are actually cut off, or short reasoning looks dimmed.
  useLayoutEffect(() => {
    const node = body.current
    setClipped(!!node && follow && node.scrollHeight > node.clientHeight)
  }, [text, follow, open])

  if (!phone) return (
    <StepLine name={t('message.thinking.label')} detail={open ? null : preview} end={duration ? <StepTime>{duration}</StepTime> : null}
      open={open} onToggle={text ? () => setChosen(!open) : undefined}
      className={className}>
      <div ref={body} className={cx('sg-thinking-body', clipped && 'sg-thinking-clipped')}><Markdown text={text} /></div>
    </StepLine>
  )
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setChosen(!open)}
        disabled={!text}
        aria-expanded={text ? open : undefined}
        className="sg-thinking-heading"
      >
        <span className="sg-thinking-label">{t('message.thinking.label')}</span>
        {duration ? <span className="sg-thinking-duration">{duration}</span> : null}
        {!open && preview ? <span className="sg-thinking-preview">{preview}</span> : null}
        {text ? <ChevronRight size={12} className={cx('shrink-0 transition-transform', open && 'rotate-90')} /> : null}
      </button>
      {open ? (
        <div ref={body} className={cx('sg-thinking-body', clipped && 'sg-thinking-clipped')}>
          <Markdown text={text} />
        </div>
      ) : null}
    </div>
  )
}

/** First line without its Markdown emphasis: Codex summaries open with a bold title. */
function thinkingPreview(text: string): string {
  const line = text.split('\n').find((value) => value.trim()) ?? ''
  return line.replace(/^#+\s*/, '').replace(/\*\*|__|`/g, '').trim()
}

function messageResources(blocks: MessageItem['blocks']): MessageResources | undefined {
  const texts = blocks.flatMap((block) => block.type === 'text' ? [block] : [])
  const mentions = texts.flatMap((block) => block.mentions ?? [])
  const skills = texts.flatMap((block) => block.skills ?? [])
  const command = texts[0]?.command ?? null
  return mentions.length || skills.length || command ? { mentions, skills, command } : undefined
}

