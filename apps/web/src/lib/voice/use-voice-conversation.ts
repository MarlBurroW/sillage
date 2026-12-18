import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { ChatItem, ChatState, MessageItem, PermissionItem, QuestionItem, ToolItem } from '../chat-fold'
import { answerQuestion, decidePermission, interruptConversation } from '../conversations'
import { useTranslate } from '../i18n'
import { toolSummary } from '../tool-presentation'
import { useSpokenLanguage } from '../user-settings'
import { uuidv4 } from '../uuid'
import { spokenConsent, spokenOption, voiceCommand } from './answers'
import type { VoiceSetup } from './api'
import { voiceEngine, type VoiceSnapshot } from './engine'
import { PHRASES } from './phrases'
import { spokenPassages } from './spoken-text'
import { closeVoice } from './target'

/** The agent has been silent this long while working: a quiet sound says it still is. */
const WORKING_CUE_MS = 14_000
/** Longest part of a command or an address read before a yes or no. */
const MAX_SUBJECT = 160

export function useVoiceSnapshot(): VoiceSnapshot {
  return useSyncExternalStore(voiceEngine.subscribe, voiceEngine.getSnapshot, voiceEngine.getSnapshot)
}

/** Keeps the engine on the current settings, changes made during the conversation included. */
export function useVoiceSettings(setup: VoiceSetup): void {
  useEffect(() => voiceEngine.configure(setup), [setup])
}

/** What each part of a thread reads aloud: one entry per text block, so a block that ends never moves the next one. */
export function textParts(message: MessageItem): { key: string; text: string; complete: boolean }[] {
  const texts = message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
  const parts = texts.map((text, index) => ({ key: `${message.id}:${index}`, text, complete: true }))
  if (message.streamingText) parts.push({ key: `${message.id}:${texts.length}`, text: message.streamingText, complete: false })
  return parts
}

type Request = PermissionItem | QuestionItem

/** A request the agent is waiting on and that a few spoken words can settle. */
function pendingRequest(items: ChatItem[]): Request | null {
  const item = items.findLast((entry) => (entry.kind === 'permission' || entry.kind === 'question') && entry.status === 'pending') as Request | undefined
  return item ?? null
}

/** One that needs the screen: a form, a plan, an install, a secret. */
function needsScreen(items: ChatItem[]): string | null {
  const item = items.findLast((entry) => {
    switch (entry.kind) {
      case 'plan':
      case 'elicitation':
      case 'mcp_install':
      case 'skill_install':
      case 'browser_signin':
      case 'git_access':
      case 'welcome_card':
      case 'feature_proposal':
        return entry.status === 'pending'
      case 'question':
        return entry.status === 'pending' && entry.questions.some((question) => question.secret)
      default:
        return false
    }
  })
  return item?.id ?? null
}

/**
 * Ties the voice engine to a conversation: reads its replies as they stream, says what it asks,
 * and sends back what the person answers.
 */
