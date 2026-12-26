import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  acpAgentKey,
  acpLaunchSchema,
  acpSecretName,
  agentSlug,
  isSensitiveVariable,
  referencedSecrets,
  type AcpAgentDto,
  type AcpAgentKey,
  type AcpAgentListDto,
  type AcpCheckDto,
  type AcpFailure,
  type AcpLaunch,
  type TestAcpAgentBody,
  type UpdateAcpAgentBody,
} from '@sillage/protocol'
import { api } from './api'
import { isProjectCommandsOf, queryKeys } from './query-keys'

/**
 * The agents an administrator adds (docs/ACP-AGENTS.md), as their settings read and change them. Every
 * route here is an administrator's; what everyone reads of these agents comes with `/api/agents`.
 */

/** Where they are added, listed and restored. */
export const OTHER_AGENTS_PATH = '/settings/other-agents'

export const ACP_AGENTS_KEY = ['acp-agents']
/** Says which of its entries are here (`acp-registry.ts`). */
export const ACP_REGISTRY_KEY = ['acp-registry']

export const acpAgentPath = (key: AcpAgentKey) => `/api/acp-agents/${key}`

/** Rereads every list a change shows in. Its promise ends once those on screen are up to date. */
export function agentsChanged(client: QueryClient): Promise<unknown> {
  return Promise.all([ACP_AGENTS_KEY, ACP_REGISTRY_KEY, queryKeys.agents.availability(), queryKeys.secrets.root()]
    .map((queryKey) => client.invalidateQueries({ queryKey })))
}

/** What the composer lists of an agent, which each check reads again whether or not the state changed. */
function choicesChanged(client: QueryClient, key: AcpAgentKey): void {
  void client.invalidateQueries({ queryKey: queryKeys.agents.ofAgent(key) })
  void client.invalidateQueries({ predicate: isProjectCommandsOf(key) })
}

export function agentChecked(client: QueryClient, key: AcpAgentKey): Promise<unknown> {
  choicesChanged(client, key)
  return agentsChanged(client)
}

/** Whether an installation of the agent is on its way, or waits for another one. */
export const isInstalling = ({ installState: { status } }: AcpAgentDto): boolean => status === 'running' || status === 'queued'

export function useAcpAgents(enabled = true) {
  const client = useQueryClient()
  return useQuery({
    queryKey: ACP_AGENTS_KEY,
    queryFn: async () => {
      const installing = client.getQueryData<AcpAgentListDto>(ACP_AGENTS_KEY)?.agents.filter(isInstalling) ?? []
      const list = await api.get<AcpAgentListDto>('/api/acp-agents')
      for (const { key } of installing) {
        if (list.agents.some((agent) => agent.key === key && isInstalling(agent))) continue
        // It ended with a check, and nobody else tells the other lists.
        choicesChanged(client, key)
        void client.invalidateQueries({ queryKey: queryKeys.agents.availability() })
      }
      return list
    },
    enabled,
    // What waits for a running turn, a removal above all, can be offered as soon as it ends.
    refetchInterval: (query) => (query.state.data?.agents.some(isInstalling) ? 1000 : query.state.data?.agents.some((agent) => agent.runningTurns > 0) ? 2000 : false),
  })
}

/** Where a definition goes: a new agent, a removed one that comes back, or one that exists. */
export type AcpAgentTarget =
  | { to: 'add'; asNew: boolean }
  | { to: 'restore'; key: AcpAgentKey }
  | { to: 'edit'; key: AcpAgentKey }

export interface AcpDefinition extends Pick<UpdateAcpAgentBody, 'secrets' | 'replaceSecrets'> {
  name: string
  launch: AcpLaunch
}

export function useSaveAcpAgent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ target, definition }: { target: AcpAgentTarget; definition: AcpDefinition }) => {
      const command = { source: 'command', ...definition }
      const { agent } = target.to === 'edit' ? await api.patch<{ agent: AcpAgentDto }>(acpAgentPath(target.key), definition)
        : target.to === 'restore' ? await api.post<{ agent: AcpAgentDto }>(`${acpAgentPath(target.key)}/restore`, command)
        : await api.post<{ agent: AcpAgentDto }>('/api/acp-agents', { ...command, asNew: target.asNew })
      return agent
    },
    onSuccess: () => agentsChanged(client),
  })
}

export function useUpdateAcpAgent(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (patch: Partial<UpdateAcpAgentBody>) => api.patch<{ agent: AcpAgentDto }>(acpAgentPath(key), patch),
    onSuccess: () => agentsChanged(client),
  })
}

export function useRemoveAcpAgent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (key: AcpAgentKey) => api.delete<void>(acpAgentPath(key)),
    // Not awaited: the agent's own page leaves before the lists say that it is gone. A refusal may
    // come from a turn this page does not know of yet.
    onSettled: () => { void agentsChanged(client) },
  })
}

