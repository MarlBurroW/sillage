import { LockKeyhole, Maximize2, Mic, MicOff, Minimize2, RotateCcw, SlidersHorizontal, Square, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ChatState } from '../../lib/chat-fold'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { useMediaQuery } from '../../lib/viewport'
import { useVoiceSetup } from '../../lib/voice/api'
import { voiceEngine, type VoiceSnapshot } from '../../lib/voice/engine'
import { closeVoice, useVoicePresence, type VoiceTarget } from '../../lib/voice/target'
import { useVoiceConversation, useVoiceSettings, useVoiceSnapshot } from '../../lib/voice/use-voice-conversation'
import { QuickPanel } from '../QuickPanel'
import { IconButton, cx } from '../ui'
import { TooltipButton } from '../ui/Tooltip'
import { PocketLock } from './PocketLock'
import { SpeechModelRow, SpokenLanguageRow, TurnRows, VoiceRows } from './VoiceControls'
import { VoiceMark } from './VoiceMark'
import type { MarkMood } from './voice-mark'

type Stage = 'failed' | 'starting' | 'offline' | 'hearing' | 'transcribing' | 'speaking' | 'screen' | 'asking' | 'working' | 'muted' | 'listening'

/** The one thing worth saying about the conversation right now. */
function stageOf(voice: VoiceSnapshot, running: boolean, asking: 'voice' | 'screen' | null): Stage {
  if (voice.phase === 'failed') return 'failed'
  if (voice.phase !== 'on') return 'starting'
  if (voice.offline) return 'offline'
  if (voice.turn !== 'none') return voice.turn === 'open' ? 'hearing' : 'transcribing'
  if (voice.passage !== null) return 'speaking'
  if (asking === 'screen') return 'screen'
  if (asking === 'voice') return 'asking'
  if (running) return 'working'
  return voice.muted ? 'muted' : 'listening'
}

const MOODS: Partial<Record<Stage, MarkMood>> = { failed: 'off', muted: 'off', working: 'work', transcribing: 'work', offline: 'work' }

interface VoiceModeProps {
  target: VoiceTarget
  /** Null for a draft. */
  conversationId: string | null
  /** Its agent is one an administrator added; a draft asks for nothing. */
  added?: boolean
  projectId: string | null
  title: string
  state: ChatState
  loaded: boolean
  running: boolean
  /** What the agent is doing, in the thread's own words. */
  activity: string | null
  send: (text: string, clientMessageId: string) => Promise<void>
  onInterrupt: () => void
}

/**
 * Voice mode over its thread: the whole column, or a strip above the composer when the thread is
 * wanted. Either way the same conversation goes on. Placed in the column's flow,
 * which must be positioned.
 */
export default function VoiceMode({ target, conversationId, added = false, projectId, title, state, loaded, running, activity, send, onInterrupt }: VoiceModeProps) {
  const t = useTranslate()
  const voice = useVoiceSnapshot()
  const [collapsed, setCollapsed] = useState(false)
  const [pocket, setPocket] = useState(false)
  useVoicePresence(target.key)
  useVoiceSettings(useVoiceSetup(projectId))
  const { asking } = useVoiceConversation({ conversationId, added, state, loaded, running, fresh: target.fresh, send })

  // What the agent waits for is in the thread: uncover it.
  useEffect(() => { if (asking === 'screen') setCollapsed(true) }, [asking])

  const stage = stageOf(voice, running, asking)
  const label = stage === 'working' && activity ? activity : t(`voice.state.${stage}` satisfies MessageKey)
  const mood = MOODS[stage] ?? 'rest'

  const mute = (
    <RoundButton label={t(voice.muted ? 'voice.unmute' : 'voice.mute')} pressed={voice.muted} small={collapsed} onClick={() => voiceEngine.setMuted(!voice.muted)}>
      {voice.muted ? <MicOff /> : <Mic />}
    </RoundButton>
  )
  const stop = running ? (
    <RoundButton label={t('composer.interrupt')} small={collapsed} onClick={() => { voiceEngine.hush(); onInterrupt() }}>
      <Square fill="currentColor" className="scale-75" />
    </RoundButton>
  ) : null
  const close = (
    <RoundButton label={t('voice.close')} tone="critical" small={collapsed} onClick={() => closeVoice()}>
      <X />
    </RoundButton>
  )
  const retry = (
    <RoundButton label={t('voice.retry')} small={collapsed} onClick={() => void voiceEngine.start()}>
      <RotateCcw />
    </RoundButton>
  )
  const lock = pocket ? <PocketLock onUnlock={() => setPocket(false)} /> : null

  if (collapsed) {
    return (
      <div className="shrink-0 px-3 pt-2" data-voice="strip">
        <div role="status" aria-label={t('voice.title')} className="surface mx-auto flex sg-conversation-width items-center gap-1 rounded-xl border border-line py-1 pr-1 pl-2 shadow-float">
          <VoiceMark small mood={mood} className="h-7 w-10 shrink-0" />
          <span className={cx('min-w-0 flex-1 truncate px-1 text-sm', voice.error ? 'text-critical' : 'text-ink-soft')}>{voice.error ?? label}</span>
          {voice.phase === 'failed' ? retry : <>{stop}{mute}</>}
          <RoundButton small label={t('voice.expand')} onClick={() => setCollapsed(false)}><Maximize2 /></RoundButton>
          {close}
        </div>
        {lock}
      </div>
    )
  }

  return (
    <Cover label={t('voice.title')} onEscape={() => setCollapsed(true)}>
      <div className="flex shrink-0 items-center gap-1 px-2 py-1">
        <p className="min-w-0 flex-1 truncate px-2 text-sm text-ink-faint">{title}</p>
        <Options />
        <IconButton label={t('voice.collapse')} onClick={() => setCollapsed(true)}><Minimize2 size={18} /></IconButton>
      </div>

      <MarkButton stage={stage} voice={voice} mood={mood} />

      <div className="flex h-[38%] max-h-80 min-h-40 shrink-0 flex-col items-center gap-3 px-6 text-center">
        <p role="status" className="flex min-h-6 max-w-full items-center text-sm text-ink-faint"><span className="truncate">{label}</span></p>
        {voice.error ? <p role="alert" className="max-w-md text-sm text-balance text-critical">{voice.error}</p> : null}
        <Caption voice={voice} />
      </div>

      <div className="flex shrink-0 items-center justify-center gap-4 pt-2 pb-8">
        {voice.phase === 'failed' ? retry : <>
          <span className="hidden pointer-coarse:contents">
            <RoundButton label={t('voice.pocket')} onClick={() => setPocket(true)}><LockKeyhole /></RoundButton>
          </span>
          {mute}
          {stop}
        </>}
        {close}
      </div>
      {lock}
    </Cover>
  )
}

