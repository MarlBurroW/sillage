import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type {
  AgentConfig,
  ElicitationAction,
  ElicitationValue,
  ConversationDto,
  HandoffDto,
  JournalPageDto,
  SideExchange,
  SideQuestionAnswerDto,
  ThreadGoalBody,
  ThreadGoalDto,
  SillageEvent,
} from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'
import { setUnreadable } from './unreadable'

/** All visible conversations for the sidebar. One query rather than one per project. */
export function useAllConversations(enabled = true) {
  return useQuery({
    queryKey: queryKeys.conversations.visible(),
    enabled,
    queryFn: ({ signal }) => api.list<ConversationDto>('/api/conversations', (count) => setUnreadable('conversations', count), signal),
    staleTime: 10_000,
  })
}

/**
 * Manual order within a project. Apply it locally before the server replies: waiting for a network
 * round trip makes drag-and-drop visibly laggy.
 */
export function useReorderConversations(projectId: string | null) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (ids: string[]) =>
      api.post<{ ok: true }>(projectId ? `/api/projects/${projectId}/conversations/order` : '/api/discussions/order', { ids }),

    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.conversations.visible() })
      const previous = queryClient.getQueryData<ConversationDto[]>(queryKeys.conversations.visible())
      if (!previous) return { previous }
      queryClient.setQueryData(queryKeys.conversations.visible(), reorderConversations(previous, ids))
      return { previous }
    },

    onError: (_error, _ids, context) => {
      // Server rejection: restore the order known by the server.
      if (context?.previous) queryClient.setQueryData(queryKeys.conversations.visible(), context.previous)
    },

    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() }),
  })
}

/**
 * The list with `ids` in this order and everything else in place: the reordered conversations go
 * back into the slots they occupied. Slots must belong to the reordered ids only; using every slot
 * of the project shifted the active rows into the slots of archived and scheduled ones, which
 * duplicated ids in the list until the refetch and broke dnd-kit's registrations for later drags.
 */
export function reorderConversations(list: ConversationDto[], ids: string[]): ConversationDto[] {
  const byId = new Map(list.map((entry) => [entry.id, entry]))
  const reordered = ids.map((id) => byId.get(id)).filter((entry) => entry !== undefined)
  const moved = new Set(ids)
  const slots = list.flatMap((entry, index) => (moved.has(entry.id) ? [index] : []))

  const next = [...list]
  slots.forEach((slot, index) => {
    const entry = reordered[index]
    if (entry) next[slot] = entry
  })
  return next
}

/**
 * Mirror of the server rule that moves a conversation to the top of its project when its user
 * writes in it. Applied locally right away so the sender's sidebar does not wait for the list
 * refetch; the server's order replaces it on the next read. Pinned rows keep their own block.
 */
export function bumpConversationLocally(queryClient: QueryClient, conversationId: string) {
  const previous = queryClient.getQueryData<ConversationDto[]>(queryKeys.conversations.visible())
  const index = previous?.findIndex((entry) => entry.id === conversationId) ?? -1
  if (!previous || index < 0) return
  const moved = previous[index]!
  const first = previous.findIndex(
    (entry) => entry.projectId === moved.projectId && entry.pinned === moved.pinned,
  )
  if (first === index) return
  const next = previous.filter((entry) => entry.id !== conversationId)
  next.splice(first, 0, moved)
  queryClient.setQueryData(queryKeys.conversations.visible(), next)
}

export function useRenameConversation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      api.patch<{ ok: true }>(`/api/conversations/${id}`, { title }),
    onSuccess: (_result, { id }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) })
    },
  })
}

export function useMoveConversation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, project, allowShared }: { id: string; project: string; allowShared: boolean }) =>
      api.post<{ projectId: string; projectName: string; pending: boolean }>(`/api/conversations/${id}/move`, { project, allowShared }),
    onSuccess: (_result, { id }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.cards.root() })
    },
  })
}

/**
 * Attaches a conversation to a board card, or detaches it with `null`. The board counts the
 * session on its new card, so card lists are reread along with the conversation.
 */
export function useSetConversationCard() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, cardId }: { id: string; cardId: string | null }) =>
      api.patch<{ ok: true }>(`/api/conversations/${id}`, { cardId }),
    onSuccess: (_result, { id }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.cards.root() })
    },
  })
}

