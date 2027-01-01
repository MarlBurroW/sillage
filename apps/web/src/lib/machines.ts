import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient, type QueryFunctionContext } from '@tanstack/react-query'
import { MACHINE_ASIDE_BYTES, createTopicBodySchema, machineBranchName, gitRefSchema, sideQuestionBodySchema, type SideExchange, configAccount, hasPlanLimits, machineChanges, type AgentConfig, type AgentKind, type MachineAccess, type MachineGrantEdit, type MachineParent, type MachineAction, type MachineAttachment, type MachineControl, type MachineActivity, type MachineComposer, type MachineInvite, type MachinePair, type Machines, type MachineReply, type MachineThread, type MachineToolRef } from '@sillage/protocol'
import { remapSpans, type EntitySpan } from './composer-references'
import { mentionsIn } from './composer-highlights'
import { mergeMachinePage, type Timeline } from './machine-thread'
import { translate } from './i18n'
import { currentAccount } from './persisted-map'
import { machineDrafts, forgetMachineWriting, writingKey, type Draft, type Destination, type Selection } from './machine-writing'
import { queryKeys } from './query-keys'
import { canStartRemote, draftAgents } from './machine-draft'
import { uuidv4 } from './uuid'
import { useFeature } from './features'
import { remoteRoot, type RemoteLocation, type RemoteSpace } from './remote-path'
import { api, ApiRequestError } from './api'

const root = queryKeys.machines.root()
const list = queryKeys.machines.list()
export const machineActivityKey = queryKeys.machines.activity
export const accessLost = (error: unknown) =>
  error instanceof ApiRequestError && ['machine_denied', 'machine_missing', 'machine_version'].includes(error.code)
const polling = (error: Error | null, interval: number) =>
  accessLost(error) ? false : error ? 30_000 : interval

export async function callMachine<A extends MachineAction>(client: QueryClient, id: string, action: A, signal?: AbortSignal) {
  try {
    const reply = await api.post<MachineReply<A['action']>>('/api/machines/links/' + id, action, signal)
    if (action.action === 'list' && 'sessions' in reply) {
      const current = client.getQueryData<Machines>(list)?.links.find(link => link.id === id)
      if (current && (reply.accessVersion ?? 0) > (current.accessVersion ?? 0)) {
        const projectCount = reply.personal ? null : reply.projects.length
        const project = projectCount === 1 ? reply.projects[0]?.name ?? null : null
        if (!reply.personal) forgetMachineWriting(id, new Set(reply.projects.map(project => project.id)))
        client.setQueryData<Machines>(list, old => old && ({ ...old, links: old.links.map(link => link.id === id
          ? { ...link, projectCount, project, accessVersion: reply.accessVersion, access: reply.access ?? [], writable: reply.writable, files: !!reply.files } : link) }))
        // A downgraded grant must lose the old tools, questions and file links
        // before any further delta can be merged into a visible conversation.
        void client.resetQueries({
          queryKey: machineActivityKey(id),
          predicate: ({ queryKey }) => !['catalog', 'sessions'].includes(String(queryKey[3])),
        })
        void client.invalidateQueries({
          queryKey: machineActivityKey(id),
          predicate: ({ queryKey }) => queryKey[3] === (action.catalog ? 'sessions' : 'catalog'),
        })
      }
    }
    return reply
  } catch (error) {
    // When a thread loses access, check the list and rail now. A single session may have moved,
    // so only their own response can hide them. Never retry a rejection or interrupt a refresh.
    if (action.action === 'list' && action.catalog && error instanceof ApiRequestError &&
        (error.code === 'machine_denied' || error.code === 'machine_missing')) forgetMachineWriting(id)
    // A broken stream can be the first indication of a DHCP renewal. Only the
    // directory can resolve a new address, so ask it once while it is healthy.
    if (error instanceof ApiRequestError && error.code === 'machine_offline' && !(action.action === 'list' && action.catalog)) {
      void client.refetchQueries({
        queryKey: [...machineActivityKey(id), 'catalog'], type: 'active',
        predicate: query => query.state.status === 'success' && query.state.fetchStatus === 'idle',
      }, { cancelRefetch: false })
    }
    if (accessLost(error)) void client.refetchQueries({
      queryKey: machineActivityKey(id), type: 'active',
      predicate: query => query.state.status === 'success' && query.state.fetchStatus === 'idle',
    })
    throw error
  }
}

export function useMachines(enabled = true, watchRequests = false) {
  return useQuery({
    queryKey: list, queryFn: ({ signal }) => api.get<Machines>('/api/machines', signal),
    enabled, gcTime: 0,
    refetchInterval: (query) => watchRequests && query.state.data?.lan?.active ? 3000
      : watchRequests && query.state.data?.grants.some((g) => g.expiresAt !== null) ? 10_000 : false,
  })
}

