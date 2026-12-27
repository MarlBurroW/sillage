import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BrowserAgentAccessDto,
  BrowserSigninsDto,
  KeepBrowserSigninsDto,
  BrowserClientMessage,
  BrowserCookieImportResultDto,
  BrowserDto,
  BrowserLaunchCode,
  BrowserListDto,
  BrowserProfileDto,
  BrowserProfileListDto,
  BrowserProfileSiteDto,
  BrowserProfileSiteListDto,
  BrowserSiteCookieDto,
  UpdateBrowserProfileSiteBody,
  BrowserServerMessage,
  BrowserStatusDto,
  BrowserSuggestionListDto,
  ConversationBrowserProfilesDto,
  CreateBrowserProfileBody,
  InstallBrowserBody,
  UpdateBrowserProfileBody,
} from '@sillage/protocol'
import { api, ApiRequestError } from './api'
import { downloadText } from './download'
import type { MessageKey, translate } from './i18n'

/**
 * Agent browsers (card #112) and browser profiles (card #215): data and the live connection.
 * Screens decide how to show them: the conversation panel, the Services list, the thread
 * shortcut, the profile screens.
 */

/** Whose browser a view or an action is about: a conversation's, or a profile's. */
export type BrowserTarget = { kind: 'conversation'; conversationId: string } | { kind: 'profile'; profileId: string }

function browserBase(target: BrowserTarget): string {
  return target.kind === 'conversation' ? `/api/conversations/${target.conversationId}/browser` : `/api/browser-profiles/${target.profileId}/browser`
}

/** The screen where a profile's browser is watched and signed in to. */
export function browserProfilePath(profileId: string): string {
  return `/browser-profiles/${profileId}`
}

/** A site's icon, fetched and kept by the daemon: `host` as in an address (`www.github.com`). */
export function faviconUrl(host: string): string {
  return `/api/browser-favicons?host=${encodeURIComponent(host.toLowerCase())}`
}

/** The host of an address, for its icon; null for a blank or internal page. */
export function hostOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.host.toLowerCase() : null
  } catch {
    return null
  }
}

/** The browser a conversation's agent works in: its own, or the profile's it is connected to. */
export function browserOfConversation(browsers: BrowserDto[] | undefined, conversationId: string): BrowserDto | undefined {
  return browsers?.find((entry) => entry.conversationId === conversationId)
    ?? browsers?.find((entry) => entry.agentConversationIds.includes(conversationId))
}

/** The target of a running browser from the Services list. */
export function targetOf(browser: BrowserDto): BrowserTarget {
  return browser.profile ? { kind: 'profile', profileId: browser.profile.id } : { kind: 'conversation', conversationId: browser.conversationId ?? '' }
}

/** An error of the server about a browser: its code, and its English message. */
export interface BrowserError {
  code: string
  message: string
}

const LAUNCH_ERRORS: Record<BrowserLaunchCode, MessageKey> = {
  too_many_browsers: 'browser.error.tooMany',
  no_engine: 'browser.error.noEngine',
  engine_outdated: 'browser.error.engineOutdated',
  engine_exited: 'browser.error.engineExited',
  start_timeout: 'browser.error.startTimeout',
  profile_busy: 'browser.error.profileBusy',
  data_unwritable: 'browser.error.dataUnwritable',
  no_sandbox: 'browser.error.noSandbox',
  missing_libraries: 'browser.error.missingLibraries',
  shutting_down: 'browser.error.shuttingDown',
}

const ERRORS: Record<string, MessageKey> = {
  ...LAUNCH_ERRORS,
  browser_crashed: 'browser.error.crashed',
  page_crashed: 'browser.error.pageCrashed',
  navigation_failed: 'browser.error.navigation',
  profile_forbidden: 'browser.error.profileForbidden',
  tab_of_conversation: 'browser.error.tabOfConversation',
}

/** Those about a page of a running browser; any other says why there is no browser. */
const OF_A_PAGE: readonly string[] = ['page_crashed', 'navigation_failed', 'tab_of_conversation', 'browser_command_failed']

/** Those whose message names what to fix on the machine: a version, a path, a library, Chromium's own words. */
const DETAILED: readonly string[] = ['engine_outdated', 'engine_exited', 'data_unwritable', 'no_sandbox', 'missing_libraries'] satisfies BrowserLaunchCode[]

/**
 * A browser's error in the interface's language, with the server's message as a detail where it
 * says more. An unknown code gives the message itself (audit of card #234, n°13).
 */
