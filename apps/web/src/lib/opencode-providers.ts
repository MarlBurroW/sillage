import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  BeginOpencodeAttemptBody,
  ConnectOpencodeBody,
  OpencodeAttemptDto,
  OpencodeAttemptStatusDto,
  OpencodeCustomKind,
  OpencodeCustomProviderDto,
  OpencodeCustomProviderListDto,
  OpencodeEndpointModelsDto,
  OpencodeFormFieldDto,
  OpencodeProviderListDto,
  OpencodeProviderModelsListDto,
} from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/**
 * OpenCode model providers, for administrators: a connection serves the whole machine. Secrets go
 * to the server once and never come back; the lists carry names and IDs only.
 */

const PROVIDERS_KEY = ['opencode-providers']
const CUSTOM_KEY = ['opencode-custom-providers']
/** The model catalog lists what connected providers offer: it follows each change. */
const MODELS_KEY = queryKeys.agents.modelsOf('opencode')
/** Every model of every provider, hidden ones included, with what is offered. */
const PROVIDER_MODELS_KEY = ['opencode-provider-models']

export function useOpencodeProviders(enabled = true) {
  return useQuery({
    queryKey: PROVIDERS_KEY,
    queryFn: () => api.get<OpencodeProviderListDto>('/api/opencode/providers'),
    enabled,
    // Each read may start an OpenCode server: keep it for the visit, refresh after changes.
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
}

export function useOpencodeCustomProviders(enabled = true) {
  return useQuery({
    queryKey: CUSTOM_KEY,
    queryFn: () => api.get<OpencodeCustomProviderListDto>('/api/opencode/custom-providers'),
    enabled,
  })
}

/** What a connection, a sign-in or a declared endpoint changes: the lists, and the models offered. */
export function useRefreshOpencodeProviders() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY })
    void queryClient.invalidateQueries({ queryKey: CUSTOM_KEY })
    void queryClient.invalidateQueries({ queryKey: MODELS_KEY })
    void queryClient.invalidateQueries({ queryKey: PROVIDER_MODELS_KEY })
  }
}

function useProviderMutation<T, R = void>(run: (input: T) => Promise<R>) {
  const refresh = useRefreshOpencodeProviders()
  // Settled, not only succeeded: a declared endpoint is saved even when its key is then refused.
  return useMutation({ mutationFn: run, onSettled: refresh })
}

const providerPath = (id: string) => `/api/opencode/providers/${encodeURIComponent(id)}`
const credentialPath = (id: string) => `/api/opencode/credentials/${encodeURIComponent(id)}`
const attemptPath = (id: string) => `/api/opencode/attempts/${encodeURIComponent(id)}`
const customPath = (id: string) => `/api/opencode/custom-providers/${encodeURIComponent(id)}`

/** Connections that finish in one request: an API key, or credentials another tool holds. */
export function useConnectOpencodeProvider() {
  return useProviderMutation(({ provider, body }: { provider: string; body: ConnectOpencodeBody }) =>
    api.post<void>(`${providerPath(provider)}/connect`, body))
}

/** Starts a sign-in finished elsewhere; `useOpencodeAttempt` follows it. Nothing is connected yet. */
export function useBeginOpencodeAttempt() {
  return useMutation({
    mutationFn: ({ provider, body }: { provider: string; body: BeginOpencodeAttemptBody }) =>
      api.post<OpencodeAttemptDto>(`${providerPath(provider)}/attempts`, body),
  })
}