export function useDiscovery(enabled: boolean) {
  return useQuery({
    queryKey: [...root, 'nearby'], enabled, retry: false, gcTime: 0,
    queryFn: ({ signal }) => api.post<{ name: string; address: string }[]>('/api/machines/discover', {}, signal),
  })
}

export const machineSessionsKey = (id: string, projectId: string | null, offset = 0) =>
  [...machineActivityKey(id), 'sessions', { projectId, offset }]

export function useMachineActivity(id: string, projectId: string | null, offset = 0, enabled = true, archived = false) {
  return useQuery({
    queryKey: archived ? [...machineActivityKey(id), 'archives', projectId, offset] : machineSessionsKey(id, projectId, offset),
    queryFn: ({ client, signal }) => callMachine(client, id, { action: 'list', projectId, offset, archived: archived || undefined }, signal),
    enabled, retry: false, gcTime: 0, refetchInterval: query => polling(query.state.error, 15_000),
  })
}

export function useMachineThread(id: string, projectId: string | null, session: string | undefined, before?: number) {
  return useQuery({
    queryKey: [...machineActivityKey(id), 'thread', projectId, session, before],
    queryFn: ({ client, signal }) => callMachine(client, id, { action: 'thread', id: session!, projectId, before }, signal),
    enabled: !!session, retry: false, gcTime: 0, refetchInterval: query => polling(query.state.error, before ? 15_000 : 4000),
  })
}

const draftKey = (linkId: string, projectId: string | null) => [...machineActivityKey(linkId), 'start', projectId]

const topicsKey = (linkId: string, projectId: string | null) => [...machineActivityKey(linkId), 'topics', projectId]

export function useMachineTopics({ linkId, projectId }: RemoteLocation) {
  return useQuery({
    queryKey: topicsKey(linkId, projectId), enabled: !!projectId, retry: false, gcTime: 0,
    queryFn: async ({ client, signal }) => {
      const { result } = await callMachine(client, linkId, { action: 'topics', projectId: projectId!, request: { kind: 'list' } }, signal)
      if (result.kind !== 'list') throw new Error(translate('error.machine_version'))
      return result.topics
    },
  })
}

export function topicError(outcome: 'duplicate' | 'limit') {
  return new Error(translate(outcome === 'duplicate' ? 'machines.topics.duplicate' : 'machines.topics.limit'))
}

export function useMachineDraft({ linkId, projectId, draft }: RemoteLocation, list: MachineActivity, saved: Draft | null | undefined) {
  const client = useQueryClient()
  const enabled = !!(draft && canStartRemote(list, projectId) && list.draft === 1 && list.composer === 1)
  const queryKey = draftKey(linkId, projectId)
  const query = useQuery({
    queryKey, enabled, retry: false, gcTime: 0, staleTime: 60_000,
    queryFn: ({ client, signal }) => callMachine(client, linkId, { action: 'draft', projectId }, signal),
  })
  const data = enabled ? query.data : undefined
  const treeBase = list.access?.includes('worktrees') ? data?.treeBase : undefined
  const create = useMutation({
    mutationFn: async ({ name, baseRef }: { name: string; baseRef: string }) => {
      if (!treeBase || !projectId) throw new Error(translate('error.machine_denied'))
      if (!machineBranchName.safeParse(name).success || !gitRefSchema.safeParse(baseRef).success) {
        throw new Error(translate('machines.trees.invalid'))
      }
      const { result } = await callMachine(client, linkId, { action: 'worktree', projectId, name, baseRef })
      if (result.kind === 'error') {
        if (result.code === 'exists') throw new Error(translate('error.worktree_exists', { name }))
        throw new Error(translate(result.code === 'noRepo' ? 'error.not_a_repository' : 'machines.trees.failed'))
      }
      const tree = { id: result.id, name }
      // Never let an earlier background read take the just-created destination
      // back out of the list. A lost response only warrants rereading the list.
      await client.cancelQueries({ queryKey })
      client.setQueryData<MachineReply<'draft'>>(queryKey, old =>
        old?.treeBase && !old.worktrees.some(row => row.id === tree.id) ? { ...old, worktrees: [...old.worktrees, tree] } : old)
      return tree.id
    },
    onSettled: () => { void client.invalidateQueries({ queryKey }) },
  })
  const newTopic = useMutation({
    retry: false, gcTime: 0, networkMode: 'always',
    mutationFn: async (input: { name: string }) => {
      if (!data?.newTopic || !projectId || !list.access?.includes('organize')) throw new Error(translate('error.machine_denied'))
      const { name } = createTopicBodySchema.parse(input)
      const { result } = await callMachine(client, linkId, { action: 'topics', projectId, request: { kind: 'create', name } })
      if (result.kind === 'list') throw new Error(translate('error.machine_version'))
      if (result.kind !== 'created') throw topicError(result.kind)
      await client.cancelQueries({ queryKey })
      client.setQueryData<MachineReply<'draft'>>(queryKey, old =>
        old?.newTopic && !old.topics.some(row => row.id === result.topic.id) ? { ...old, topics: [result.topic, ...old.topics] } : old)
      return result.topic
    },
    onSettled: () => { void client.invalidateQueries({ queryKey }) },
  })
  const { agent, agents } = draftAgents(list, data, saved?.agent ?? null)
  const worktreeId = saved?.worktreeId ?? null
  const topicId = saved?.topicId ?? null
  const missing = (worktreeId && !data?.worktrees.some(tree => tree.id === worktreeId))
    || (topicId && !data?.topics.some(topic => topic.id === topicId))
  const retry = () => {
    // Older hosts only advertise the list. Never send them an unsupported draft action.
    void client.refetchQueries({ queryKey: [...machineActivityKey(linkId), 'sessions'], type: 'active' })
    if (enabled) void query.refetch()
  }
  return {
    treeBase, creating: create.isPending || newTopic.isPending, createTree: create.mutateAsync,
    createTopic: data?.newTopic && list.access?.includes('organize') ? newTopic.mutateAsync : undefined,
    agent, agents, data, worktreeId, topicId, missing: !!missing, loading: enabled && !query.data && !query.error,
    error: enabled ? query.error : null, retry,
  }
}

