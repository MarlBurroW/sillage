import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import type {
  AgentConfig, CommentPullRequestBody, MergePullRequestResult, OpenPullRequestsDto, ProjectDto, PullRequestDetailDto, PullRequestFileDto,
  PullRequestFilesDto, PullRequestInboxDto, PullRequestLinksDto, PullRequestRef, PullRequestSummaryDto,
  PullRequestWorktreeDto, ReviewPullRequestBody,
} from '@sillage/protocol'
import { api } from './api'
import { parseUnifiedDiff, type DiffHunk, type DiffLine } from './diff'
import { remarkKey, type ReviewRemark, type ReviewRemarks } from './diff-remarks'
import { useCreateConversation } from './conversations'
import { useTranslate, type MessageKey } from './i18n'
import { usePullRequests } from './pull-requests'
import { queryKeys } from './query-keys'
import { uuidv4 } from './uuid'
import { hasWords, typedWords } from './typed-words'

/**
 * Pull requests the account reads and answers itself. Sillage following one for a session is
 * `pull-requests.ts`.
 */

const root = '/api/pull-requests'
const keys = queryKeys.pullRequestInbox
/** GitHub announces nothing to Sillage here: the lists ask again while someone looks. */
const POLL_MS = 180_000

export function usePullRequestInbox(enabled = true) {
  return useQuery({
    queryKey: keys.waiting(),
    queryFn: ({ signal }) => api.get<PullRequestInboxDto>(root, signal),
    enabled,
    staleTime: 60_000,
    refetchInterval: POLL_MS,
  })
}

export function useOpenPullRequests(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: keys.open(projectId),
    queryFn: ({ signal }) => api.get<OpenPullRequestsDto>(`${root}/open${projectId ? `?${new URLSearchParams({ projectId })}` : ''}`, signal),
    enabled,
    staleTime: 60_000,
    refetchInterval: POLL_MS,
  })
}

const refPath = ({ owner, name, number }: PullRequestRef) => `${root}/${owner}/${name}/${number}`

export function usePullRequest(ref: PullRequestRef | null) {
  return useQuery({
    queryKey: keys.detail(ref),
    queryFn: ({ signal }) => api.get<PullRequestDetailDto>(refPath(ref!), signal),
    enabled: ref !== null,
    staleTime: 30_000,
    refetchInterval: POLL_MS,
  })
}

/** By commit: what a commit changes never does, and a new one brings its own files. */
export function usePullRequestFiles(ref: PullRequestRef, head: string | undefined) {
  return useQuery({
    queryKey: keys.files(ref, head),
    queryFn: ({ signal }) => api.get<PullRequestFilesDto>(`${refPath(ref)}/files`, signal),
    enabled: head !== undefined,
    staleTime: Infinity,
    // New commits must not close the review being written while their files load.
    placeholderData: (previous) => previous,
  })
}

/** Every list and the page, asked again from GitHub rather than from the server's last answer. */
export function useRefreshPullRequests() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await api.post<void>(`${root}/refresh`)
      await client.invalidateQueries({ queryKey: keys.root() })
    },
  })
}

function usePublish<Body, Result = void>(ref: PullRequestRef, action: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: Body) => api.post<Result>(`${refPath(ref)}/${action}`, body),
    // After a refusal too: new commits are the usual reason, and the page must show them.
    onSettled: () => client.invalidateQueries({ queryKey: keys.root() }),
  })
}

export const useCommentPullRequest = (ref: PullRequestRef) => usePublish<CommentPullRequestBody>(ref, 'comments')
export const useReviewPullRequest = (ref: PullRequestRef) => usePublish<ReviewPullRequestBody>(ref, 'reviews')
export const useMergePullRequest = (ref: PullRequestRef) => usePublish<{ head: string }, MergePullRequestResult>(ref, 'merge')

/** The session that opened a pull request, when Sillage follows it. */
export function usePullRequestSession(pull: Pick<PullRequestSummaryDto, 'repo' | 'number'>) {
  const { data } = usePullRequests({})
  return data?.find((watch) => watch.number === pull.number && watch.repo.toLowerCase() === pull.repo.toLowerCase()) ?? null
}

