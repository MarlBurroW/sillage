import { stat } from 'node:fs/promises'
import type { Db } from '@sillage/db'
import { resolveRealInside } from './workspace.js'
import { readableConversation } from './conversations/access.js'
import { linkedWorktreePaths } from './worktrees/linked.js'
import { notFound } from './http/errors.js'
import { previousProjectRoots } from './conversations/project-transfer.js'
import { conversationOutputsFile, isConversationOutputsPath } from './conversations/outputs.js'

/**
 * Shared by conversation previews and exports; linked worktrees retain their real-path boundary.
 * A path into a conversation outputs folder (`outputsRoot`) is answered by that folder's own access
 * rule and nothing else, even when a workspace happens to contain the data directory.
 */
export async function workspaceImagePath(db: Db, root: string, conversationId: string | null, userId: string, path: string, outputsRoot: string): Promise<string> {
  if (isConversationOutputsPath(outputsRoot, path)) {
    const output = await conversationOutputsFile(db, outputsRoot, userId, path)
    if (output) return output
    throw notFound('file_not_found', 'File not found.')
  }
  const existing = async (directory: string): Promise<string | null> => {
    try {
      const absolute = await resolveRealInside(directory, path)
      return (await stat(absolute)).isFile() ? absolute : null
    } catch { return null }
  }
  const primary = await existing(root)
  if (primary) return primary
  if (conversationId) {
    const conversation = readableConversation(db, conversationId, userId)
    if (conversation.projectId) {
      const roots = [...linkedWorktreePaths(db, conversationId, conversation.projectId), ...previousProjectRoots(db, conversationId, userId)]
      const matches = [...new Set((await Promise.all(roots.map(existing))).filter(entry => entry !== null))]
      if (matches.length === 1) return matches[0]!
    }
  }
  throw notFound('file_not_found', 'File not found.')
}