/** Per-account requests let the readings arrive independently of the model catalog and each other.
 * There is no refresh flag: only the host knows which accounts can be queried for free. */
export function useMachineUsage({ linkId, projectId, draft }: RemoteLocation, agent: AgentKind | null, settings: MachineComposer | undefined) {
  const accounts = draft && agent && hasPlanLimits(agent)
    ? [null, ...(settings?.accounts.filter(row => row.quota != null).map(row => row.id) ?? [])] : []
  const usages = useQueries({
    queries: accounts.map(account => ({
      queryKey: [...root, 'usage', linkId, projectId, agent, account], retry: false, gcTime: 0, staleTime: 60_000,
      queryFn: ({ client, signal }: QueryFunctionContext) =>
        callMachine(client, linkId, { action: 'usage', projectId, agent: agent!, account }, signal),
    })),
  })
  return (account: string | null) => {
    const query = usages[accounts.indexOf(account)]
    return { data: query?.data?.usage ?? undefined, isPending: query?.isPending, error: query?.error, empty: query?.data?.usage === null }
  }
}

export function receiptQuery({ linkId, projectId, sessionId }: RemoteLocation, clientMessageId: string) {
  return {
    queryKey: [...root, 'receipt', linkId, projectId, sessionId ?? null, clientMessageId], retry: false as const, gcTime: 0,
    queryFn: ({ client, signal }: QueryFunctionContext) =>
      callMachine(client, linkId, { action: 'receipt', id: sessionId ?? null, projectId, clientMessageId }, signal),
  }
}