/** A sign-in in progress, asked every two seconds until OpenCode says how it ended. */
export function useOpencodeAttempt(attemptId: string | null) {
  return useQuery({
    queryKey: ['opencode-attempt', attemptId],
    queryFn: () => api.get<OpencodeAttemptStatusDto>(attemptPath(attemptId!)),
    enabled: attemptId !== null,
    refetchInterval: (query) => (query.state.data && query.state.data.status !== 'pending' ? false : 2000),
    // An ended attempt is forgotten by the server: asking again would turn "complete" into "expired".
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
}

export function useCompleteOpencodeAttempt() {
  return useMutation({
    mutationFn: ({ attemptId, code }: { attemptId: string; code: string }) => api.post<void>(`${attemptPath(attemptId)}/complete`, { code }),
  })
}

export function cancelOpencodeAttempt(attemptId: string): void {
  // Leaving the dialog: nothing to show if OpenCode had already dropped it.
  void api.delete<void>(attemptPath(attemptId)).catch(() => undefined)
}

export function useDisconnectOpencodeCredential() {
  return useProviderMutation((credentialId: string) => api.delete<void>(credentialPath(credentialId)))
}

export function useActivateOpencodeCredential() {
  return useProviderMutation((credentialId: string) => api.post<void>(`${credentialPath(credentialId)}/activate`))
}

export function useRenameOpencodeCredential() {
  return useProviderMutation(({ credentialId, label }: { credentialId: string; label: string }) =>
    api.patch<void>(credentialPath(credentialId), { label }))
}

export function useSaveOpencodeCustomProvider() {
  return useProviderMutation(({ provider, key }: { provider: OpencodeCustomProviderDto; key?: string }) =>
    api.put<void>(customPath(provider.id), { provider, ...(key ? { key } : {}) }))
}

export function useRemoveOpencodeCustomProvider() {
  return useProviderMutation((id: string) => api.delete<void>(customPath(id)))
}

/** What each provider brings and what the model pickers offer of it (Models tab). */
export function useOpencodeProviderModels(enabled = true) {
  return useQuery({
    queryKey: PROVIDER_MODELS_KEY,
    queryFn: () => api.get<OpencodeProviderModelsListDto>('/api/opencode/provider-models'),
    enabled,
    // The server's catalog, which may start OpenCode: kept like the providers list.
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
}

/** Null offers every model of the provider again. The pickers follow at once: no OpenCode restarts. */
export function useSetOpencodeShownModels() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ provider, shown }: { provider: string; shown: string[] | null }) =>
      api.put<void>(`/api/opencode/provider-models/${encodeURIComponent(provider)}`, { shown }),
    // Not the providers list: rereading it would start OpenCode for nothing.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PROVIDER_MODELS_KEY })
      void queryClient.invalidateQueries({ queryKey: MODELS_KEY })
    },
  })
}

/** Asks an endpoint which models it serves, before it is saved. */
export function useProbeOpencodeEndpoint() {
  return useMutation({
    mutationFn: (input: { kind: OpencodeCustomKind; baseUrl: string; key?: string }) =>
      api.post<OpencodeEndpointModelsDto>('/api/opencode/endpoint-models', input),
  })
}

export type OpencodeAnswer = Record<string, string | number | boolean | string[]>

/** Whether a field shows, given what the others hold: OpenCode's `when` conditions. */
export function fieldVisible(field: OpencodeFormFieldDto, answer: OpencodeAnswer): boolean {
  return !field.hidden && field.when.every((when) => (answer[when.key] === when.value) === (when.op === 'eq'))
}

/** A form's starting values: each field's default, the first option of a closed choice. */
export function initialAnswer(fields: OpencodeFormFieldDto[]): OpencodeAnswer {
  const answer: OpencodeAnswer = {}
  for (const field of fields) {
    if (field.default !== null) answer[field.key] = field.default
    else if (field.type === 'boolean') answer[field.key] = false
    else if (field.type === 'multiselect') answer[field.key] = []
    else if (field.type === 'string' && field.options.length > 0 && !field.custom && field.required) answer[field.key] = field.options[0]!.value
  }
  return answer
}

/**
 * What to send: hidden fields keep their default, fields a condition hides are left out, numbers
 * typed as text become numbers. Null while a visible required field is empty.
 */
export function submittedAnswer(fields: OpencodeFormFieldDto[], answer: OpencodeAnswer): OpencodeAnswer | null {
  const sent: OpencodeAnswer = {}
  for (const field of fields) {
    const value = answer[field.key]
    if (field.hidden) {
      if (value !== undefined) sent[field.key] = value
      continue
    }
    if (!fieldVisible(field, answer)) continue
    const empty = value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
    if (empty) {
      if (field.required) return null
      continue
    }
    if ((field.type === 'number' || field.type === 'integer') && typeof value === 'string') {
      const number = Number(value)
      if (!Number.isFinite(number) || (field.type === 'integer' && !Number.isInteger(number))) return null
      sent[field.key] = number
    } else {
      sent[field.key] = typeof value === 'string' ? value.trim() : value
    }
  }
  return sent
}

/** A device code inside OpenCode's instructions ("Enter code: 6D96-40AE"), shown large and copyable. */
export function codeIn(instructions: string | null): string | null {
  return instructions ? /\bcode:?\s+([A-Z0-9]{3,}(?:-[A-Z0-9]{3,})+)\b/.exec(instructions)?.[1] ?? null : null
}

/** A provider ID from the name typed for it: what OpenCode prefixes its models with. */
export function providerIdFrom(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}