export function useArchiveConversation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      api.patch<{ ok: true }>(`/api/conversations/${id}`, { archived }),
    onSuccess: (_result, { id }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) })
    },
  })
}

/**
 * Add or remove a personal bookmark. Apply locally before the reply: starring is a navigation
 * action, and a delayed star looks like a missed click. Update both cached lists because the
 * sidebar and project page read different ones.
 */
export function useToggleFavorite() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      favorite
        ? api.put<{ favorite: boolean }>(`/api/conversations/${id}/favorite`, {})
        : api.delete<{ favorite: boolean }>(`/api/conversations/${id}/favorite`),

    onMutate: async ({ id, favorite }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.conversations.root() })
      const previous = queryClient.getQueriesData<ConversationDto[]>({ queryKey: queryKeys.conversations.root() })

      for (const [key, list] of previous) {
        if (!list) continue
        queryClient.setQueryData(
          key,
          list.map((entry) => (entry.id === id ? { ...entry, favorite } : entry)),
        )
      }

      return { previous }
    },

    onError: (_error, { id }, context) => {
      // A read or status change may arrive during the request. Rolling back the bookmark must not
      // restore the entire old list.
      for (const [key, list] of context?.previous ?? []) {
        const previous = list?.find((entry) => entry.id === id)
        if (!previous) continue
        queryClient.setQueryData<ConversationDto[]>(key, (current) =>
          current?.map((entry) => entry.id === id ? { ...entry, favorite: previous.favorite } : entry),
        )
      }
    },

    onSettled: (_result, _error, { id }) => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) }),
    ]),
  })
}

export function useConversations(projectId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.conversations.ofProject(projectId),
    queryFn: ({ signal }) => api.get<ConversationDto[]>(`/api/projects/${projectId}/conversations`, signal),
    enabled: Boolean(projectId),
    staleTime: 15_000,
  })
}

export function useConversation(conversationId: string | undefined, listed?: ConversationDto) {
  return useQuery({
    queryKey: queryKeys.conversation.detail(conversationId),
    queryFn: () => api.get<ConversationDto>(`/api/conversations/${conversationId}`),
    enabled: Boolean(conversationId),
    // A list's row holds the same fields: enough to lay the page out while its own read is on the way.
    placeholderData: listed?.id === conversationId ? listed : undefined,
  })
}

/** The creation receipt is enough for the sidebar. A first list still on its way must
 * not be replaced with a single row, nor a newer row from a simultaneous refresh lost. */
export function showCreatedConversation(client: QueryClient, created: ConversationDto) {
  client.setQueryData<ConversationDto>(queryKeys.conversation.detail(created.id), (existing) => existing ?? created)
  // Invalidation reuses a pending first fetch. It may have taken its snapshot before
  // the POST, so cancel it before starting the authoritative read below.
  void client.cancelQueries({ queryKey: queryKeys.conversations.root(), predicate: (query) => query.state.data === undefined })
  const insert = (rows: ConversationDto[] | undefined) => {
    if (!rows || rows.some((row) => row.id === created.id)) return undefined
    const index = rows.findIndex((row) => !row.pinned)
    return index < 0 ? [...rows, created] : [...rows.slice(0, index), created, ...rows.slice(index)]
  }
  client.setQueryData(queryKeys.conversations.visible(), insert)
  if (created.projectId) client.setQueryData(queryKeys.conversations.ofProject(created.projectId), insert)
  void client.invalidateQueries({ queryKey: queryKeys.conversations.root() })
}

export function useCreateConversation(projectId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      agent: AgentConfig['agent']
      config: AgentConfig
      title?: string
      /** null means the project directory without a worktree. */
      worktreeId?: string | null
      /** Associated card when the draft was opened from the board. */
      cardId?: string | null
      /** Topic the session starts under in the session list. */
      topicId?: string | null
      /** Sent with creation: without a message, no conversation is written. */
      firstMessage?: {
        clientMessageId: string
        text: string
        attachmentIds: string[]
        mentions: string[]
        skills: string[]
        voice?: boolean
      }
    }) =>
      api.post<ConversationDto>(projectId ? `/api/projects/${projectId}/conversations` : '/api/discussions', {
        worktreeId: null,
        cardId: null,
        ...input,
      }),
    onSuccess: (created) => {
      showCreatedConversation(queryClient, created)
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects.root() })
      // Starting from a card adds a session and may move its column: reread or the board behind would be stale.
      void queryClient.invalidateQueries({ queryKey: queryKeys.cards.root() })
    },
  })
}