export function useRemoteComposer(location: RemoteLocation) {
  const { linkId: id, projectId, sessionId } = location
  const client = useQueryClient()
  const key = writingKey(location)
  const owner = currentAccount()
  const read = () => currentAccount() === owner ? machineDrafts.get(key) : undefined
  const draft = useSyncExternalStore(machineDrafts.subscribe, read)
  const acknowledge = (clientMessageId: string) => {
    if (read()?.clientMessageId !== clientMessageId) return false
    machineDrafts.delete(key)
    return true
  }
  const update = (patch: Partial<Draft>) => {
    if (owner !== currentAccount()) return
    const current = read()
    const spans = patch.spans ?? (patch.text === undefined ? current?.spans : remapSpans(current?.text ?? '', patch.text, current?.spans ?? []))
    const next: Draft = { text: '', agent: null, worktreeId: null, topicId: null, ...current, ...patch, spans,
      submitted: false, clientMessageId: uuidv4() }
    if (next.text || next.agent || next.worktreeId || next.topicId || next.attachments?.length) machineDrafts.set(key, next)
    else machineDrafts.delete(key)
  }
  const mentions = mentionsIn(draft?.text ?? '', draft?.mentions ?? [])
  const edit = (text: string, agent: AgentKind | null, picked?: string, spans?: EntitySpan[]) => {
    const paths = read()?.mentions ?? []
    update({ text, agent, spans, mentions: !text ? [] : picked ? [...new Set([...paths, picked])] : paths })
  }
  // A final dictation can follow several interim results or a user edit in
  // the same frame. Always apply the update to the latest draft in this tab.
  const setText = (value: string | ((current: string) => string)) => {
    const current = read()
    const next = typeof value === 'string' ? value : value(current?.text ?? '')
    if (next !== (current?.text ?? '')) edit(next, current?.agent ?? null)
  }
  const place = (change: Partial<Destination>) => update(change)
  const files = (attachments: MachineAttachment[]) => update({ attachments })
  const clearMessage = () => update({ text: '', agent: null, attachments: [], mentions: [] })
  type Submit = Extract<MachineAction, { action: 'start' | 'launch' | 'launchIn' | 'send' }>
    | (Extract<MachineControl, { kind: 'steer' }> & { action: 'steer' })
  const send = useMutation({
    mutationFn: async (action: Submit & { attachments?: MachineAttachment[]; mentions?: string[] }) => {
      const before = read()
      if (before?.clientMessageId === action.clientMessageId && !before.submitted) machineDrafts.set(key, { ...before, submitted: true })
      const { attachments = [], mentions = [], ...input } = action
      if (attachments.length || mentions.length) {
        const message = input.action === 'launchIn' ? input
          : input.action === 'send' && input.revision ? { ...input, revision: input.revision }
          : input.action === 'steer' && sessionId ? { ...input, id: sessionId, projectId } : null
        if (!message) throw new Error(translate('error.machine_refused'))
        return commandResult(await callMachine(client, id, { action: 'postFiles', message, mentions,
          attachments: attachments.map(({ id, proof }) => ({ id, proof })) }))
      }
      if (input.action !== 'steer') return callMachine(client, id, input)
      return commandOn(client, { linkId: id, projectId, sessionId }, input)
    },
    retry: false, gcTime: 0, networkMode: 'always',
    onError: (_, action) => {
      if (action.action !== 'start') {
        if (action.action !== 'send' && action.action !== 'steer') void client.invalidateQueries({ queryKey: draftKey(id, projectId) })
        void client.invalidateQueries({ queryKey: [...root, 'settings', id, projectId] })
        void client.invalidateQueries({ queryKey: machineActivityKey(id) })
      }
    },
    onSuccess: (_, action) => {
      acknowledge(action.clientMessageId)
      // A pending long poll already carries the echo. Aborting it also discards
      // the authenticated connection and forces two more round trips.
      void client.invalidateQueries({
        queryKey: machineActivityKey(id),
        predicate: ({ queryKey, state }) => queryKey.at(-1) !== 'live' || state.fetchStatus !== 'fetching',
      })
    },
  })
  const select = (agent: AgentKind, selection?: Selection) => {
    update({ agent, selections: { ...read()?.selections, [agent]: selection } })
  }
  // Panel excerpts only add text. They must preserve the CLI, mentions and any uploads.
  const append = (text: string) => update({ text: [read()?.text, text].filter(Boolean).join('\n\n') })
  const prefill = (text: string, attachments: MachineAttachment[] = [], paths: string[] = []) => update({
    mentions: [...new Set([...read()?.mentions ?? [], ...paths])],
    text: [read()?.text, text].filter(Boolean).join('\n\n'), attachments: [...read()?.attachments ?? [], ...attachments], agent: null,
  })
  return { draft, edit, setText, place, select, send, prefill, append, files, mentions, clearMessage, acknowledge }
}

/** The remote adapter owns the network boundary. A draft belongs to this editor until launch.
 * A running or idle session already belongs to the target, so edits are acknowledged there. */