export const pullKey = (pull: Pick<PullRequestSummaryDto, 'repo' | 'number'>) => `${pull.repo.toLowerCase()}#${pull.number}`

export function pullRefOf(repo: string | null | undefined, number: string | undefined): PullRequestRef | null {
  const [owner, name] = repo?.split('/') ?? []
  return owner && name && number && /^[1-9]\d{0,9}$/.test(number) ? { owner, name, number: Number(number) } : null
}

/** Inside a project the pull request stays beside its column; elsewhere it opens in its own space. */
export const pullPath = (pull: Pick<PullRequestSummaryDto, 'repo' | 'number'>, projectId: string | null) =>
  projectId ? `/p/${projectId}/pulls/${pull.number}` : `/pulls/${pull.repo}/${pull.number}`

export const PULL_TABS = ['review', 'mine', 'all'] as const
export type PullTab = (typeof PULL_TABS)[number]

/** The tab outlives the list: on a phone each pull request opened replaces it. */
const tabs = new Map<string, PullTab>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const tell = () => { for (const listener of listeners) listener() }

export function usePullTab(projectId: string | null): [PullTab, (tab: PullTab) => void] {
  const scope = projectId ?? ''
  const tab = useSyncExternalStore(subscribe, () => tabs.get(scope) ?? 'review')
  return [tab, (next) => { tabs.set(scope, next); tell() }]
}

/** What a repository goes by in the column and in an address: its project, or its own name. */
export const placeOf = (pull: Pick<PullRequestSummaryDto, 'repo' | 'projectId'>) => pull.projectId ?? pull.repo.toLowerCase()

export const placePath = (place: string) => (place ? `/pulls?${new URLSearchParams({ repo: place })}` : '/pulls')

let keptPlace = ''

/**
 * The repository the list is kept to, empty for all of them. The list has it in its address; the
 * queue beside an open pull request, and the way back from it, find the one it was opened from.
 */
export function usePullPlace(): string {
  const { pathname, search } = useLocation()
  const kept = useSyncExternalStore(subscribe, () => keptPlace)
  const here = pathname === '/pulls' ? new URLSearchParams(search).get('repo') ?? '' : null
  useEffect(() => {
    if (here === null || here === keptPlace) return
    keptPlace = here
    tell()
  }, [here])
  return here ?? kept
}

export interface PullLists {
  connected: boolean
  hiddenBySso: boolean
  /** Null while it has not been asked for: every repository is only read when someone looks. */
  pulls: Record<PullTab, PullRequestSummaryDto[] | null>
  unreadable: string[]
  truncated: string[]
  repo: string | null
  /** Projects whose repository is on GitHub. */
  projects: string[]
}