export function useDeleteConversation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/conversations/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects.root() })
    },
  })
}

export function sendMessage(
  conversationId: string,
  clientMessageId: string,
  text: string,
  attachmentIds: string[] = [],
  mentions: string[] = [],
  skills: string[] = [],
  voice = false,
  signal?: AbortSignal,
): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/messages`, {
    // Stable client ID: the server ignores a retry after network timeout instead of posting twice (invariant I5).
    clientMessageId,
    text,
    attachmentIds,
    mentions,
    skills,
    voice,
  }, signal)
}

/**
 * Steer the current turn instead of opening the next. Available only for supporting CLIs: the
 * server explicitly rejects when no turn is running instead of falling back to queueing.
 */
export function steerConversation(
  conversationId: string,
  clientMessageId: string,
  text: string,
  attachmentIds: string[] = [],
  mentions: string[] = [],
  skills: string[] = [],
  voice = false,
  signal?: AbortSignal,
): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/steer`, {
    clientMessageId,
    text,
    attachmentIds,
    mentions,
    skills,
    voice,
  }, signal)
}

/**
 * A side question answered from the session's context; nothing reaches its thread. `history` holds
 * the panel's earlier exchanges for a follow-up. Aborting drops the request, and the CLI stops
 * where it can.
 */
export async function askSideQuestion(conversationId: string, question: string, history: SideExchange[], signal: AbortSignal): Promise<string> {
  const { answer } = await api.post<SideQuestionAnswerDto>(`/api/conversations/${conversationId}/side-question`, { question, history }, signal)
  return answer
}

// The editor lives only as long as its dialog. Never replay a command after a failed connection.
export function useThreadGoal(conversationId: string, threadId: string) {
  const client = useQueryClient()
  const queryKey = queryKeys.conversation.goal(conversationId, threadId)
  const request = async (body: ThreadGoalBody) => {
    const { goal } = await api.post<{ goal: ThreadGoalDto | null }>(`/api/conversations/${conversationId}/goal`, body)
    return goal
  }
  const query = useQuery({
    queryKey,
    queryFn: () => request({ action: 'get' }),
    retry: false,
    gcTime: 0,
    // A turn may finish while the dialog is open. Paused goals do no work.
    refetchInterval: (q) => q.state.data?.status === 'active' ? 5000 : false,
  })
  const change = useMutation({
    mutationFn: (body: Exclude<ThreadGoalBody, { action: 'get' }>) => request(body),
    retry: false,
    networkMode: 'always',
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: (goal) => { client.setQueryData(queryKey, goal) },
  })
  return { query, change }
}

/** Ask the agent to summarize the conversation to free context. */
export function compactConversation(conversationId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/compact`)
}

/** Return to the configured model after a refusal; the new state arrives through `model.fallback`. */
export function leaveModelFallback(conversationId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/model-fallback/leave`)
}

/** Retry a failed MCP server; the new state arrives through `mcp.updated`. */
export function reconnectMcpServer(conversationId: string, name: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/mcp/${encodeURIComponent(name)}/reconnect`)
}

/** Allow once an action Codex's automatic review denied; the new state arrives through the journal. */
export function allowDeniedAction(conversationId: string, reviewId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/auto-review/${encodeURIComponent(reviewId)}/allow`)
}

export function interruptConversation(conversationId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/interrupt`)
}

export function stopBackgroundTask(conversationId: string, taskId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/background/${encodeURIComponent(taskId)}/stop`)
}

export function decidePermission(
  conversationId: string,
  requestId: string,
  decision: 'allowed' | 'denied',
  scope: 'once' | 'session' | 'always',
  /** One of the agent's own choices (`PermissionItem.exact`). */
  option?: string,
): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/permissions/${requestId}`, {
    decision,
    scope,
    option,
  })
}

export function answerQuestion(
  conversationId: string,
  requestId: string,
  status: 'answered' | 'cancelled',
  answers: Record<string, string[]>,
): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/questions/${requestId}`, {
    status,
    answers,
  })
}

/**
 * Fork the conversation at a thread position. `throughSeq` is the last retained event: history and
 * agent state resume from that point.
 */
