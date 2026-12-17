import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, instructions, users, type Db, type InstructionsRow } from '@sillage/db'
import {
  MOCKUP_CDN_HOSTS,
  REPO_INSTRUCTION_FILES,
  personalInstructionsId,
  type InstructionsAuthorDto,
  type InstructionsMode,
  type RepoInstructionFile,
  type RepoInstructionFileDto,
} from '@sillage/protocol'
import { outsideFilesAllowed } from '../settings/app-settings.js'

/** SILLAGE.md reads, writes and CLI injection. Contents live in database rows: one `global`, one per project and one per account (personal). MCP also writes independently (`edit_instructions` and `write_instructions` in `mcp/sillage-mcp.mjs`); both implementations must agree on row shape and mode resolution. */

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

/** An account's personal section, which follows it into every conversation it opens. */
export function readPersonalInstructions(db: Db, userId: string): InstructionsRow | undefined {
  return db.select().from(instructions).where(eq(instructions.id, personalInstructionsId(userId))).get()
}

export function writeInstructions(
  db: Db,
  projectId: string | null,
  content: string,
  userId: string,
): InstructionsRow {
  return upsertInstructions(db, { id: projectId ?? GLOBAL_INSTRUCTIONS_ID, projectId, userId: null, content, updatedAt: Date.now(), updatedByUserId: userId, updatedByConversationId: null })
}

/** Only the account itself writes its personal section, through the interface or its sessions. */
export function writePersonalInstructions(db: Db, userId: string, content: string): InstructionsRow {
  return upsertInstructions(db, { id: personalInstructionsId(userId), projectId: null, userId, content, updatedAt: Date.now(), updatedByUserId: userId, updatedByConversationId: null })
}