/** Everything open in the projects, with what waits elsewhere: a repository absent from Sillage counts too. */
export function mergeLists(inbox: PullRequestInboxDto | undefined, open: OpenPullRequestsDto | undefined): PullRequestSummaryDto[] {
  const all = new Map([...(open?.pulls ?? []), ...(inbox?.toReview ?? []), ...(inbox?.mine ?? [])].map((pull) => [pullKey(pull), pull]))
  return [...all.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The lists of one project, or of everything the account sees. */
export function usePullLists(projectId: string | null, tab: PullTab) {
  const inbox = usePullRequestInbox(projectId === null)
  const open = useOpenPullRequests(projectId, projectId !== null || tab === 'all')
  const source = projectId ? open : inbox
  const lists = useMemo((): PullLists | null => {
    const { data } = source
    if (!data) return null
    const pulls = projectId && open.data
      ? { review: open.data.pulls.filter((pull) => pull.reason), mine: open.data.pulls.filter((pull) => pull.mine), all: open.data.pulls }
      : { review: inbox.data?.toReview ?? [], mine: inbox.data?.mine ?? [], all: open.data ? mergeLists(inbox.data, open.data) : null }
    return {
      connected: data.connected, hiddenBySso: data.hiddenBySso || Boolean(open.data?.hiddenBySso), pulls,
      unreadable: open.data?.unreadable ?? [], truncated: open.data?.truncated ?? [], repo: open.data?.repo ?? null,
      projects: inbox.data?.projects ?? [],
    }
  }, [source, projectId, open.data, inbox.data])
  const failed = source.error ?? (tab === 'all' ? open.error : null)
  const retry = () => Promise.all([source.refetch(), tab === 'all' ? open.refetch() : null])
  const asked = tab === 'all' ? [source, open] : [source]
  return {
    lists, error: failed, retry,
    /** The tab one looks at as a single request, in the shape of a TanStack query: what a page's state is told by. */
    query: {
      data: lists && (!lists.connected || lists.pulls[tab]) ? lists : undefined,
      error: failed, isError: failed !== null, refetch: retry,
      isFetching: asked.some((one) => one.isFetching),
      dataUpdatedAt: Math.min(...asked.map((one) => one.dataUpdatedAt)),
      errorUpdateCount: Math.max(...asked.map((one) => one.errorUpdateCount)),
    },
  }
}

export interface PullGroup { key: string; name: string; project: ProjectDto | null; pulls: PullRequestSummaryDto[] }

/** What a pull request is looked for by: its words, and those of where it is. */
function matches(pull: PullRequestSummaryDto, name: string, query: string): boolean {
  return hasWords(typedWords(query), name, pull.repo, pull.title, pull.author, pull.branch, `#${pull.number}`)
}

/** By project, those of Sillage first; a repository without one goes under its own name. */
export function groupPulls(pulls: PullRequestSummaryDto[], projects: readonly ProjectDto[], query = ''): PullGroup[] {
  const groups = new Map<string, PullGroup>()
  for (const pull of pulls) {
    const project = projects.find((entry) => entry.id === pull.projectId) ?? null
    const name = project?.name ?? pull.repo
    if (!matches(pull, name, query)) continue
    const key = project?.id ?? pull.repo.toLowerCase()
    const group = groups.get(key) ?? { key, name, project, pulls: [] }
    group.pulls.push(pull)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => Number(!a.project) - Number(!b.project) || a.name.localeCompare(b.name))
}

export interface PullSection {
  key: string
  /** What is expected of the reader, or the repository's name; neither where the page says it. */
  expects?: MessageKey
  name?: string
  project: ProjectDto | null
  pulls: PullRequestSummaryDto[]
}

const held = (pull: PullRequestSummaryDto) => pull.conflict || pull.checks === 'failure' || pull.decision === 'changesRequested'

/** What each tab is sorted by: what is asked of the reader, what is left to do on their own. */
const EXPECTED: Record<Exclude<PullTab, 'all'>, { key: MessageKey; holds: (pull: PullRequestSummaryDto) => boolean }[]> = {
  review: [
    { key: 'pulls.reason.requested', holds: (pull) => pull.reason === 'requested' },
    { key: 'pulls.reason.newCommits', holds: (pull) => pull.reason === 'newCommits' },
    { key: 'pulls.reason.team', holds: (pull) => pull.reason === 'team' },
  ],
  mine: [
    { key: 'pulls.group.fix', holds: held },
    { key: 'pulls.group.ready', holds: (pull) => !held(pull) && pull.decision === 'approved' && !pull.draft },
    { key: 'pulls.note.waiting', holds: (pull) => !held(pull) && (pull.decision !== 'approved' || pull.draft) },
  ],
}

/**
 * The list as a page shows it: by what is expected of the reader, or everything by repository.
 * `place` keeps it to one of them, whose name is then said once, by the page.
 */
export function pullSections(pulls: PullRequestSummaryDto[], { tab, projects, place = '', query = '' }: {
  tab: PullTab
  projects: readonly ProjectDto[]
  place?: string
  query?: string
}): PullSection[] {
  const here = place ? pulls.filter((pull) => placeOf(pull) === place) : pulls
  const groups = groupPulls(here, projects, query)
  if (tab === 'all') return groups.map((group) => (place ? { ...group, name: undefined } : group))
  const found = new Set(groups.flatMap((group) => group.pulls))
  return EXPECTED[tab].map(({ key, holds }) => ({ key, expects: key, project: null, pulls: here.filter((pull) => found.has(pull) && holds(pull)) }))
    .filter((section) => section.pulls.length > 0)
}

/** Every repository there is to look at: the projects', those only a request comes from, and the ones out of the token's reach. */
export function pullPlaces(lists: PullLists | null, projects: readonly ProjectDto[], place = ''): { projects: ProjectDto[]; repos: string[]; unreadable: string[] } {
  if (!lists) return { projects: [], repos: [], unreadable: [] }
  const repos = new Map<string, string>()
  for (const pulls of Object.values(lists.pulls)) for (const pull of pulls ?? []) if (!pull.projectId) repos.set(pull.repo.toLowerCase(), pull.repo)
  // Kept to one that has none left: it stays where it was chosen.
  if (place.includes('/') && !repos.has(place)) repos.set(place, place)
  return {
    projects: projects.filter((project) => lists.projects.includes(project.id)),
    repos: [...repos.values()].sort((a, b) => a.localeCompare(b)),
    unreadable: lists.unreadable,
  }
}

type Tone = 'caution' | 'critical' | 'positive' | 'neutral'

/** The one line worth reading under a title: why it waits on the reader, or what holds their own back. */
export function pullNote(pull: PullRequestSummaryDto): { key: MessageKey; tone: Tone } | null {
  if (pull.reason) return { key: `pulls.reason.${pull.reason}`, tone: 'caution' }
  if (!pull.mine) return null
  if (pull.conflict) return { key: 'pulls.note.conflict', tone: 'critical' }
  if (pull.checks === 'failure') return { key: 'worktrees.pr.checks.failure', tone: 'critical' }
  if (pull.decision === 'changesRequested') return { key: 'pulls.note.changesRequested', tone: 'caution' }
  if (pull.decision === 'approved') return { key: 'pulls.note.approved', tone: 'positive' }
  return pull.decision === 'reviewRequired' ? { key: 'pulls.note.waiting', tone: 'neutral' } : null
}

/** GitHub sends the hunks alone; Git's own header is what tells the parser about the file. */
export function hunksOf(file: PullRequestFileDto): DiffHunk[] {
  return file.patch === null ? [] : parseUnifiedDiff(`diff --git a/${file.path} b/${file.path}\n${file.patch}`)[0]?.hunks ?? []
}

export const remarksKeyOf = (ref: PullRequestRef) => `sillage.pull.${ref.owner}/${ref.name}#${ref.number}`.toLowerCase()

export const sideOf = (line: DiffLine): 'old' | 'new' => (line.after === null ? 'old' : 'new')

/**
 * What a review sends of its remarks. GitHub refuses the whole review for one line its diff does
 * not hold, so a remark written before new commits moved its line leaves with the message instead.
 */
export function placeRemarks(files: PullRequestFileDto[], remarks: ReviewRemarks): { placed: ReviewRemark[]; stray: ReviewRemark[] } {
  const wanted = new Set(Object.values(remarks).map((remark) => remark.path))
  const present = new Set(files.filter((file) => wanted.has(file.path))
    .flatMap((file) => hunksOf(file).flatMap((hunk) => hunk.lines.map((line) => remarkKey(file.path, line)))))
  const order = new Map(files.map((file, index) => [file.path, index]))
  const sorted = Object.entries(remarks).sort(([, a], [, b]) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0)
    || (a.line.after ?? a.line.before ?? 0) - (b.line.after ?? b.line.before ?? 0))
  return {
    placed: sorted.filter(([key]) => present.has(key)).map(([, remark]) => remark),
    stray: sorted.filter(([key]) => !present.has(key)).map(([, remark]) => remark),
  }
}

export function reviewBody(message: string, stray: ReviewRemark[]): string {
  return [message.trim(), ...stray.map(({ path, line, comment }) => `\`${path}\`\n\`\`\`\`\n${line.text}\n\`\`\`\`\n${comment}`)].filter(Boolean).join('\n\n')
}

/** Cards and sessions of Sillage on this pull request. */
export function usePullRequestLinks(ref: PullRequestRef) {
  return useQuery({
    queryKey: keys.links(ref),
    queryFn: ({ signal }) => api.get<PullRequestLinksDto>(`${refPath(ref)}/links`, signal),
    staleTime: 15_000,
  })
}

/** Both ends show it: the pull request's page, and the card. */
export function useLinkPullRequestCard() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ ref, cardId, remove = false }: { ref: PullRequestRef; cardId: string; remove?: boolean }) =>
      remove ? api.delete<void>(`${refPath(ref)}/cards/${cardId}`) : api.post<void>(`${refPath(ref)}/cards`, { cardId }),
    onSuccess: (_, { ref }) => Promise.all([
      client.invalidateQueries({ queryKey: keys.links(ref) }),
      client.invalidateQueries({ queryKey: queryKeys.cards.root() }),
    ]),
  })
}