export function forkConversation(
  conversationId: string,
  throughSeq: number,
): Promise<ConversationDto> {
  return api.post<ConversationDto>(`/api/conversations/${conversationId}/fork`, { throughSeq })
}

/**
 * Continue the conversation in another CLI. Create the continuation without a message: the next
 * request is written in its composer, and the selected context is sent with it on the first turn.
 */
export function handoffConversation(
  conversationId: string,
  body: { agent: AgentConfig['agent']; config: AgentConfig; budgetTokens?: number },
): Promise<ConversationDto> {
  return api.post<ConversationDto>(`/api/conversations/${conversationId}/handoff`, body)
}

/** Context received from a continuation's source; absent in other conversations. */
export function useHandoff(conversationId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.conversation.handoff(conversationId),
    queryFn: () => api.get<HandoffDto>(`/api/conversations/${conversationId}/handoff`),
    enabled: Boolean(conversationId) && enabled,
    staleTime: Infinity,
  })
}

/** Remove a queued message before sending it to the CLI. */
export function cancelQueuedMessage(conversationId: string, queueId: string): Promise<unknown> {
  return api.delete(`/api/conversations/${conversationId}/queue/${queueId}`)
}

/** Return a recovered message to normal FIFO delivery. */
export function resumeQueuedMessage(conversationId: string, queueId: string, recoveryToken: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/queue/${queueId}/resume`, { recoveryToken })
}

/** Move a queued message into the current turn instead of the next. */
export function steerQueuedMessage(conversationId: string, queueId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/queue/${queueId}/steer`)
}

/** Deliver a held session message despite the safeguards that stopped it. */
export function releaseSessionMessage(conversationId: string, messageId: string): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/session-messages/${messageId}/release`)
}

export function discardSessionMessage(conversationId: string, messageId: string): Promise<unknown> {
  return api.delete(`/api/conversations/${conversationId}/session-messages/${messageId}`)
}

export function answerElicitation(
  conversationId: string,
  requestId: string,
  action: ElicitationAction,
  content: Record<string, ElicitationValue>,
): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/elicitations/${requestId}`, {
    action,
    content,
  })
}

export function decidePlan(
  conversationId: string,
  requestId: string,
  decision: 'approved' | 'rejected',
  /** The plan's follow-up option `id`, opaque to the client. */
  followUpMode: string | null,
): Promise<unknown> {
  return api.post(`/api/conversations/${conversationId}/plans/${requestId}`, {
    decision,
    followUpMode,
  })
}

export type JournalPage = { seq: number; ts: number; event: SillageEvent }[]

/**
 * Catch up fully from a cursor. The route is paginated, so loop until reaching the server's latest
 * `seq`; stopping at the first page would leave invisible thread gaps. Deliver pages as they arrive
 * rather than waiting for all of them, so folding yields between pages while the initial thread
 * stays hidden. Pages cannot be requested in parallel: each cursor is the
 * previous page's last read `seq`, which cannot be predicted because merged deltas mean pages
 * return fewer entries than they read. Return the last read `seq`, distinct from the last returned
 * entry, for the WebSocket subscription cursor.
 */
export async function fetchJournal(
  conversationId: string,
  afterSeq: number,
  onPage: (entries: JournalPage, readThrough: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  let cursor = afterSeq

  for (;;) {
    signal?.throwIfAborted()
    const page = await api.get<JournalPageDto>(
      `/api/conversations/${conversationId}/events?after=${cursor}&bodies=1`,
      signal,
    )
    signal?.throwIfAborted()

    // The web app can deploy without restarting the server. Older servers omit `nextAfter`, so fall
    // back to the last returned entry as before; advancing to `undefined` would reread the first
    // page forever.
    const next = page.nextAfter ?? page.entries.at(-1)?.seq ?? cursor
    // Commit every examined cursor, even for filtered-out pages. A failed later page
    // can then resume without replaying already-coalesced deltas.
    onPage(page.entries.map((entry) => ({
      seq: entry.seq,
      ts: entry.ts,
      event: entry.event as SillageEvent,
    })), next)
    signal?.throwIfAborted()

    // Stop if a page makes no progress: otherwise a server returning a stationary cursor would loop
    // on the same page indefinitely.
    if (next <= cursor || next >= page.lastSeq) return Math.max(cursor, next)
    cursor = next
  }
}
