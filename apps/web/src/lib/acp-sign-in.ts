import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cliSettingsPath,
  type AcpAgentDto,
  type AcpAgentKey,
  type AcpAuthMethod,
  type AcpLaunch,
  type AcpSignInDto,
  type AcpSignInInputBody,
  type AgentKind,
  type StartAcpSignInBody,
} from '@sillage/protocol'
import { acpAgentPath, agentChecked, agentsChanged } from './acp-agents'
import { api } from './api'
import type { MessageKey } from './i18n'

/**
 * The sign-in of an added agent, shared by the instance and followed by an administrator
 * (docs/ACP-AGENTS.md). The server holds the attempt: this asks for it again and again, so that a phone
 * that left for its browser, or another device, finds it where it is.
 */

/** Says in the address that the sign-in is on screen: a conversation leads to it, and a reload comes back to it. */
export const SIGN_IN_PARAM = 'sign-in'

export const signInPath = (agent: AgentKind) => cliSettingsPath(agent, 'general', { [SIGN_IN_PARAM]: '1' })

const signInKey = (key: AcpAgentKey) => ['acp-sign-in', key]
const attemptPath = (key: AcpAgentKey) => `${acpAgentPath(key)}/sign-in`

/** Whether an attempt goes on, the check that ends it included. */
export const isSignInOpen = (attempt: AcpSignInDto | null | undefined): boolean =>
  attempt?.phase === 'running' || attempt?.phase === 'checking'

/** The last attempt, null without one. */
export function useAcpSignIn(key: AcpAgentKey) {
  const client = useQueryClient()
  return useQuery({
    queryKey: signInKey(key),
    queryFn: async ({ signal }) => {
      const attempt = await api.get<AcpSignInDto | null>(attemptPath(key), signal)
      // It ended meanwhile, with a check that every list shows.
      if (isSignInOpen(client.getQueryData<AcpSignInDto | null>(signInKey(key))) && !isSignInOpen(attempt)) void agentChecked(client, key)
      return attempt
    },
    // Unknown, it is asked for again too: a server that restarts would leave the button without its window.
    refetchInterval: ({ state: { data } }) => (data !== undefined && !isSignInOpen(data) ? false : data?.screen ? 500 : 2000),
    // A screen may show what was typed: it goes with the page.
    gcTime: 0,
  })
}

export function useStartAcpSignIn(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    /** `launch` is the definition to save first, when the command of the sign-in changed. */
    mutationFn: async ({ launch, ...body }: StartAcpSignInBody & { launch?: AcpLaunch }) => {
      if (launch) {
        await api.patch(acpAgentPath(key), { launch })
        // A sign-in is only proven for a definition that refused to open a session before it.
        await api.post(`${acpAgentPath(key)}/check`)
      }
      return api.post<AcpSignInDto>(attemptPath(key), body)
    },
    onSuccess: (attempt) => { client.setQueryData(signInKey(key), attempt) },
    onSettled: () => {
      // Refused because another one is running: that one is to be shown.
      void client.invalidateQueries({ queryKey: signInKey(key) })
      void agentsChanged(client)
    },
  })
}

/** Stops this attempt, or forgets it once it is over. Another one, begun elsewhere since, goes on and is shown. */
export function useEndAcpSignIn(key: AcpAgentKey, { startedAt }: AcpSignInDto) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<void>(`${attemptPath(key)}?startedAt=${startedAt}`),
    onSuccess: () => client.invalidateQueries({ queryKey: signInKey(key) }),
  })
}

/** Types in the terminal of the attempt, or gives it another size. */
export function useAcpSignInInput(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    // One at a time: a key may not overtake the one before it.
    scope: { id: `acp-sign-in-${key}` },
    mutationFn: (input: AcpSignInInputBody) => api.post<void>(`${attemptPath(key)}/input`, input),
    onSuccess: () => client.invalidateQueries({ queryKey: signInKey(key) }),
  })
}

/** Hands back the address the browser ended on. */
export function useAcpSignInCallback(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (url: string) => api.post<void>(`${attemptPath(key)}/callback`, { url }),
    onSuccess: () => client.invalidateQueries({ queryKey: signInKey(key) }),
  })
}

/** The method of this ID; undefined for the command an administrator gave, whose ID is empty. */
export const signInMethod = ({ handshake }: AcpAgentDto, methodId: string): AcpAuthMethod | undefined =>
  handshake?.authMethods.find(({ id }) => id === methodId)

/** Whether signing in may help: the agent lists a way to, or there is something to repair. */
export function offersSignIn({ state, launch, handshake, failure }: AcpAgentDto): boolean {
  switch (state) {
    case 'sign_in_required':
      return true
    case 'check_failed':
      return failure?.code !== 'acp_protocol_unsupported'
    case 'ready':
    // Its command was just changed, from the window of the sign-in too.
    case 'unchecked':
      return launch.signInArgs !== null || Boolean(handshake?.authMethods.length)
    default:
      return false
  }
}

/**
 * Where an attempt stands, in one sentence. "Signed in" is for those that went through the agent: a key is
 * only saved, since some agents (kimi) open a session with any, and so is a method no longer listed.
 */
export function signInStanding(agent: AcpAgentDto, { phase, proven, methodId }: AcpSignInDto): MessageKey {
  const kind = methodId === '' ? 'terminal' : signInMethod(agent, methodId)?.kind
  switch (phase) {
    case 'running':
      return 'acp.signIn.running'
    case 'checking':
      return 'acp.check.pending'
    case 'failed':
      return 'acp.signIn.failed'
    case 'done':
      return proven && (kind === 'agent' || kind === 'terminal') ? 'acp.signIn.done' : 'acp.signIn.saved'
  }
}