type Translate = ReturnType<typeof useTranslate>
export type PullTask = 'test' | 'fix'

/**
 * The first message of a session on a pull request. What its author wrote stays on GitHub, for the
 * agent to read as material: only the title is quoted here.
 */
export function handoffPrompt(t: Translate, { pull, task, tree, remarks, instruction }: {
  pull: Pick<PullRequestDetailDto, 'number' | 'title' | 'url' | 'author' | 'branch'>
  task: PullTask
  tree: Pick<PullRequestWorktreeDto, 'branch' | 'head'>
  remarks: ReviewRemarks
  instruction: string
}): string {
  const wanted = task === 'fix' ? Object.values(remarks) : []
  return [
    t('pulls.handoff.prompt.about', { number: pull.number, title: pull.title.replace(/\s+/g, ' '), author: pull.author ?? t('pulls.ghost'), url: pull.url, head: tree.head.slice(0, 10), local: tree.branch, branch: pull.branch }),
    t(`pulls.handoff.prompt.${task}`),
    wanted.length > 0 ? [t('pulls.handoff.prompt.remarks'), ...wanted.map(({ path, line, comment }) =>
      `- \`${path}:${line.after ?? line.before}\` \`${line.text.trim().replaceAll('`', '\'')}\`\n  ${comment.replaceAll('\n', '\n  ')}`)].join('\n') : '',
    instruction.trim(),
    t('pulls.handoff.prompt.rules'),
  ].filter(Boolean).join('\n\n')
}

