import type { ConversationDto, WorktreeStatusDto } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { translate } from '../../lib/i18n'
import { treeFigure } from '../../lib/worktrees'

export type LinkedSession = WorktreeStatusDto['conversations'][number] & { conversation: ConversationDto }

/** A line of the table: a tree with the sessions one can open from it. */
export interface TreeLine {
  tree: WorktreeStatusDto
  /** The most recently active first: they say best how far the work is. */
  sessions: LinkedSession[]
}

export function treeLine(tree: WorktreeStatusDto, byId: ReadonlyMap<string, ConversationDto>): TreeLine {
  return {
    tree,
    sessions: tree.conversations
      .flatMap((entry) => { const conversation = byId.get(entry.id); return conversation ? [{ ...entry, conversation }] : [] })
      .sort((a, b) => b.conversation.updatedAt - a.conversation.updatedAt),
  }
}

/** The last thing that happened there, dated: an edit still to commit, else the last commit. */
export function treeActivity(tree: WorktreeStatusDto): { at: number; words: string } | null {
  if (tree.lastEditAt) return { at: tree.lastEditAt, words: translate('worktrees.lastEdit', { when: relativeDate(tree.lastEditAt) }) }
  if (tree.lastCommitAt) return { at: tree.lastCommitAt, words: translate('worktrees.lastCommit', { when: relativeDate(tree.lastCommitAt) }) }
  return null
}

/** What it holds that the base lacks, and the other way round, in words. */
export function treeFacts(tree: WorktreeStatusDto): string[] {
  return ([['worktrees.modified', tree.modified], ['worktrees.untracked', tree.untracked], ['worktrees.ahead', tree.ahead], ['worktrees.behind', tree.behind], ['worktrees.kept', tree.kept]] as const)
    .flatMap(([of, count]) => (count > 0 ? [treeFigure(of, count)] : []))
}
