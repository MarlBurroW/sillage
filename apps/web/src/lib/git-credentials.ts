import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { GitCredentialListDto, GitRepoListDto, ResolveGitAccessBody } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/**
 * Current account's Git forge access. As with secrets, hooks never read tokens because the API
 * never returns them. Here tokens produce something visible, the repository list, which is the
 * screen's only proof they work.
 */

const CREDENTIALS_KEY = ['git-credentials']

export const GITHUB_HOST = 'github.com'

/** A GitLab instance, by its usual host names: gitlab.com and the `gitlab.` of self-hosted ones. */
function isGitLab(host: string): boolean {
  return host === 'gitlab.com' || host.startsWith('gitlab.')
}

/**
 * Username a token is presented with, for a host's forge: GitLab expects `oauth2`, GitHub ignores
 * it. Null where the forge is unknown and the person must say (Bitbucket wants their own name).
 */
export function tokenUsername(host: string): string | null {
  if (host === GITHUB_HOST) return 'x-access-token'
  if (isGitLab(host)) return 'oauth2'
  return null
}

/**
 * The forge's page that creates a token, prefilled with the name and the scopes pushing needs
 * (`workflow` too on GitHub: a push that touches `.github/workflows` is refused without it).
 * Null for a forge whose page Sillage does not know.
 */
export function tokenCreationUrl(host: string): string | null {
  if (host === GITHUB_HOST) return 'https://github.com/settings/tokens/new?scopes=repo,workflow&description=Sillage'
  if (isGitLab(host)) return `https://${host}/-/user_settings/personal_access_tokens?name=Sillage&scopes=write_repository`
  return null
}

export function useGitCredentials(enabled = true) {
  return useQuery({
    queryKey: CREDENTIALS_KEY,
    queryFn: () => api.get<GitCredentialListDto>('/api/git-credentials'),
    enabled,
  })
}

/** Both the repository catalog and the watch setup saw the previous token. */
function refreshGitAccess(client: QueryClient) {
  void client.invalidateQueries({ queryKey: CREDENTIALS_KEY })
  void client.invalidateQueries({ queryKey: ['git-repos'] })
  void client.invalidateQueries({ queryKey: queryKeys.pullRequestPolicies.root() })
}

export function usePutGitCredential() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { host: string; username: string; token: string }) =>
      api.put<void>('/api/git-credentials', input),
    onSuccess: () => {
      refreshGitAccess(queryClient)
    },
  })
}

export function useDeleteGitCredential() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (host: string) =>
      api.delete<void>(`/api/git-credentials/${encodeURIComponent(host)}`),
    onSuccess: () => {
      refreshGitAccess(queryClient)
    },
  })
}

/**
 * Repositories accessible with the GitHub token, filtered by query. Server-side filtering uses a
 * cached list, allowing per-keystroke queries without exhausting GitHub API quota. Cache results
 * per query, with each typed query a separate key.
 */
export function useGitRepos(query: string, enabled: boolean) {
  return useQuery({
    queryKey: ['git-repos', query],
    queryFn: () =>
      api.get<GitRepoListDto>(
        `/api/git-credentials/${GITHUB_HOST}/repos?q=${encodeURIComponent(query)}`,
      ),
    enabled,
    // Server cache lasts five minutes; a longer client cache would only show older data than a new
    // query could return.
    staleTime: 60_000,
    // Keep previous results visible while typing or the list flashes empty between letters.
    placeholderData: (previous) => previous,
  })
}

/**
 * Answers an agent's request for git access from its card: the token goes into the account's Git
 * access for that host (the server takes the host from the request), or the request is declined.
 */
export function useResolveGitAccess(conversationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ requestId, ...body }: ResolveGitAccessBody & { requestId: string }) =>
      api.post<void>(`/api/conversations/${encodeURIComponent(conversationId)}/git-access/${encodeURIComponent(requestId)}`, body),
    onSuccess: (_, { outcome }) => {
      if (outcome !== 'added') return
      refreshGitAccess(queryClient)
    },
  })
}