export function browserError({ code, message }: BrowserError, t: typeof translate): { text: string; detail: string | null } {
  const key = ERRORS[code]
  if (!key) return { text: message, detail: null }
  return { text: t(key, { detail: message }), detail: DETAILED.includes(code) ? message : null }
}

/** Why a request failed when it is for want of its browser, which did not open; null for another reason. */
export function launchError(error: unknown): BrowserError | null {
  return error instanceof ApiRequestError && Object.hasOwn(LAUNCH_ERRORS, error.code) ? { code: error.code, message: error.message } : null
}

const STATUS_KEY = ['browser-status']
const LIST_KEY = ['browsers']

export function useBrowserStatus() {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api.get<BrowserStatusDto>('/api/browser/status'),
    // Follow an install while it runs; otherwise the status only changes when someone acts.
    refetchInterval: (query) => (query.state.data?.installing ? 1000 : false),
  })
}

export function useInstallBrowser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: InstallBrowserBody | void) => api.post<BrowserStatusDto>('/api/browser/install', body ?? {}),
    onSuccess: (status) => {
      queryClient.setQueryData(STATUS_KEY, status)
      void queryClient.invalidateQueries({ queryKey: AGENT_ACCESS_KEY })
    },
  })
}

const AGENT_ACCESS_KEY = ['browser-agent-access'] as const

/**
 * Whether a conversation's agent can act in the browser its panel shows (card #234). Polled while
 * something is about to change by itself (an installation, a session handed the tools), slowly
 * otherwise: the family's switch or a session's start change it without telling this screen.
 */
export function useBrowserAgentAccess(conversationId: string | null) {
  return useQuery({
    queryKey: [...AGENT_ACCESS_KEY, conversationId],
    queryFn: () => api.get<BrowserAgentAccessDto>(`/api/conversations/${conversationId}/browser/agent-access`),
    enabled: conversationId !== null,
    refetchInterval: (query) => (query.state.data?.reason === 'installing' ? 1500 : 10_000),
  })
}

/** Hands the browser tools to the conversation's running session, which started without them. */
export function useGiveBrowserAccess(conversationId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<BrowserAgentAccessDto>(`/api/conversations/${conversationId}/browser/agent-access`),
    onSuccess: (access) => queryClient.setQueryData([...AGENT_ACCESS_KEY, conversationId], access),
  })
}

/** Open browsers visible to this account; polled because they open and close as agents work. */
export function useBrowsers() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api.get<BrowserListDto>('/api/browsers'),
    refetchInterval: 5000,
    select: (data) => data.browsers,
  })
}

export function useCloseBrowser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (target: BrowserTarget) => api.delete<void>(browserBase(target)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
      void queryClient.invalidateQueries({ queryKey: PROFILES_KEY })
    },
  })
}

const PROFILES_KEY = ['browser-profiles']
const PANEL_PROFILES_KEY = ['conversation-browser-profiles']

/** What a conversation's panel may open its browser in, and the profile it works in now. */
export function useConversationBrowserProfiles(conversationId: string | null) {
  return useQuery({
    queryKey: [...PANEL_PROFILES_KEY, conversationId],
    queryFn: () => api.get<ConversationBrowserProfilesDto>(`/api/conversations/${conversationId}/browser/profiles`),
    enabled: conversationId !== null,
  })
}

/**
 * Points a conversation's browser, its agent's included, at a profile (null: its own) and with
 * `open` starts it. Its live views reconnect to that browser by themselves.
 */
export function useSetConversationBrowserProfile(conversationId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { profileId: string | null; open: boolean }) => api.put<{ current: string | null }>(`/api/conversations/${conversationId}/browser/profile`, body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: PANEL_PROFILES_KEY })
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })
}

/** Personal profiles with `null`, or a project's. `running` changes as browsers open and close. */
export function useBrowserProfiles(projectId: string | null) {
  return useQuery({
    queryKey: [...PROFILES_KEY, projectId],
    queryFn: () => api.get<BrowserProfileListDto>(projectId ? `/api/browser-profiles?projectId=${encodeURIComponent(projectId)}` : '/api/browser-profiles'),
    refetchInterval: 10_000,
    select: (data) => data.profiles,
  })
}

export function useBrowserProfile(profileId: string, enabled = true) {
  return useQuery({
    queryKey: [...PROFILES_KEY, 'one', profileId],
    queryFn: () => api.get<BrowserProfileDto>(`/api/browser-profiles/${profileId}`),
    enabled,
    // Scheduled site visits change how many sites need the person.
    refetchInterval: 30_000,
  })
}

