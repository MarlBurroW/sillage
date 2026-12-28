import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import { isMockupPath, MAX_ATTACHMENT_BYTES, MAX_MOCKUP_BYTES, type JournalEntry } from '@sillage/protocol'
import { isUnder } from '../agents/paths.js'
import { canReadConversation } from '../conversations/access.js'
import { conversationOutputsDir, conversationOutputsRoot, outputsConversation } from '../conversations/outputs.js'
import { conversationWorkspace, resolveConversationCwd, resolveInside } from '../workspace.js'
import { linkedWorktreePaths } from '../worktrees/linked.js'
import { messageFileTargets } from './markdown.js'

/** Keep the original directory and HTML keys: existing mockups and their cleanup still work. */
export function mockupsRoot(dataDir: string): string {
  return join(dataDir, 'conversation-mockups')
}

/** A lexical path inside the folder is not enough: a symlink can lead outside it. */
function inside(folder: string, path: string): { real: string; size: number } | null {
  try {
    const real = realpathSync(resolveInside(folder, path))
    if (!isUnder(realpathSync(folder), real)) return null
    const info = statSync(real)
    return info.isFile() ? { real, size: info.size } : null
  } catch {
    return null
  }
}

/** Images and HTML mockups as each message showed them, even if the agent edits the same file. */
export class MessageFileStore {
  constructor(private readonly db: Db, private readonly dataDir: string) {}

  /** Synchronous on purpose: the agent may edit the file as soon as its message is out. */
  observe({ conversationId, event }: JournalEntry): void {
    if (event.type !== 'message.completed' || event.role !== 'assistant') return
    try {
      const text = event.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n')
      const paths = messageFileTargets(text)
      if (!paths.length) return
      const conversation = this.db.select().from(conversations).where(eq(conversations.id, conversationId)).get()
      if (!conversation) return
      const cwd = resolveConversationCwd(this.db, conversation)
      const outputs = conversationOutputsRoot(this.dataDir)
      const own = conversationOutputsDir(outputs, conversationId)
      const realOutputs = existsSync(outputs) ? realpathSync(outputs) : outputs
      let linked: string[] | undefined
      // Bound synchronous image I/O on the journal thread. Excess files still get distinct live URLs.
      let remaining = 2 * MAX_ATTACHMENT_BYTES
      for (const path of paths) {
        const html = isMockupPath(path)
        const absolute = resolve(cwd, path)
        const source = outputsConversation(outputs, absolute)
        if (source && source !== conversationId) continue
        let file = source ? inside(own, absolute) : inside(cwd, path)
        if (!file && !source && !html && conversation.projectId) {
          // As in workspaceImagePath, never guess between worktrees with the same relative file.
          linked ??= linkedWorktreePaths(this.db, conversationId, conversation.projectId)
          const matches = linked.map(root => inside(root, path)).filter(match => match !== null)
          if (matches.length === 1) file = matches[0]!
        }
        if (!file) continue
        const { real, size } = file
        const owner = outputsConversation(realOutputs, real)
        if (owner && owner !== conversationId) continue
        try {
          if (size > (html ? MAX_MOCKUP_BYTES : Math.min(MAX_ATTACHMENT_BYTES, remaining))) continue
          mkdirSync(join(mockupsRoot(this.dataDir), conversationId), { recursive: true })
          // Multiple completions can extend one message. Preserve the first copy of each file.
          copyFileSync(real, this.copyPath(conversationId, event.messageId, html ? absolute : path),
            constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
          if (!html) remaining -= size
        } catch {
          // Missing, already copied or out of space: the route can still serve the current file.
        }
      }
    } catch {
      // A listener must never make the journal append fail.
    }
  }

  /** A fork may cite the original conversation's outputs, but only its readers can use its copies. */
  frozen(conversationId: string, userId: string, messageId: string | undefined, path: string): string | null {
    const cwd = conversationWorkspace(this.db, conversationId, userId)
    if (!messageId) return null
    const absolute = resolve(cwd, path)
    const source = outputsConversation(conversationOutputsRoot(this.dataDir), absolute)
    const owner = source ?? conversationId
    try {
      if (owner !== conversationId && !canReadConversation(this.db, owner, userId)) return null
      const file = this.copyPath(owner, messageId, isMockupPath(path) ? absolute : path)
      return statSync(file).isFile() ? file : null
    } catch {
      return null
    }
  }

  /** Neither CLI ids nor paths are safe file names. Relative image keys survive a change of cwd. */
  private copyPath(conversationId: string, messageId: string, path: string): string {
    const key = isAbsolute(path) ? resolve(path) : path
    const name = createHash('sha256').update(messageId).update('\0').update(key).digest('hex').slice(0, 40)
    return join(mockupsRoot(this.dataDir), conversationId, name + (isMockupPath(path) ? '.html' : '.image'))
  }
}