/** Opens a worktree on the pull request's commit and starts a session there. The page stays: its review may be half written. */
export function useHandOffPull(refOf: PullRequestRef, projectId: string | null) {
  const t = useTranslate()
  const client = useQueryClient()
  const createConversation = useCreateConversation(projectId)
  return useMutation({
    mutationFn: async ({ pull, task, remarks, instruction, config, cardId }: {
      pull: PullRequestDetailDto; task: PullTask; remarks: ReviewRemarks; instruction: string; config: AgentConfig; cardId: string | null
    }) => {
      const tree = await api.post<PullRequestWorktreeDto>(`${refPath(refOf)}/worktree`)
      return createConversation.mutateAsync({
        agent: config.agent, config, worktreeId: tree.worktreeId, cardId,
        title: t(`pulls.handoff.session.${task}`, { title: `#${pull.number} ${pull.title}` }).slice(0, 200),
        firstMessage: { clientMessageId: uuidv4(), text: handoffPrompt(t, { pull, task, tree, remarks, instruction }), attachmentIds: [], mentions: [], skills: [] },
      })
    },
    // After a refusal too: the worktree may exist without its session.
    onSettled: () => {
      if (projectId) for (const family of [queryKeys.worktrees, queryKeys.worktreeStatus]) void client.invalidateQueries({ queryKey: family.ofProject(projectId) })
      return client.invalidateQueries({ queryKey: keys.links(refOf) })
    },
  })
}