/**
 * Sites the conversation's own browser looks signed in to, while it runs (card #234): what the
 * panel offers to keep in a profile before the browser closes and forgets them.
 */
export function useConversationSignins(conversationId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['conversation-browser-signins', conversationId],
    queryFn: () => api.get<BrowserSigninsDto>(`/api/conversations/${conversationId}/browser/signins`),
    enabled: conversationId !== null && enabled,
    refetchInterval: 5000,
    select: (data) => data.sites,
  })
}

/**
 * Keeps the chosen sign-ins of a conversation's own browser in a profile, a new one created first
 * when named; the conversation then works in that profile, on the page it showed.
 */
export function useKeepSignins(conversationId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ domains, profileId, newProfileName }: { domains: string[]; profileId: string | null; newProfileName: string | null }) => {
      const target = profileId ?? (await api.post<BrowserProfileDto>('/api/browser-profiles', { name: newProfileName ?? '' })).id
      return api.post<KeepBrowserSigninsDto>(`/api/conversations/${conversationId}/browser/keep-signins`, { profileId: target, domains })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: PROFILES_KEY })
      void queryClient.invalidateQueries({ queryKey: PANEL_PROFILES_KEY })
      void queryClient.invalidateQueries({ queryKey: ['conversation-browser-signins', conversationId] })
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })
}

/** Answers an agent's request to sign in: done, or not now; the agent gets the answer as a message. */
export function useResolveBrowserSignin(conversationId: string) {
  return useMutation({
    mutationFn: ({ requestId, outcome }: { requestId: string; outcome: 'done' | 'dismissed' }) =>
      api.post<void>(`/api/conversations/${encodeURIComponent(conversationId)}/browser/signin/${encodeURIComponent(requestId)}`, { outcome }),
  })
}

export function useCreateBrowserProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Partial<CreateBrowserProfileBody> & { name: string }) => api.post<BrowserProfileDto>('/api/browser-profiles', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROFILES_KEY }),
  })
}

