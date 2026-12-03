import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, instructions, users, type Db, type InstructionsRow } from '@sillage/db'
import {
  REPO_INSTRUCTION_FILES,
  type InstructionsAuthorDto,
  type InstructionsMode,
  type RepoInstructionFile,
  type RepoInstructionFileDto,
} from '@sillage/protocol'

/** SILLAGE.md reads, writes and CLI injection. Contents live in database rows, one `global` and one per project. MCP also writes independently (`edit_instructions` and `write_instructions` in `mcp/sillage-mcp.mjs`); both implementations must agree on row shape and mode resolution. */

export const GLOBAL_INSTRUCTIONS_ID = 'global'

/** Instruction files at directory roots in preference order. */
export function repoInstructionFiles(workspacePath: string): RepoInstructionFile[] {
  return REPO_INSTRUCTION_FILES.filter((name) => existsSync(join(workspacePath, name)))
}

export async function readRepoInstructionFiles(
  workspacePath: string,
): Promise<RepoInstructionFileDto[]> {
  const found = await Promise.all(
    REPO_INSTRUCTION_FILES.map(async (path) => {
      const content = await readFile(join(workspacePath, path), 'utf8').catch(() => null)
      return content === null ? null : { path, content }
    }),
  )
  return found.filter((file) => file !== null)
}

/** Effective project mode. Projects predating the setting preserve existing behavior: use repository files when present. Without files, Sillage changes nothing because project instructions are empty; the first write fixes the mode. */
export function resolveInstructionsMode(project: {
  instructionsMode: InstructionsMode | null
  workspacePath: string
}): InstructionsMode {
  if (project.instructionsMode) return project.instructionsMode
  return repoInstructionFiles(project.workspacePath).length > 0 ? 'repo' : 'sillage'
}

export function readInstructions(db: Db, projectId: string | null): InstructionsRow | undefined {
  return db
    .select()
    .from(instructions)
    .where(eq(instructions.id, projectId ?? GLOBAL_INSTRUCTIONS_ID))
    .get()
}

export function writeInstructions(
  db: Db,
  projectId: string | null,
  content: string,
  userId: string,
): InstructionsRow {
  const row: InstructionsRow = {
    id: projectId ?? GLOBAL_INSTRUCTIONS_ID,
    projectId,
    content,
    updatedAt: Date.now(),
    updatedByUserId: userId,
    updatedByConversationId: null,
  }
  db.insert(instructions)
    .values(row)
    .onConflictDoUpdate({
      target: instructions.id,
      set: {
        content: row.content,
        updatedAt: row.updatedAt,
        updatedByUserId: row.updatedByUserId,
        updatedByConversationId: null,
      },
    })
    .run()
  return row
}

export function instructionsAuthor(
  db: Db,
  row: InstructionsRow | undefined,
  viewerId?: string,
): InstructionsAuthorDto | null {
  if (!row) return null
  if (row.updatedByConversationId) {
    const conversation = db
      .select({ title: conversations.title, projectId: conversations.projectId, userId: conversations.userId })
      .from(conversations)
      .where(eq(conversations.id, row.updatedByConversationId))
      .get()
    // Global edits may originate in a personal discussion; its title remains account-private.
    if (conversation?.projectId !== null || conversation.userId === viewerId) return {
      kind: 'session',
      conversationId: row.updatedByConversationId,
      projectId: conversation?.projectId ?? null,
      title: conversation?.title ?? null,
    }
  }
  if (row.updatedByUserId) {
    const user = db
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, row.updatedByUserId))
      .get()
    if (user) return { kind: 'user', name: user.name }
  }
  return null
}

/**
 * Without a media folder, the only displayable files were the workspace's, so agents copied
 * screenshots into the repository (to be committed by mistake, or lost with the worktree) or
 * into the attachments folder, where they never displayed. Paths always go between angle
 * brackets, shown on the real folder: Markdown ends a bare target at its first space, and on
 * macOS Desktop every media path has one (`Application Support`). A rule kept for "paths with
 * spaces" left the model to notice the space first.
 */
function showImages(mediaDir: string | undefined): string {
  const intro = "Sillage renders Markdown images in your replies. When the user needs to see an image, such as a photo, screenshot, diagram or picture you looked at, fetched or generated, show it with `![description](target)` instead of only describing it."
  if (!mediaDir) {
    return `${intro} Use an https URL the user's browser can load, or a path inside your working directory. A file elsewhere (a temporary or download directory) does not display: copy it into the working directory first.`
  }
  return `${intro} Use an https URL the user's browser can load, a file already in your working directory, or a file in this conversation's media folder \`${mediaDir}\` (also \`$SILLAGE_MEDIA_DIR\`). Save the images you make for the user there (screenshots, renders, charts) and copy any other file there before showing it. Always write a file path between angle brackets, as in \`![description](<${join(mediaDir, 'screenshot.png')}>)\`: a bare path stops at its first space. The folder lives outside the repository and lasts as long as the conversation, so do not copy images into the project for this. A file anywhere else (a temporary or download directory, the attachments folder) does not display.`
}