export function useMachineSettings(
  { linkId, projectId, sessionId: id }: RemoteLocation,
  agent: AgentKind | null,
  editor: {
    draft?: Pick<Draft, 'agent' | 'selections'> | null
    select: ReturnType<typeof useRemoteComposer>['select']
    send: { isPending: boolean; reset: () => void }
  },
  threadReadAt: number,
  thread?: Pick<MachineThread, 'session' | 'revision'>,
) {
  const client = useQueryClient()
  const selected = editor.draft?.agent
  const draft = selected ? editor.draft?.selections?.[selected] : undefined
  const account = draft && !id && draft.config.agent === agent ? draft.account : undefined
  const key = [...root, 'settings', linkId, projectId, id, agent, { account }]
  const force = useRef(false)
  const read = useQuery({
    queryKey: key, enabled: !!agent, retry: false, gcTime: 0, staleTime: 60_000,
    queryFn: ({ signal }) => {
      const refresh = force.current
      force.current = false
      return callMachine(client, linkId, { action: 'settings', projectId, id, agent: agent!, account, refresh }, signal)
    },
    // Preserve the open panel while switching accounts, never across agents or destinations.
    placeholderData: (last, previous) => previous?.queryKey[2] === linkId && last?.projectId === projectId
      && last.sessionId === (id ?? null) && last.config.agent === agent ? last : undefined,
  })
  const data = agent ? read.data : undefined
  const save = useMutation({
    retry: false, gcTime: 0, networkMode: 'always',
    mutationFn: (action: Extract<MachineAction, { action: 'configure' }>) => callMachine(client, linkId, action),
    onSuccess: async (result, action) => {
      await client.cancelQueries({ queryKey: key })
      client.setQueryData<MachineComposer>(key, previous => previous && { ...previous, ...result })
      if ('account' in action.changes) await client.invalidateQueries({ queryKey: key })
      void client.invalidateQueries({ queryKey: [...machineActivityKey(linkId), 'thread', projectId, id] })
    },
    // A timeout may mean the host has already committed the edit. Read back before another change.
    onError: () => client.invalidateQueries({ queryKey: key }),
  })
  const { refetch } = read
  // Compare each fresh poll with the editor, not just with the last poll. A host edit can
  // be reverted between polls while a catalog refresh has picked up its intermediate value.
  const revision = thread?.revision
  const status = thread?.session.status
  const seen = useRef({ threadReadAt, status })
  useEffect(() => {
    if (threadReadAt === seen.current.threadReadAt || read.isFetching || save.isPending) return
    const restarted = status !== seen.current.status
    seen.current = { threadReadAt, status }
    if (revision && data && threadReadAt > read.dataUpdatedAt && (restarted || revision !== data.revision)) void refetch()
  }, [threadReadAt, revision, status, data, read.isFetching, read.dataUpdatedAt, save.isPending, refetch])

  // A draft can outlive an account on the host. It must still be possible to return to the
  // current defaults without erasing the message or repeatedly probing the removed account.
  const accountRefused = account !== undefined && read.error instanceof ApiRequestError && read.error.code === 'machine_refused'
  const stale = !!draft && (!agent || accountRefused || (!!data && draft.revision !== data.revision))
  const config = draft?.config ?? data?.config
  const disabled = !data || read.isFetching || read.isPlaceholderData || !!read.error || save.isPending || stale
  const change = (next: AgentConfig) => {
    if (!data || next.agent !== data.config.agent || editor.send.isPending) return
    // A draft's account picker may move again while its catalog loads. Queries are
    // scoped by account, and the launch still waits for the selected account's answer.
    const switching = !id && !stale && !read.error && config && configAccount(next) !== configAccount(config)
    if (disabled && !switching) return
    const changes = machineChanges(next, data.config)
    if (!id) editor.select(next.agent, Object.keys(changes).length ? {
      config: next, revision: data.revision, account: 'account' in changes ? configAccount(next) : undefined,
    } : undefined)
    else if (Object.keys(changes).length) save.mutate({ action: 'configure', id, projectId, agent: next.agent, revision: data.revision, changes })
  }
  const refresh = () => {
    force.current = true
    save.reset()
    void refetch()
  }
  const reset = () => {
    if (selected) editor.select(selected)
    editor.send.reset()
    save.reset()
    if (agent && account === undefined) void refetch()
  }
  // A slow model probe must not block a normal reply. The live thread carries
  // the exact effective revision, which the host checks again on submission.
  const confirmed = id && revision && (!data || revision === data.revision) && !accessLost(read.error) && !save.isPending
  return {
    data, config, change, refresh, reset, stale, saving: save.isPending, fetching: read.isFetching,
    disabled, error: read.error ?? save.error,
    blocked: (!!agent && ((disabled && !confirmed) || !!save.error)) || !!stale,
    launch: data && config && !id ? { revision: data.revision, changes: machineChanges(config, data.config) } : null,
  }
}

type ShareBody = { label: string; files: boolean; access?: MachineAccess; writable: boolean }
  & ({ projectId: string | null } | { projectIds: string[] })