export function useUpdateBrowserProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateBrowserProfileBody & { id: string }) => api.patch<BrowserProfileDto>(`/api/browser-profiles/${id}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROFILES_KEY }),
  })
}

export function useDeleteBrowserProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/browser-profiles/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PROFILES_KEY })
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
    },
  })
}

const SITES_KEY = ['browser-profile-sites']

/**
 * A profile's followed sites. Polled while one is being visited (its row shows it), slowly
 * otherwise: scheduled visits change statuses without anyone acting.
 */
export function useBrowserProfileSites(profileId: string, enabled = true) {
  return useQuery({
    queryKey: [...SITES_KEY, profileId],
    queryFn: () => api.get<BrowserProfileSiteListDto>(`/api/browser-profiles/${profileId}/sites`),
    enabled,
    refetchInterval: (query) => (query.state.data?.sites.some((site) => site.refreshing) ? 1500 : 30_000),
  })
}

function useSiteMutation<T, R>(fn: (args: T) => Promise<R>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SITES_KEY })
      void queryClient.invalidateQueries({ queryKey: PROFILES_KEY })
    },
  })
}

export function useAddBrowserProfileSite(profileId: string) {
  return useSiteMutation((url: string) => api.post<BrowserProfileSiteDto>(`/api/browser-profiles/${profileId}/sites`, { url }))
}

export function useUpdateBrowserProfileSite(profileId: string) {
  return useSiteMutation(({ id, ...body }: UpdateBrowserProfileSiteBody & { id: string }) => api.patch<BrowserProfileSiteDto>(`/api/browser-profiles/${profileId}/sites/${id}`, body))
}

/** Stops following a site; with `signOut`, also signs the profile out of it. */
export function useDeleteBrowserProfileSite(profileId: string) {
  return useSiteMutation(({ id, signOut }: { id: string; signOut: boolean }) => api.delete<void>(`/api/browser-profiles/${profileId}/sites/${id}${signOut ? '?signOut=1' : ''}`))
}

/** Visits the site now; resolves with what the visit found. */
export function useRefreshBrowserProfileSite(profileId: string) {
  return useSiteMutation((id: string) => api.post<BrowserProfileSiteDto>(`/api/browser-profiles/${profileId}/sites/${id}/refresh`))
}

/** The site's cookies, read from the profile's browser (which this starts), for choosing the session one. */
export function useBrowserSiteCookies(profileId: string, siteId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...SITES_KEY, profileId, siteId, 'cookies'],
    queryFn: () => api.get<{ cookies: BrowserSiteCookieDto[] }>(`/api/browser-profiles/${profileId}/sites/${siteId}/cookies`),
    enabled,
    select: (data) => data.cookies,
  })
}

/**
 * What the address bar offers for typed text in a profile's browser: followed sites and pages
 * opened before. The previous list stays while the next arrives, so it does not flicker.
 */
export function useBrowserSuggestions(profileId: string | null, typed: string, enabled: boolean) {
  return useQuery({
    queryKey: ['browser-suggestions', profileId, typed],
    queryFn: () => api.get<BrowserSuggestionListDto>(`/api/browser-profiles/${profileId}/suggestions?q=${encodeURIComponent(typed)}`),
    enabled: enabled && profileId !== null,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    select: (data) => data.suggestions,
  })
}

const HISTORY_KEY = ['browser-profile-history']

export function useBrowserHistoryCount(profileId: string, enabled = true) {
  return useQuery({
    queryKey: [...HISTORY_KEY, profileId],
    queryFn: () => api.get<{ count: number }>(`/api/browser-profiles/${profileId}/history`),
    enabled,
    select: (data) => data.count,
  })
}

export function useClearBrowserHistory(profileId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<void>(`/api/browser-profiles/${profileId}/history`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: HISTORY_KEY })
      void queryClient.invalidateQueries({ queryKey: ['browser-suggestions'] })
    },
  })
}

/**
 * Saves the profile's cookies as a Cookie-Editor file. Read here rather than opened as a download:
 * its browser has to start, and an address that fails takes the place of the whole interface.
 */
export function useExportBrowserCookies(profile: Pick<BrowserProfileDto, 'id' | 'name'>) {
  return useMutation({
    mutationFn: () => api.get<unknown[]>(`/api/browser-profiles/${profile.id}/cookies/export`),
    onSuccess: (cookies) => downloadText(`${profile.name}-cookies.json`, JSON.stringify(cookies, null, 2), 'application/json'),
  })
}

/** Adds the cookies of a file (Cookie-Editor or Playwright JSON, already parsed) to the profile. */
export function useImportBrowserCookies(profileId: string) {
  return useSiteMutation((cookies: unknown[]) => api.post<BrowserCookieImportResultDto>(`/api/browser-profiles/${profileId}/cookies/import`, { cookies }))
}

/** Why following or changing a site failed: the server's refusal code, which the screen words. */
export function siteSaveFailure(error: unknown): string | null {
  if (!error) return null
  return error instanceof ApiRequestError ? error.code : 'failed'
}

/** Why saving a profile failed, for the dialog's field. */
export function profileSaveFailure(error: unknown): 'taken' | 'homeUrl' | 'failed' | null {
  if (!error) return null
  if (!(error instanceof ApiRequestError)) return 'failed'
  if (error.code === 'browser_profile_name_taken') return 'taken'
  // The validation names the refused field: a home page that is not a web address.
  return error.code === 'validation_failed' && error.message.includes('homeUrl') ? 'homeUrl' : 'failed'
}

interface BrowserFrame {
  /** Object URL of the latest JPEG; replaced (and the previous one revoked) at each frame. */
  url: string
  /** Page size in CSS pixels, to map pointer positions back onto the page. */
  width: number
  height: number
}

interface BrowserLive {
  connected: boolean
  browser: BrowserDto | null
  /** With no browser: whether one is on its way; null until the server says. */
  starting: boolean | null
  watching: string | null
  frame: BrowserFrame | null
  /** The last error, until a frame arrives, what it is about is over or the next try forgets it. */
  error: BrowserError | null
  forgetError: () => void
  /** Whether the last click left a text field focused; `seq` changes on every report. */
  editable: { value: boolean; seq: number } | null
  /** The watched tab is loading a page. */
  loading: boolean
  send: (message: BrowserClientMessage) => void
  /** The text selected in the watched page, read from the browser on the server. */
  selection: () => Promise<string>
}

/**
 * Live view of a browser. Frames arrive only while the page repaints; the socket stays open while
 * mounted so a browser the agent opens later appears without reloading. Connecting to a profile's
 * view starts its browser.
 */
export function useBrowserLive(target: BrowserTarget): BrowserLive {
  const path = target.kind === 'conversation' ? `/api/conversations/${target.conversationId}/browser/live` : `/api/browser-profiles/${target.profileId}/live`
  const [connected, setConnected] = useState(false)
  const [browser, setBrowser] = useState<BrowserDto | null>(null)
  const [starting, setStarting] = useState<boolean | null>(null)
  const [watching, setWatching] = useState<string | null>(null)
  const [frame, setFrame] = useState<BrowserFrame | null>(null)
  const [error, setError] = useState<BrowserError | null>(null)
  const [editable, setEditable] = useState<BrowserLive['editable']>(null)
  const [loading, setLoading] = useState(false)
  const socket = useRef<WebSocket | null>(null)
  // Copies waiting for the page's selection, answered in order.
  const copies = useRef<Array<(text: string) => void>>([])

  useEffect(() => {
    let closed = false
    let retry: ReturnType<typeof setTimeout> | null = null
    let current: string | null = null
    const pendingCopies = copies.current

    const clearPage = () => {
      if (current) URL.revokeObjectURL(current)
      current = null
      setFrame(null)
      setEditable(null)
      setLoading(false)
    }
    const connect = () => {
      let tab: string | null = null
      let first = true
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`)
      socket.current = ws
      ws.onopen = () => { if (!closed) setConnected(true) }
      ws.onmessage = (event) => {
        if (closed) return
        const message = JSON.parse(String(event.data)) as BrowserServerMessage
        if (message.t === 'state') {
          setBrowser(message.browser)
          setStarting(message.starting === true)
          setWatching(message.watching)
          // Over with the connection that told it (the server may have restarted since), and with
          // the browser or the lack of one it is about.
          const changed = tab !== message.watching
          const fresh = first || (changed && message.browser !== null)
          if (first || changed) clearPage()
          tab = message.watching
          setError((last) => (last && !fresh && OF_A_PAGE.includes(last.code) === (message.browser !== null) ? last : null))
          first = false
        } else if (message.t === 'frame') {
          if (!tab || (message.targetId && message.targetId !== tab)) return
          const bytes = Uint8Array.from(atob(message.data), (char) => char.charCodeAt(0))
          const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
          if (current) URL.revokeObjectURL(current)
          current = url
          setFrame({ url, width: message.width, height: message.height })
          setError(null)
        } else if (message.t === 'editable') {
          setEditable((previous) => ({ value: message.value, seq: (previous?.seq ?? 0) + 1 }))
        } else if (message.t === 'loading') {
          setLoading(message.value)
        } else if (message.t === 'clipboard') {
          pendingCopies.shift()?.(message.text)
        } else {
          setError({ code: message.code, message: message.message })
          setStarting(false)
        }
      }
      ws.onclose = (event) => {
        if (closed) return
        clearPage()
        setConnected(false)
        for (const resolve of pendingCopies.splice(0)) resolve('')
        // Refused (a profile this person may not use): asked again slowly, the conversation may
        // go back to its own browser; the refusal stays on screen meanwhile.
        retry = setTimeout(connect, event.code === 4403 ? 15_000 : 2000)
      }
    }
    connect()
    return () => {
      closed = true
      if (retry) clearTimeout(retry)
      socket.current?.close()
      socket.current = null
      for (const resolve of pendingCopies.splice(0)) resolve('')
      clearPage()
      setConnected(false)
      setWatching(null)
      setBrowser(null)
      setStarting(null)
      setError(null)
    }
  }, [path])

  const forgetError = useCallback(() => setError(null), [])

  const hasFrame = frame !== null
  const send = useCallback((message: BrowserClientMessage) => {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN) return
    if (!hasFrame && (message.t === 'mouse' || message.t === 'wheel' || message.t === 'text' || message.t === 'key')) return
    // Bind page actions to the tab that rendered this handler, even if a popup opened in transit.
    switch (message.t) {
      case 'watch':
      case 'control':
      case 'open':
      case 'newTab':
      case 'closeTab':
        ws.send(JSON.stringify(message))
        return
      default:
        ws.send(JSON.stringify({ ...message, watching }))
    }
  }, [watching, hasFrame])

  const selection = useCallback(() => new Promise<string>((resolve) => {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN) {
      resolve('')
      return
    }
    copies.current.push(resolve)
    ws.send(JSON.stringify({ t: 'copy', watching } satisfies BrowserClientMessage))
  }), [watching])

  return { connected, browser, starting, watching, frame, error, forgetError, editable, loading, send, selection }
}
