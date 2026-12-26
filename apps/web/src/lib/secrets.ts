import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { voiceSecrets, type Secret, type SecretListDto, type StoredSecretsDto } from '@sillage/protocol'
import { api } from './api'
import { useAppSettings } from './app-settings'
import { useTranslate } from './i18n'
import { queryKeys } from './query-keys'

/**
 * Instance secret storage. Hooks never read values because no route returns them: the API exposes
 * only names, dates, and usage locations. Management intentionally shows little; accept that rather
 * than pretend to display secrets.
 */

export function useSecrets(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.secrets.root(),
    queryFn: () => api.get<SecretListDto>('/api/secrets'),
    enabled,
  })
}

/**
 * Everything that takes the value of a secret. The server names the MCP servers and the added
 * agents; voice is neither, but deleting its key silences it just as surely.
 */
export function useSecretUsers(): (secret: Secret) => string[] {
  const t = useTranslate()
  const { data: settings } = useAppSettings()
  return ({ name, usedBy }) => [...usedBy, ...(settings && voiceSecrets(settings.voice).includes(name) ? [t('settings.section.voice')] : [])]
}

/**
 * Which of these names the store already holds. Open to every account, unlike the list: a form
 * that references secrets must know whether a value is still needed. Shares the list's cache key
 * so a write refreshes it too.
 */
export function useStoredSecrets(names: string[], enabled: boolean) {
  const sorted = [...names].sort()
  return useQuery({
    queryKey: queryKeys.secrets.stored(sorted),
    queryFn: () => api.post<StoredSecretsDto>('/api/secrets/check', { names: sorted }),
    enabled: enabled && sorted.length > 0,
  })
}

export function usePutSecret() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; value: string }) =>
      api.put<void>('/api/secrets', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.secrets.root() }),
  })
}

export function useDeleteSecret() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => api.delete<void>(`/api/secrets/${encodeURIComponent(name)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.secrets.root() }),
  })
}