export function useMachineActions() {
  const client = useQueryClient()
  const refresh = () => client.invalidateQueries({ queryKey: list })
  const lan = useMutation({
    mutationFn: (address: string | null) => api.post('/api/machines/lan', { address }),
    onSettled: refresh,
  })
  const invite = useMutation({
    mutationFn: (body: ShareBody & { local: boolean }) => api.post<MachineInvite>('/api/machines/invite', body),
    gcTime: 0, onSuccess: refresh,
  })
  const connect = useMutation({
    mutationFn: (body: { code: string; address?: string }) => api.post<{ id: string }>('/api/machines/connect', body),
    gcTime: 0, onSuccess: refresh,
  })
  const pair = useMutation({
    mutationFn: (address: string) => api.post<MachinePair>('/api/machines/pair', { address }),
    gcTime: 0, retry: false,
  })
  const finish = useMutation({
    mutationFn: (id: string) => api.post<{ id: string }>('/api/machines/pair/' + id, {}),
    gcTime: 0, onSuccess: refresh, retry: false,
  })
  const approve = useMutation({
    mutationFn: ({ id, ...body }: ShareBody & { id: string }) =>
      api.post<void>('/api/machines/requests/' + id, body),
    gcTime: 0, onSettled: refresh,
  })
  const decline = useMutation({
    mutationFn: (id: string) => api.delete<void>('/api/machines/requests/' + id),
    onSettled: refresh,
  })
  const relocate = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: ({ id, address }: { id: string; address: string }) => api.put<void>('/api/machines/links/' + id + '/address', { address }),
    onSuccess: async (_, { id }) => {
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: machineActivityKey(id) })])
    },
  })
  const permissions = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: ({ id, ...change }: MachineGrantEdit & { id: string }) =>
      api.put<void>('/api/machines/grants/' + id + '/access', change),
    onSettled: refresh,
  })
  const remove = useMutation({
    mutationFn: ({ kind, id }: { kind: 'links' | 'grants'; id: string }) => api.delete<void>('/api/machines/' + kind + '/' + id),
    onSuccess: async (_, { id }) => {
      client.removeQueries({ queryKey: machineActivityKey(id) })
      forgetMachineWriting(id)
      client.removeQueries({ queryKey: [...root, 'find', id] })
      client.removeQueries({ queryKey: [...root, 'receipt', id] })
      client.removeQueries({ queryKey: [...root, 'file-drafts', id] })
      client.removeQueries({ queryKey: [...root, 'document', id] })
      client.removeQueries({ queryKey: [...root, 'directory', id] })
      client.removeQueries({ queryKey: [...root, 'file-search', id] })
      client.removeQueries({ queryKey: [...root, 'start', id] })
      client.removeQueries({ queryKey: [...root, 'usage', id] })
      client.removeQueries({ queryKey: [...root, 'settings', id] })
      await refresh()
    },
  })
  return { invite, connect, remove, permissions, relocate, lan, pair, finish, approve, decline }
}

export type MachineLink = Machines['links'][number]
/** A duplicate host name must be disambiguated in the composer as well as in project lists. */
export function namedLink(source: MachineLink, links: MachineLink[]): MachineLink {
  const namesakes = links.filter(other => other.name === source.name)
  if (namesakes.length < 2) return source
  const same = namesakes.filter(other => other.origin === source.origin)
  const name = same.length === namesakes.length ? source.name : source.name + ' · ' + new URL(source.origin).host
  if (same.length === 1) return { ...source, name }
  const access = (link: MachineLink) => link.project ?? (link.projectCount ? translate('projectSelector.count', { count: link.projectCount }) : translate('machines.everyProject'))
  const differentScope = same.some(other => access(other) !== access(source))
  const detail = (link: MachineLink) => differentScope ? access(link) : translate(link.writable ? 'machines.writable' : 'machines.authorized')
  const similar = same.filter(other => detail(other) === detail(source))
  const number = similar.length > 1 ? ' ' + (similar.findIndex(other => other.id === source.id) + 1) : ''
  return { ...source, name: name + ' · ' + detail(source) + number }
}

export type RemoteProject = MachineActivity['projects'][number] & {
  link: MachineLink
  space: RemoteSpace
  root: string
  counts: { awaiting: number; running: number; unread: number }
  kept: boolean
  toggle: () => void
}

const catalog = (link: MachineLink) => ({
  queryKey: [...machineActivityKey(link.id), 'catalog'],
  queryFn: ({ client, signal }: QueryFunctionContext) => callMachine(client, link.id, { action: 'list', catalog: true, offset: 0 }, signal),
  staleTime: 15_000, gcTime: 0, retry: false as const,
  refetchInterval: ({ state }: { state: { error: Error | null; dataUpdatedAt: number; errorUpdatedAt: number; errorUpdateCount: number } }) => {
    // When waking or roaming, give the listener time to rebind before backing off.
    if (state.error && !accessLost(state.error) && (state.errorUpdateCount <= 2 || state.errorUpdatedAt - state.dataUpdatedAt < 25_000)) return 4000
    return polling(state.error, 45_000)
  },
})

export function useMachineCatalog(link: MachineLink) {
  return useQuery(catalog(link))
}

