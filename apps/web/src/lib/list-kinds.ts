import type { QueryKey } from '@tanstack/react-query'
import type { ListKind } from '@sillage/protocol'
import { queryKeys } from './query-keys'

/**
 * The query families that show each kind of list change. The server names what it wrote; which
 * views show that data is the client's to know, so a session's change also rereads the cards that
 * list their sessions and the projects that count them.
 */
const FAMILIES: Record<ListKind, readonly QueryKey[]> = {
  conversations: [
    queryKeys.conversations.root(),
    // The open thread's header reflects renames, archiving or deletion made elsewhere.
    queryKeys.conversation.root(),
    queryKeys.worktreeStatus.root(),
    queryKeys.cards.root(),
    // A tag names the session that created it by its current title, or not at all once deleted.
    queryKeys.cardTags.root(),
    queryKeys.projects.root(),
    // One resumed, or written in, no longer waits to be resumed.
    queryKeys.restartResumes.root(),
  ],
  projects: [queryKeys.projects.root()],
  folders: [queryKeys.projectFolders.root()],
  cards: [
    queryKeys.cards.root(),
    queryKeys.cardTags.root(),
    // A session's row and header name its card, and a project counts its cards per column.
    queryKeys.conversations.root(),
    queryKeys.conversation.root(),
    queryKeys.projects.root(),
  ],
  topics: [queryKeys.topics.root()],
  schedules: [queryKeys.schedules.root()],
  pullRequestWatches: [queryKeys.pullRequestWatches.root()],
  pullRequestPolicies: [queryKeys.pullRequestPolicies.root()],
  reviewGuides: [queryKeys.reviewGuides.root()],
  actions: [queryKeys.actions.root()],
}

/** Every family a list signal may concern, in the order an unnamed change rereads them. */
const ALL: readonly QueryKey[] = [
  queryKeys.conversations.root(), queryKeys.projects.root(), queryKeys.schedules.root(), queryKeys.actions.root(),
  queryKeys.worktreeStatus.root(), queryKeys.projectFolders.root(), queryKeys.cards.root(), queryKeys.cardTags.root(),
  queryKeys.topics.root(), queryKeys.conversation.root(), queryKeys.pullRequestWatches.root(), queryKeys.pullRequestPolicies.root(),
  queryKeys.reviewGuides.root(), queryKeys.restartResumes.root(),
]

/**
 * What to reread for the kinds of one or more list signals. No kinds (a server before them, or a
 * change it could not name) rereads everything, and so does a kind this client does not know: a
 * newer server may name data an older tab still shows under one of its families.
 */
export function listFamilies(kinds: readonly string[] | undefined): readonly QueryKey[] {
  if (!kinds || kinds.length === 0 || kinds.some((kind) => !Object.hasOwn(FAMILIES, kind))) return ALL
  const families = new Map<string, QueryKey>()
  for (const kind of kinds) {
    for (const key of FAMILIES[kind as ListKind]) families.set(String(key[0]), key)
  }
  return [...families.values()]
}