/** The moving logo, and the one thing a tap on it can do at this moment. */
function MarkButton({ stage, voice, mood }: { stage: Stage; voice: VoiceSnapshot; mood: MarkMood }) {
  const t = useTranslate()
  const action =
    stage === 'speaking' ? { label: t('voice.tap.hush'), run: () => voiceEngine.hush() }
    : stage === 'hearing' ? { label: t('voice.tap.answer'), run: () => voiceEngine.answerNow() }
    : voice.muted ? { label: t('voice.unmute'), run: () => voiceEngine.setMuted(false) }
    : null
  return (
    <button
      type="button"
      aria-label={action?.label}
      aria-hidden={!action}
      disabled={!action}
      onClick={action?.run}
      className="relative min-h-0 flex-1 cursor-pointer outline-none focus-visible:outline-2 focus-visible:-outline-offset-8 focus-visible:outline-accent disabled:cursor-default"
    >
      <VoiceMark mood={mood} className="size-full" />
    </button>
  )
}

/** The words of whoever spoke last; the agent's dim once said, and stay for whoever missed them. */
function Caption({ voice }: { voice: VoiceSnapshot }) {
  const text = voice.said || voice.heard
  if (!text) return null
  return (
    <p
      // A new passage fades in; words added to the same turn do not.
      key={voice.said || 'heard'}
      className={cx(
        'line-clamp-5 max-w-xl text-lg leading-snug text-balance transition-colors duration-500 sg-voice-in md:text-xl',
        voice.passage !== null ? 'text-ink' : 'text-ink-soft',
      )}
    >
      {text}
    </p>
  )
}

/** What one adjusts while talking, over the conversation: the next words already follow it. */
function Options() {
  const t = useTranslate()
  const wide = useMediaQuery('(min-width: 48rem)')
  return (
    <QuickPanel
      trigger={<IconButton label={t('voice.options')}><SlidersHorizontal size={18} /></IconButton>}
      title={t('voice.options')}
      wide={wide}
      side="bottom"
      className="w-[min(30rem,calc(100vw-1.5rem))]"
      more={{ label: t('voice.options.all'), hint: t('voice.options.all.hint'), to: '/settings/voix' }}
    >
      <ul data-voice-options className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
        <VoiceRows />
        <SpeechModelRow />
        <SpokenLanguageRow />
        <TurnRows />
      </ul>
    </QuickPanel>
  )
}

/** Covers the thread's column and holds the keyboard, so that keys meant for the mode never type in the composer behind. */
function Cover({ label, onEscape, children }: { label: string; onEscape: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => root.current?.focus(), [])
  return (
    <div
      ref={root}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-voice="cover"
      onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) onEscape() }}
      className="absolute inset-0 z-30 flex flex-col overflow-clip bg-canvas pb-safe outline-none sg-voice-in"
    >
      {children}
    </div>
  )
}

function RoundButton({ label, pressed = false, tone = 'neutral', small = false, onClick, children }: {
  label: string
  pressed?: boolean
  tone?: 'neutral' | 'critical'
  small?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <TooltipButton
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cx(
        'flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        small ? 'size-9 pointer-coarse:size-11 [&_svg]:size-4' : 'size-14 border [&_svg]:size-5',
        pressed ? 'border-transparent bg-ink text-canvas'
          : tone === 'critical' ? cx('text-critical hover:bg-critical/12', !small && 'border-critical/40 bg-critical/8')
          : cx('text-ink-soft hover:bg-surface-high hover:text-ink', !small && 'border-line bg-surface'),
      )}
    >
      {children}
    </TooltipButton>
  )
}
