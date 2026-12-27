import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useSyncExternalStore } from 'react'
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

export function usePullTab(projectId: string | null): [PullTab, (tab: PullTab) => void] {
  const scope = projectId ?? ''
  const tab = useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, () => tabs.get(scope) ?? 'review')
  return [tab, (next) => { tabs.set(scope, next); for (const listener of listeners) listener() }]
}

export interface PullLists {
  connected: boolean
  hiddenBySso: boolean
  /** Null while it has not been asked for: every repository is only read when someone looks. */
  pulls: Record<PullTab, PullRequestSummaryDto[] | null>
  unreadable: string[]
  truncated: string[]
  repo: string | null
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
    }
  }, [source, projectId, open.data, inbox.data])
  const failed = source.error ?? (tab === 'all' ? open.error : null)
  return { lists, error: failed, retry: () => Promise.all([source.refetch(), tab === 'all' ? open.refetch() : null]) }
}

export interface PullGroup { key: string; name: string; project: ProjectDto | null; pulls: PullRequestSummaryDto[] }

/** By project, those of Sillage first; a repository without one goes under its own name. */
export function groupPulls(pulls: PullRequestSummaryDto[], projects: readonly ProjectDto[], query = ''): PullGroup[] {
  const wanted = query.trim().toLocaleLowerCase()
  const groups = new Map<string, PullGroup>()
  for (const pull of pulls) {
    const project = projects.find((entry) => entry.id === pull.projectId) ?? null
    const name = project?.name ?? pull.repo
    if (wanted && ![name, pull.repo, pull.title, pull.author ?? '', pull.branch, `#${pull.number}`].some((text) => text.toLocaleLowerCase().includes(wanted))) continue
    const key = project?.id ?? pull.repo.toLowerCase()
    const group = groups.get(key) ?? { key, name, project, pulls: [] }
    group.pulls.push(pull)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => Number(!a.project) - Number(!b.project) || a.name.localeCompare(b.name))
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