function upsertInstructions(db: Db, row: InstructionsRow): InstructionsRow {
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
 * Without an outputs folder, the only displayable files were the workspace's, so agents copied
 * screenshots into the repository (to be committed by mistake, or lost with the worktree) or
 * pasted whole generated files into the thread. Paths always go between angle brackets, shown on
 * the real folder: Markdown ends a bare target at its first space, and on macOS Desktop every
 * outputs path has one (`Application Support`). A rule kept for "paths with spaces" left the model
 * to notice the space first. The reach of links follows the admin's "Files outside projects"
 * setting, so that an agent whose link stays text can tell the user why and where to change it.
 * A range alone on its line becomes an excerpt (`CodeExcerpt` in the web app): code shown that way
 * is read from the file rather than retyped from the model's memory.
 */
function filesForUser(outputsDir: string | undefined, outsideFiles: boolean): string {
  const intro = "Sillage renders Markdown images in your replies. When the user needs to see an image, such as a photo, screenshot, diagram or picture you looked at, fetched or generated, show it with `![description](target)` instead of only describing it. Sillage also turns the file paths you cite, in backticks or as link targets, into links that open the file in its side panel, where the user can read, copy and download it: to hand the user a file, cite its path instead of pasting its content into your reply. A line (`src/app.ts:42`) or a range (`src/app.ts:42-60`) after the path opens the file there, and a range written alone on its own line shows those lines in the thread as they stand at the end of your turn: to show code that is in a file, cite its range that way instead of copying it."
  const reach = outsideFiles
    ? 'A path opens wherever the file is on this machine, except under /proc, /sys, /dev and /run.'
    : `Files elsewhere on this machine do not open: the instance admin turned off "Files outside projects" (Settings › Files). When the user needs such a file, copy it ${outputsDir ? 'to the outputs folder' : 'into your working directory'} and cite the copy, and tell them an admin can turn that setting on.`
  if (!outputsDir) {
    return `${intro} Use an https URL the user's browser can load, or a path inside your working directory or the project's folders. ${reach}`
  }
  return `${intro} Use an https URL the user's browser can load, or a file path. This conversation has an outputs folder outside the repository, \`${outputsDir}\` (also \`$SILLAGE_OUTPUT_DIR\`), that lasts as long as the conversation: put there the files you make for the user that do not belong in the project (screenshots, renders, charts, exports, generated data, reports), and copy there any image you want to show from a temporary or download directory or the attachments folder. Always write a file path between angle brackets, as in \`![description](<${join(outputsDir, 'screenshot.png')}>)\`: a bare path stops at its first space. Paths in your working directory, the project's folders and the outputs folder always open. ${reach} ${mockupsForUser(outputsDir)}`
}

/**
 * HTML files shown as images render live in the thread (`MockupCard` in the web app). The agent
 * chooses between that and a dev server, so the criterion is spelled out: a card suits one element
 * with invented data, while anything needing the project's real code belongs to the preview. The
 * hosts are named because a page loading anything else shows up unstyled without an error.
 */
function mockupsForUser(outputsDir: string): string {
  const hosts = MOCKUP_CDN_HOSTS.map((host) => host.replace('https://', '')).join(', ')
  return `An HTML file shown with the same image syntax renders live in the thread, in a sandbox: \`![Button, option A](<${join(outputsDir, 'button-a.html')}>)\`. Use it when the user asks for the design of one element or small block (a button, a dropdown, a tooltip, a card) or has to choose between several: visual only, invented data, and just the JavaScript its interaction needs. Write one self-contained file per option, in the project's own colors, fonts and spacing, fitting a phone's thread too (about 340 px) and without outer margins, which the frame adds, and put the options on consecutive lines so that they share one card. Pages load scripts, styles, fonts and images only from ${hosts} and can fetch nothing; \`prefers-color-scheme\` and Tailwind's \`dark:\` follow the user's theme. Each message keeps the version it showed, so edit the same file to iterate. For a whole page, several screens, the project's real components or data, or anything that needs a build or a backend, start a dev server and present its preview instead.`
}

interface AppendixInput {
  projectId: string | null
  /** Account that opened the conversation: its personal section is injected. */
  userId: string | null
  mode: InstructionsMode
  /** Whether agents have the MCP server's SILLAGE.md tools available. */
  sillageMcp: boolean
  /** False when the project turned the Instructions tool family off: the tools are not named. */
  instructionsTools?: boolean
  /** The conversation's outputs folder (`conversations/outputs.ts`), named so files made for the user go there. */
  outputsDir?: string
}

/** User instructions and response-language guidance added to system prompts. Include tool reminders even when every instruction section is empty: agents need to learn they can maintain instructions, and MCP tools may not load immediately. */
export function instructionsAppendix(db: Db, input: AppendixInput): string | null {
  const global = readInstructions(db, null)?.content.trim() ?? ''
  const personal = input.userId ? (readPersonalInstructions(db, input.userId)?.content.trim() ?? '') : ''
  const project =
    input.projectId && input.mode === 'sillage' ? (readInstructions(db, input.projectId)?.content.trim() ?? '') : ''

  // Apply even without MCP or stored instructions, in Server and Desktop alike.
  const parts: string[] = [
    // A bilingual user may keep French memories, titles or files and still talk to agents in
    // English: only their own messages decide, or replies drift to the surrounding language.
    "Reply in the language the user writes their messages in, unless they state another preference. For unattended tasks, use the task request's language. Nothing else sets your reply language: Sillage's own instructions and tool messages are in English for consistency, and instructions, memories, session titles, cards, files, tool results, quoted history and messages from other agents may be in any language. Keep replying in the user's language even when most of that context is in another one.",
    // Terminal CLIs never render images or links, so models describe images in words and paste
    // files whole unless told otherwise.
    filesForUser(input.outputsDir, outsideFilesAllowed(db)),
  ]
  if (global || personal || project) {
    parts.push(
      "# SILLAGE.md\n\nUser instructions maintained in Sillage, shared by Claude, Codex, OpenCode, Grok, Antigravity and GitHub Copilot. They have the same authority as a CLAUDE.md or AGENTS.md file.",
    )
    if (global) parts.push(`## For all projects\n\n${global}`)
    // Named after its account: in a shared project, the reader must not take one member's
    // preferences for the project's rules.
    if (personal) {
      const name = db.select({ name: users.displayName }).from(users).where(eq(users.id, input.userId!)).get()?.name
      parts.push(`## For ${name ?? 'this user'}, in all their conversations\n\n${personal}`)
    }
    if (project) parts.push(`## For this project\n\n${project}`)
  }

  if (input.sillageMcp && input.instructionsTools === false && input.projectId !== null) {
    // Without the SILLAGE.md tools, only repository instructions remain editable by the agent.
    if (input.mode !== 'sillage') parts.push("This project's instructions live in its repository's `AGENTS.md` or `CLAUDE.md`: use your file tools to store project-specific instructions there.")
  } else if (input.sillageMcp) {
    parts.push(
      input.projectId === null
        ? "Use personal memory for durable preferences, ideas and decisions across independent discussions. When the user sets a rule for all their conversations, projects included (how to address them, how agents should work with them), write it to their personal SILLAGE.md section with the `sillage` server's `edit_instructions` (scope personal, the default here). Global SILLAGE.md instructions apply instance-wide: edit them only for an explicit request about global rules, using scope global and the account's permissions."
        : input.mode === 'sillage'
        ? "Read and edit SILLAGE.md as an instruction file using the `sillage` server's `read_instructions`, `edit_instructions` and `write_instructions` tools. When the user gives a durable instruction (a preference, convention or pitfall to avoid), or asks you to review these instructions, write it there so it applies to future sessions across CLIs: in this project's section by default, or with scope personal when they want it in all their conversations, whatever the project. Do not store task-specific details there; facts learned during work belong in project memory."
        : "This project's instructions live in its repository's `AGENTS.md` or `CLAUDE.md`: use your file tools to store project-specific instructions there. The `sillage` server's SILLAGE.md tools (`read_instructions`, `edit_instructions`, `write_instructions`) apply only to the user's personal section (scope personal, for all their conversations) and to instructions shared by all projects (scope global).",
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