export function useVoiceConversation({ conversationId, state, loaded, running, fresh, send }: {
  /** Null for a draft: its first words create it. */
  conversationId: string | null
  state: ChatState
  /** The thread is complete up to now: what it holds is not news. */
  loaded: boolean
  running: boolean
  /** Read the thread from its start rather than from where it stands. */
  fresh: boolean
  /** Sends a spoken message, into the current turn when there is one. Called again with the same id when the network drops. */
  send: (text: string, clientMessageId: string) => Promise<void>
}): { asking: 'voice' | 'screen' | null } {
  const t = useTranslate()
  const language = useSpokenLanguage()
  const phrases = PHRASES[language]
  const { passage, hearing } = useVoiceSnapshot()
  /** Passages already read, per text block. */
  const read = useRef(new Map<string, number>())
  const finished = useRef(new Set<string>())
  const opened = useRef(false)
  const asked = useRef(new Set<string>())
  /** Where a question with several parts stands. */
  const answers = useRef<{ id: string; given: Record<string, string[]> }>({ id: '', given: {} })
  /** What was asked last, and whether it was heard: words said before that cannot answer it. */
  const question = useRef({ text: '', heard: false })
  const { items } = state

  useEffect(() => {
    if (!loaded && !fresh) return
    const first = !opened.current
    opened.current = true
    // Back to the person's last message: what came before it is settled, read or dropped.
    const replies: MessageItem[] = []
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]!
      if (item.kind !== 'message' || item.parentToolCallId !== null) continue
      if (item.role === 'user') break
      replies.unshift(item)
    }
    for (const reply of replies) {
      for (const { key, text, complete } of textParts(reply)) {
        if (finished.current.has(key)) continue
        if (complete) finished.current.add(key)
        const passages = spokenPassages(text, complete, phrases)
        const done = read.current.get(key) ?? 0
        read.current.set(key, Math.max(done, passages.length))
        // What was on screen before the mode opened has been seen.
        if (!first || fresh) voiceEngine.say(passages.slice(done))
      }
    }
  }, [items, phrases, fresh, loaded])

  const ask = useCallback((request: Request) => {
    // One passage: the whole question stays on screen while it waits.
    const say = (...lines: string[]) => {
      const text = spokenPassages(lines.join('\n'), true, phrases).join(' ')
      question.current = { text, heard: false }
      // On its own: an answer only counts once the question is being heard, not the sentences before it.
      voiceEngine.say([text], true)
    }
    if (request.kind === 'permission') {
      const title = request.title ?? phrases.permission(request.toolName)
      // Consent by voice needs to hear what it is for, cut where nobody would follow any more.
      const subject = request.description ?? toolSummary({ name: request.toolName, input: request.input } as ToolItem)?.text ?? ''
      const told = title.includes(subject) ? '' : subject.slice(0, MAX_SUBJECT)
      say(title, told, told.length < subject.length && told ? phrases.cut : '', phrases.yesNo)
      return
    }
    if (answers.current.id !== request.id) answers.current = { id: request.id, given: {} }
    const next = request.questions.find((entry) => !(entry.id in answers.current.given))
    if (next) say(next.question, ...next.options.map((option, index) => `${index + 1}: ${option.label}.`))
  }, [phrases])

  useEffect(() => {
    if (passage !== null && passage === question.current.text) question.current.heard = true
  }, [passage])

  const request = pendingRequest(items)
  const screen = needsScreen(items)
  useEffect(() => {
    if (screen && !asked.current.has(screen)) {
      asked.current.add(screen)
      voiceEngine.say([phrases.screen])
    } else if (request && request.id !== screen && !asked.current.has(request.id)) {
      asked.current.add(request.id)
      ask(request)
    }
  }, [request, screen, ask, phrases])

  // The engine keeps one handler: it must see the request and the turn as they are when words arrive.
  const live = useRef({ request, screen, running, send, ask, language })
  live.current = { request, screen, running, send, ask, language }
  useEffect(() => {
    voiceEngine.onTurn = (text) => {
      const { request: current, screen: blocked, running: busy, ask: repeat, language: spoken } = live.current
      const failed = (err: unknown) => {
        voiceEngine.cue('failed')
        voiceEngine.report(err instanceof Error ? err.message : t('voice.error.send'))
      }

      const message = () => {
        voiceEngine.cue('sent')
        const id = uuidv4()
        voiceEngine.retry(() => live.current.send(text, id)).catch(failed)
      }

      const command = voiceCommand(text, spoken)
      if (command === 'close') return closeVoice()
      if (command) {
        // The voice already stopped when these words were heard.
        if (command === 'stop' && busy && conversationId) interruptConversation(conversationId).catch(failed)
        return
      }

      if (conversationId && current && current.id !== blocked) {
        if (!question.current.heard) {
          // A « oui » to something else must not allow what nobody heard yet: these words dropped the
          // question, so it is asked again.
          if (current.kind === 'question' || spokenConsent(text, spoken) === null) message()
          repeat(current)
          return
        }
        if (current.kind === 'permission') {
          const granted = spokenConsent(text, spoken)
          if (granted === null) {
            voiceEngine.say([PHRASES[spoken].unclear])
            return
          }
          voiceEngine.cue('sent')
          decidePermission(conversationId, current.id, granted ? 'allowed' : 'denied', 'once').catch(failed)
          return
        }
        const answered = current.questions.find((entry) => !(entry.id in answers.current.given))
        if (answered) {
          answers.current.given[answered.id] = [spokenOption(text, answered.options.map((option) => option.label), spoken) ?? text]
          if (current.questions.some((entry) => !(entry.id in answers.current.given))) {
            repeat(current)
            return
          }
          voiceEngine.cue('sent')
          answerQuestion(conversationId, current.id, 'answered', answers.current.given).catch(failed)
          return
        }
      }

      message()
    }
    return () => { voiceEngine.onTurn = () => {} }
  }, [conversationId, t])

  // Sounds for what the screen would tell: still working, then your turn.
  const silent = running && passage === null && !hearing && !request
  useEffect(() => {
    if (!silent) return
    const timer = setInterval(() => voiceEngine.cue('working'), WORKING_CUE_MS)
    return () => clearInterval(timer)
  }, [silent])
  const waiting = !running && passage === null
  const worked = useRef(false)
  useEffect(() => {
    if (running || passage !== null) worked.current = true
    else if (worked.current && waiting) {
      // A short wait: the last passage may still be on its way when the turn ends.
      const timer = setTimeout(() => {
        if (voiceEngine.speaking) return
        worked.current = false
        voiceEngine.cue('ready')
      }, 400)
      return () => clearTimeout(timer)
    }
  }, [running, passage, waiting])

  return { asking: screen ? 'screen' : request ? 'voice' : null }
}