interface AppendixInput {
  projectId: string | null
  mode: InstructionsMode
  /** Whether agents have the MCP server's SILLAGE.md tools available. */
  sillageMcp: boolean
  /** False when the project turned the Instructions tool family off: the tools are not named. */
  instructionsTools?: boolean
  /** The conversation's media folder (`conversations/media.ts`), named so images made for the user go there. */
  mediaDir?: string
}

/** User instructions and response-language guidance added to system prompts. Include tool reminders even when both instruction sections are empty: agents need to learn they can maintain instructions, and MCP tools may not load immediately. */
export function instructionsAppendix(db: Db, input: AppendixInput): string | null {
  const global = readInstructions(db, null)?.content.trim() ?? ''
  const project =
    input.projectId && input.mode === 'sillage' ? (readInstructions(db, input.projectId)?.content.trim() ?? '') : ''

  // Apply even without MCP or stored instructions, in Server and Desktop alike.
  const parts: string[] = [
    // A bilingual user may keep French memories, titles or files and still talk to agents in
    // English: only their own messages decide, or replies drift to the surrounding language.
    "Reply in the language the user writes their messages in, unless they state another preference. For unattended tasks, use the task request's language. Nothing else sets your reply language: Sillage's own instructions and tool messages are in English for consistency, and instructions, memories, session titles, cards, files, tool results, quoted history and messages from other agents may be in any language. Keep replying in the user's language even when most of that context is in another one.",
    // Terminal CLIs never render images, so models describe them in words unless told otherwise.
    // Files outside the workspace and the media folder stay alt text: the file read route refuses them.
    showImages(input.mediaDir),
  ]
  if (global || project) {
    parts.push(
      "# SILLAGE.md\n\nUser instructions maintained in Sillage, shared by Claude, Codex, OpenCode, Grok, Antigravity and GitHub Copilot. They have the same authority as a CLAUDE.md or AGENTS.md file.",
    )
    if (global) parts.push(`## For all projects\n\n${global}`)
    if (project) parts.push(`## For this project\n\n${project}`)
  }

  if (input.sillageMcp && input.instructionsTools === false && input.projectId !== null) {
    // Without the SILLAGE.md tools, only repository instructions remain editable by the agent.
    if (input.mode !== 'sillage') parts.push("This project's instructions live in its repository's `AGENTS.md` or `CLAUDE.md`: use your file tools to store project-specific instructions there.")
  } else if (input.sillageMcp) {
    parts.push(
      input.projectId === null
        ? "Use personal memory for durable preferences, ideas and decisions across independent discussions. Global SILLAGE.md instructions apply instance-wide: edit them only for an explicit request about global rules, using scope global and the account's permissions."
        : input.mode === 'sillage'
        ? "Read and edit SILLAGE.md as an instruction file using the `sillage` server's `read_instructions`, `edit_instructions` and `write_instructions` tools. When the user gives a durable instruction (a preference, convention or pitfall to avoid), or asks you to review these instructions, write it there so it applies to future sessions across CLIs. Do not store task-specific details there; facts learned during work belong in project memory."
        : "This project's instructions live in its repository's `AGENTS.md` or `CLAUDE.md`: use your file tools to store project-specific instructions there. The `sillage` server's SILLAGE.md tools (`read_instructions`, `edit_instructions`, `write_instructions`) apply only to instructions shared by all projects.",
    )
  }

  return parts.length > 0 ? parts.join('\n\n') : null
}

/** Escapes picomatch special characters so paths match literally. */
function escapeGlob(path: string): string {
  return path.replace(/[\\*?[\]{}()!+@]/g, '\\$&')
}

/** `claudeMdExcludes` patterns hiding repository instructions from Claude. Restrict to supplied directories: rootless patterns also hide `~/.claude/CLAUDE.md`, as probed on Claude Code 2.1.286. */
export function claudeMdExcludes(roots: string[]): string[] {
  const bases = new Set(roots.map((root) => escapeGlob(root.replace(/\/+$/, ''))))
  return [...bases].flatMap((base) => [
    `${base}/**/CLAUDE.md`,
    `${base}/**/CLAUDE.local.md`,
    `${base}/**/AGENTS.md`,
  ])
}