/** Starts the agent without a message. One check runs at a time: asked during another, it gets its answer. */
export function useCheckAcpAgent(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<AcpCheckDto>(`${acpAgentPath(key)}/check`),
    onSettled: () => agentChecked(client, key),
  })
}

/** The same check of a definition still in a form. Nothing of it is stored. */
export function useTestAcpAgent() {
  return useMutation({
    mutationFn: (body: TestAcpAgentBody) => api.post<AcpCheckDto>('/api/acp-agents/test', body),
  })
}

/** What a check found, as it answered it or as the agent keeps it. */
export type CheckOutcome =
  | { outcome: 'ready' | 'sign_in' }
  | { outcome: 'protocol'; offered: number | null }
  | { outcome: 'failed'; failure: AcpFailure }

/** What the last start of an agent found against using it, whether a check or a session made it. */
export function lastRefusal({ state, failure }: AcpAgentDto): CheckOutcome | null {
  if (state === 'sign_in_required') return { outcome: 'sign_in' }
  // The version it offered is in the message.
  if (failure?.code === 'acp_protocol_unsupported') return { outcome: 'protocol', offered: null }
  return failure && { outcome: 'failed', failure }
}

/** Whether nobody has asked the agent yet, as far as its definition of now goes. */
export const awaitsCheck = ({ state, failure }: AcpAgentDto): boolean =>
  state === 'unchecked' || (state === 'not_found' && failure === null)

// The form

/** An environment variable in the form. */
export interface VariableRow {
  /** Its own, and not its position: removing a row in the middle would move the focus and the fields of the others. */
  id: string
  name: string
  /** What was typed. For a stored secret, the value that replaces it, empty to keep the saved one. */
  value: string
  /** Stored secret the variable takes. */
  secret: string | null
  /** Whether what was typed is saved as a secret. Null until someone says so: its name and its look decide. */
  hidden: boolean | null
}

let nextRow = 0
export const variableRow = (row: Partial<VariableRow> = {}): VariableRow =>
  ({ id: `variable-${nextRow++}`, name: '', value: '', secret: null, hidden: null, ...row })

/** The rows of a stored definition. Its values that refer to a secret hold nothing else (`acpLaunchSchema`). */
export const variableRows = (env: AcpLaunch['env']): VariableRow[] =>
  Object.entries(env).map(([name, value]) => {
    const [secret] = referencedSecrets(value)
    return variableRow(secret ? { name, secret } : { name, value, hidden: false })
  })

/** Whether a value typed here is one nobody should read again. */
export function isTypedSecret({ name, value, secret, hidden }: VariableRow): boolean {
  if (secret !== null) return false
  // A reference typed by hand is no secret: it names one.
  return hidden ?? (isSensitiveVariable(name.trim(), value) && referencedSecrets(value).length === 0)
}

/**
 * The key an agent of this name gets: the first one that no agent of the server has, removed ones
 * included. The secrets made for it are named after it, and the server deletes those with it.
 */
export function nextAgentKey(name: string, list: AcpAgentListDto | undefined): AcpAgentKey {
  const taken = new Set([...list?.agents ?? [], ...list?.removed ?? []].map((agent) => agent.key))
  const slug = agentSlug(name)
  for (let n = 1; ; n++) {
    const key = acpAgentKey(slug, n)
    if (!taken.has(key)) return key
  }
}

export const NEW_LAUNCH: AcpLaunch = acpLaunchSchema.parse({ command: '' })

/** What else takes the value of a secret used by `users`, which name the agent itself when its definition refers to it. */
export function otherUsers(users: readonly string[], secret: string, agent: AcpAgentDto | undefined): string[] {
  const own = agent && Object.values(agent.launch.env).some((value) => referencedSecrets(value).includes(secret)) ? users.indexOf(agent.name) : -1
  return users.filter((_, index) => index !== own)
}

/** What the rows hold, for the agent `key`: references in the definition, and the values typed beside it. */
export function variablesOf(rows: readonly VariableRow[], key: AcpAgentKey): Pick<AcpLaunch, 'env'> & Pick<AcpDefinition, 'secrets' | 'replaceSecrets'> {
  // A row without a name is one just added. Of two with the same name, the last one counts.
  const named = new Map(rows.flatMap((row) => (row.name.trim() ? [[row.name.trim(), row] as const] : [])))
  const env: AcpLaunch['env'] = {}
  const secrets: AcpDefinition['secrets'] = {}
  const replaceSecrets: string[] = []
  for (const [name, row] of named) {
    const secret = isTypedSecret(row) ? acpSecretName(key, name) : row.secret
    env[name] = secret ? `{{secret.${secret}}}` : row.value
    if (!secret || !row.value) continue
    secrets[secret] = row.value
    if (row.secret) replaceSecrets.push(secret)
  }
  return { env, secrets, replaceSecrets }
}