/** One lightweight directory per link. The session list belongs to the open project only. */
export function useRemoteProjects() {
  const enabled = useFeature('machines')
  const machines = useMachines(enabled)
  const links = enabled && !machines.error ? machines.data?.links ?? [] : []
  const catalogs = useQueries({ queries: links.map(catalog) })
  const client = useQueryClient()
  const save = useMutation({
    scope: { id: 'machine-pins' },
    mutationKey: [...root, 'pins'],
    mutationFn: ({ id, pins }: { id: string; pins: string[] }) => api.put<void>('/api/machines/links/' + id + '/pins', pins),
    onMutate: async ({ id, pins }) => {
      await client.cancelQueries({ queryKey: list })
      client.setQueryData<Machines>(list, old => old && ({ ...old, links: old.links.map(link => link.id === id ? { ...link, pins } : link) }))
    },
    onSettled: () => {
      if (client.isMutating({ mutationKey: [...root, 'pins'] }) === 1) return client.invalidateQueries({ queryKey: list })
    },
  })
  const projects: RemoteProject[] = []
  const personal: MachineLink[] = []
  const sources: { link: MachineLink; catalog: MachineActivity }[] = []
  const watchIds: string[] = []
  const legacy: MachineLink[] = []
  const failures: { link: MachineLink; error: Error; retry: () => void }[] = []
  links.forEach((source, i) => {
    const query = catalogs[i]!
    const link = namedLink(source, links)
    // Keep a known host's wake-up channel across a temporary outage. A
    // refusal must discard it, an older host must never get a watch request.
    if (query.data?.follow === 1 && !accessLost(query.error)) watchIds.push(link.id)
    if (query.error) {
      failures.push({ link, error: query.error, retry: () => { void query.refetch() } })
      return
    }
    const data = query.data
    if (!data) return
    if (data.follow === 1) sources.push({ link, catalog: data })
    else legacy.push(link)
    if (data.personal) personal.push(link)
    // Keep the first few in the target's order until this account chooses its own pins.
    const pins = new Set(link.pins ?? data.projects.slice(0, 3).map(p => p.id))
    for (const project of data.projects) {
      const root = remoteRoot(link.id, project.id)
      const kept = pins.has(project.id)
      projects.push({
        ...project, link, root, space: `remote:${root}`, kept,
        counts: { awaiting: project.awaiting ?? 0, running: project.running ?? 0, unread: 0 },
        toggle: () => save.mutate({ id: link.id, pins: kept ? [...pins].filter(id => id !== project.id) : [...pins, project.id] }),
      })
    }
  })
  return { projects, personal, sources, watchIds, legacy, failures, pending: enabled && (machines.isPending || catalogs.some(query => query.isPending)),
    pinError: save.error, error: enabled ? machines.error : null, retry: machines.refetch }
}

type DestinationSession = Pick<RemoteLocation, 'linkId' | 'projectId' | 'sessionId'>

async function commandOn(client: QueryClient, { linkId, projectId, sessionId }: DestinationSession, command: MachineControl) {
  const result = await callMachine(client, linkId, { action: 'control', id: sessionId!, projectId, command })
  if (command.kind === 'stopAgent' && result.outcome !== 'ok') throw new Error(translate('machines.agents.unavailable'))
  if (command.kind === 'compact' && result.outcome === 'unavailable') throw new Error(translate('error.compact_unsupported'))
  return commandResult(result)
}

function commandResult(result: MachineReply<'control'>) {
  switch (result.outcome) {
    case 'expired': throw new Error(translate('error.prompt_expired'))
    case 'gone': throw new Error(translate('error.queue_entry_gone'))
    case 'unavailable': throw new Error(translate('error.steer_unavailable'))
    case 'changed': throw new Error(translate('machines.changedTurn'))
    case 'ok': return result
  }
}

