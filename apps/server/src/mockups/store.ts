import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import { MAX_MOCKUP_BYTES, type JournalEntry } from '@sillage/protocol'
import { isUnder } from '../agents/paths.js'
import { conversationOutputsDir, conversationOutputsRoot, outputsConversation } from '../conversations/outputs.js'
import { resolveConversationCwd } from '../workspace.js'
import { mockupTargets } from './markdown.js'

/**
 * The version of each HTML mockup a message showed. Agents iterate by editing the same file, and
 * a thread reading it live would silently change the options discussed above. Checkpoints do not
 * help: they cover the repository, at the end of a turn, and mockups live in the outputs folder.
 * So each file is copied as its message completes, before the agent's next edit.
 */
export function mockupsRoot(dataDir: string): string {
  return join(dataDir, 'conversation-mockups')
}

export class MockupStore {
  constructor(private readonly db: Db, private readonly dataDir: string) {}

  /**
   * Copies what a completed message shows. Synchronous on purpose: the agent may edit the file as
   * soon as its message is out.
   */
  observe({ conversationId, event }: JournalEntry): void {
    if (event.type !== 'message.completed' || event.role !== 'assistant') return
    const paths = event.blocks.flatMap((block) => block.type === 'text' && block.text.includes('.htm') ? mockupTargets(block.text) : [])
    if (paths.length === 0) return
    // A listener of the journal: nothing here may make an append fail.
    try {
      this.freezeAll(conversationId, event.messageId, paths)
    } catch {
      // Conversation or folder gone since: nothing to keep.
    }
  }

  private freezeAll(conversationId: string, messageId: string, paths: string[]): void {
    const conversation = this.db.select().from(conversations).where(eq(conversations.id, conversationId)).get()
    if (!conversation) return
    const cwd = resolveConversationCwd(this.db, conversation)
    const folders = [conversationOutputsDir(conversationOutputsRoot(this.dataDir), conversationId), cwd]
    for (const path of paths) this.freeze(conversationId, messageId, resolve(cwd, path), folders)
  }

  /**
   * Only files of the conversation's own folders: a copy is served to every reader of the
   * conversation, so anything else keeps going through the checks made when it is displayed.
   */
  private freeze(conversationId: string, messageId: string, path: string, folders: string[]): void {
    try {
      const real = realpathSync(path)
      // A workspace may contain the data directory: another conversation's files are still its own.
      const outputs = conversationOutputsRoot(this.dataDir)
      const source = outputsConversation(outputs, path) ?? (existsSync(outputs) ? outputsConversation(realpathSync(outputs), real) : null)
      if (source !== null && source !== conversationId) return
      if (!folders.some((folder) => existsSync(folder) && isUnder(realpathSync(folder), real))) return
      const info = statSync(real)
      if (!info.isFile() || info.size > MAX_MOCKUP_BYTES) return
      mkdirSync(join(mockupsRoot(this.dataDir), conversationId), { recursive: true })
      // A message may complete in several events: the first copy is the one its reader saw.
      copyFileSync(real, this.copyPath(conversationId, messageId, path), constants.COPYFILE_EXCL)
    } catch {
      // Missing file or copy already taken: the route then serves the current file, or says so.
    }
  }

  /** The copy taken with a message, or null when it has none. `path` is absolute. */
  frozen(conversationId: string, messageId: string, path: string): string | null {
    const file = this.copyPath(conversationId, messageId, path)
    try {
      return statSync(file).isFile() ? file : null
    } catch {
      return null
    }
  }

  /** Hashed name: message ids come from CLIs and paths from agents, neither is a safe file name. */
  private copyPath(conversationId: string, messageId: string, path: string): string {
    const name = createHash('sha256').update(messageId).update('\0').update(resolve(path)).digest('hex').slice(0, 40)
    return join(mockupsRoot(this.dataDir), conversationId, `${name}.html`)
  }
}
