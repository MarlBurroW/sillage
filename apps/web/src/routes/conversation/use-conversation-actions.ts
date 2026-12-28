import { useCallback, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { conversationPath, type AttachmentDto } from '@sillage/protocol'
import type { MessageItem } from '../../lib/chat-fold'
import {
  bumpConversationLocally,
  compactConversation,
  forkConversation,
  sendMessage,
  steerConversation,
} from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { outgoing, post, type OutgoingMessage } from '../../lib/outbox'
import { recordPerformance } from '../../lib/performance-diagnostics'
import { queryKeys } from '../../lib/query-keys'
import type { ChatStream } from '../../lib/use-chat-stream'

type Submit = (text: string, attachmentIds: string[], mentions: string[], skills: string[], clientMessageId: string, voice?: boolean, attachments?: AttachmentDto[]) => Promise<void>
type SendNow = (text: string, clientMessageId: string, voice?: boolean) => Promise<void>

/**
 * The conversation's one-off actions: fork, compaction, sending, steering and composer commands.
 *
 * The page only offers them once the conversation has loaded: the guards on `conversationId`
 * never reject a real call, they replace the page's early return the hook cannot follow.
 */
export function useConversationActions({
  conversationId,
  projectId,
  stream,
  knownSeq,
  flushConfig,
}: {
  conversationId: string | undefined
  projectId: string | null | undefined
  stream: ChatStream
  knownSeq: number
  flushConfig: () => Promise<unknown>
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [forking, setForking] = useState(false)
  /** Message offered for forking: too uncommon an action to trigger directly. */
  const [forkTarget, setForkTarget] = useState<MessageItem | null>(null)
  /** Failure of a one-off conversation action: fork or compaction. */
  const [actionError, setActionError] = useState<string | null>(null)
  const [compacting, setCompacting] = useState(false)

  /**
   * Fork the conversation just before a message.
   *
   * Cut at `seq - 1`: retain everything before it and return the cut message to the composer
   * for rephrasing. That is the purpose of a fork; keeping it in history would defeat it.
   *
   * Stable across renders: passed directly to user bubbles, a recreated function breaks
   * memoization and redraws the whole thread on every scroll. Search highlights, which retain
   * ranges on those text nodes, were lost in the process.
   */
  const fork = useCallback(
    async (message: MessageItem) => {
      if (!conversationId) return

      setForkTarget(null)
      setForking(true)
      setActionError(null)
      try {
        const branch = await forkConversation(conversationId, message.seq - 1)
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
        const draft = message.blocks
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n\n')
        navigate(conversationPath(branch), { state: { draft } })
      } catch (err) {
        setActionError(err instanceof Error ? err.message : t('conversation.fork.error'))
      } finally {
        setForking(false)
      }
    },
    [conversationId, navigate, queryClient, t],
  )

  const compact = useCallback(async () => {
    if (!conversationId) return
    setCompacting(true)
    setActionError(null)
    try {
      await compactConversation(conversationId)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('conversation.compact.error'))
    } finally {
      setCompacting(false)
    }
  }, [conversationId, t])

  /**
   * Commands Sillage executes itself, launched from the composer.
   *
   * Errors return to the input, restoring the command verbatim, rather than the page banner:
   * the action starts in the input and is retried there.
   *
   * This and those below are stable for the same reason as `fork`: the composer is memoized,
   * and a new function on each render would redraw it with every beat of a streamed reply. Each
   * reads only its dependencies, so the latest conversation and settings writer always answer.
   */
  const runCommand = useCallback(async (name: string) => {
    if (!conversationId) return
    await flushConfig()
    if (name === 'compact') await compactConversation(conversationId)
  }, [conversationId, flushConfig])

  /** Sent and awaited: speech and a prepared first message, whose caller answers for a failure. */
  const sendNow = useCallback<SendNow>(async (text, clientMessageId, voice) => {
    if (!conversationId) return
    await flushConfig()
    await sendMessage(conversationId, clientMessageId, text, [], [], [], voice)
    bumpConversationLocally(queryClient, conversationId)
  }, [conversationId, flushConfig, queryClient])

  const steerNow = useCallback<SendNow>(async (text, clientMessageId, voice) => {
    if (!conversationId) return
    await flushConfig()
    await steerConversation(conversationId, clientMessageId, text, [], [], [], voice)
    bumpConversationLocally(queryClient, conversationId)
  }, [conversationId, flushConfig, queryClient])

  /** What was on screen when a message was written, read by callbacks the composer keeps. */
  const written = useRef({ stream, knownSeq })
  written.current = { stream, knownSeq }
  /**
   * From the composer: the message is in the thread before anything is asked of the network, and
   * the field is free again. What becomes of it is told on the message itself (`lib/outbox`).
   */
  const write = useCallback((kind: OutgoingMessage['kind'], ...[text, , mentions, skills, id, , attachments = []]: Parameters<Submit>) => {
    if (!conversationId || projectId === undefined) return
    // Even before history loads, an earlier message with the same words cannot be this one.
    const { stream: { state, status }, knownSeq: after } = written.current
    // A steer belongs to this turn even while the CLI is acknowledging it. Only a regular
    // send waits for the next turn, including one behind another message still on its way.
    const queued = kind === 'send' && (state.turnRunning || status === 'running' || status === 'awaiting_input'
      || outgoing(conversationId).some((row) => row.state !== 'failed'))
    // Desktop diagnostics split a slow send between settings and delivery: Windows reports of
    // seconds after Enter could not be located without it.
    const started = performance.now()
    let configMs = 0
    post(conversationId, {
      id, kind, text, attachments, mentions, skills, after,
      place: queued ? 'queue' : 'thread',
    }, {
      before: () => flushConfig().finally(() => { configMs = performance.now() - started }),
      sent: () => {
        bumpConversationLocally(queryClient, conversationId)
        recordPerformance('send', { configMs, postMs: performance.now() - started - configMs })
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.ofProject(projectId) })
      },
    })
  }, [conversationId, projectId, flushConfig, queryClient])

  const send = useCallback<Submit>(async (...message) => write('send', ...message), [write])
  const steer = useCallback<Submit>(async (...message) => write('steer', ...message), [write])

  return {
    forking,
    forkTarget,
    setForkTarget,
    actionError,
    compacting,
    fork,
    compact,
    runCommand,
    send,
    steer,
    sendNow,
    steerNow,
  }
}