export function useMachineTimeline(location: RemoteLocation, enabled: boolean, glance = false, parent?: MachineParent) {
  const client = useQueryClient()
  const { linkId, projectId, sessionId } = location
  const key = [...machineActivityKey(linkId), glance ? 'glance' : 'thread', projectId, sessionId, 'live', ...(parent ? [parent] : [])]
  const request = { action: 'timeline', parent, files: !glance && !parent, projectId, id: sessionId! } as const
  const read = useQuery<Timeline>({
    queryKey: key, enabled: enabled && !!sessionId, retry: false, gcTime: 0,
    // The host waits on the journal and already batches the stream. Leave one
    // frame for rendering, not another batch interval after each partial reply.
    refetchInterval: query => query.state.fetchStatus !== 'idle' || accessLost(query.state.error) ? false
      : query.state.error ? 3000 : query.state.data?.unavailable ? 6000
      // Wall cards must not each monopolise an HTTP/1 socket. Only the open
      // thread waits on the journal. Idle cards wake on the link signal.
      : !query.state.data?.page ? 320 : glance ? query.state.data.session.status === 'running' ? 450 : 15_000
      : query.state.data.page.turnRunning ? 20 : 65,
    queryFn: async ({ signal }): Promise<Timeline> => {
      const current = client.getQueryState<Timeline>(key)
      const after = current?.data?.page?.cursor
      const wait = !glance && after !== undefined && !current?.isInvalidated && !current?.error
      const data = await callMachine(client, linkId, { ...request, after, wait }, signal)
      // A project transfer can turn a link read-only mid-request. Start again with the
      // smaller projection before letting any cached writable rows on screen.
      const last = client.getQueryData<Timeline>(key)
      if (!last?.page || data.unavailable) return data
      if (last.writable !== data.writable) return callMachine(client, linkId, request, signal)
      if (!data.page) return { ...data, page: last.page }
      return { ...data, page: mergeMachinePage(last.page, data.page) }
    },
  })
  // The selected row and the machine's project mark should change when a prompt
  // opens or the turn ends, without refreshing the directory for every token.
  const session = !glance && !parent && enabled && !read.error ? read.data?.session : undefined
  const lastStatus = useRef(session?.status)
  useEffect(() => {
    if (!session) return
    const changed = lastStatus.current !== undefined && lastStatus.current !== session.status
    lastStatus.current = session.status
    client.setQueriesData<MachineActivity>({
      queryKey: [...machineActivityKey(linkId), 'sessions', { projectId }],
      predicate: query => query.state.status === 'success',
    }, previous => {
      const row = previous?.sessions.find(entry => entry.id === session.id)
      if (!previous || !row || (row.status === session.status && row.title === session.title)) return undefined
      return { ...previous, sessions: previous.sessions.map(entry => entry === row ? { ...row, ...session, tree: row.tree } : entry) }
    })
    if (changed) void client.invalidateQueries({ queryKey: [...machineActivityKey(linkId), 'catalog'] })
  }, [client, linkId, projectId, session])
  const history = useMutation({
    retry: false, gcTime: 0,
    mutationFn: async (before: number) => {
      // Scroll, search and the agent list can reach the same boundary in one
      // frame. Share the in-flight request, even before React shows it as busy.
      if (client.getQueryData<Timeline>(key)?.page?.before !== before) return
      const older = await client.fetchQuery({
        queryKey: [...key, 'history', before], gcTime: 0, retry: false,
        queryFn: ({ signal }) => callMachine(client, linkId, { ...request, before }, signal),
      })
      client.setQueryData<Timeline>(key, previous => previous?.page && previous.page.before === before &&
        older.page && previous.writable === older.writable
        ? { ...previous, page: mergeMachinePage(previous.page, older.page, true) } : undefined)
    },
  })
  const control = async (command: MachineControl) => {
    let result
    try {
      result = await commandOn(client, location, command)
    } finally {
      void client.invalidateQueries({ queryKey: [...machineActivityKey(linkId), 'sessions'] })
      if (!result) void client.invalidateQueries({ queryKey: key })
    }
    // Let the journal confirm a successful command on the open connection. A
    // short acknowledgement can arrive just before the patch it triggered.
    const refresh = () => client.invalidateQueries({ queryKey: key }, { cancelRefetch: false })
    if (command.kind === 'cancelQueued') {
      // Editing gives the text back only once the old buttons have gone. An
      // in-flight snapshot might have left the host just before the removal.
      const pending = () => client.getQueryData<Timeline>(key)?.page?.queued.some(row => row.queueId === command.queueId)
      if (pending()) await refresh()
      if (pending() && !client.getQueryState(key)?.error) await refresh()
    } else await refresh()
    return result
  }
  const readToolBody = (ref: MachineToolRef, signal: AbortSignal) =>
    callMachine(client, linkId, { action: 'toolBody', id: sessionId!, projectId, ref: { ...ref, parent } }, signal)
  // This is a private exchange with the running CLI. Keep answers out of
  // both the timeline and the query cache, and propagate panel cancellation.
  const aside = async (question: string, history: SideExchange[], signal: AbortSignal) => {
    const body = sideQuestionBodySchema.safeParse({ question, history })
    if (!body.success || new TextEncoder().encode(JSON.stringify(body.data)).length > MACHINE_ASIDE_BYTES) {
      throw new Error(translate('machines.asideLimit'))
    }
    const result = await callMachine(client, linkId, { action: 'aside', id: sessionId!, projectId, body: body.data }, signal)
    return result.answer
  }
  return { read, history, control, aside, readToolBody, denied: accessLost(read.error) }
}
