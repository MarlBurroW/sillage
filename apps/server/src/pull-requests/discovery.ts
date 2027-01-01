import { resolve } from 'node:path'
import { and, eq, isNull } from 'drizzle-orm'
import { worktrees, type ConversationRow, type Db, type ProjectRow } from '@sillage/db'
import { findSessionMarkers, watchPullRequestSchema, type JournalEntry } from '@sillage/protocol'
import { githubRepoFromRemote } from '../git-credentials/github.js'
import { runStatusGit } from '../platform/status-git.js'
import { isShellCommand } from '../services/command-line.js'
import { listWorktrees } from '../worktrees/assess.js'
import { linkedWorktreePaths } from '../worktrees/linked.js'

export function pullIdentity(url: string) {
  const clean = watchPullRequestSchema.parse({ url }).url
  const [, owner, repo, , number] = new URL(clean).pathname.split('/')
  return { repo: `${owner}/${repo}`.toLowerCase(), number: Number(number) }
}

export function pullUrl({ repo, number }: { repo: string; number: number }) {
  return `https://github.com/${repo}/pull/${number}`
}

async function gitRead(cwd: string, args: string[]): Promise<string | null> {
  const result = await runStatusGit(cwd, args, { mode: 'read', timeout: 5000, maxBuffer: 1024 * 1024 }).catch(() => null)
  return result?.code === 0 ? result.stdout.trim() : null
}

export async function originRepo(path: string) {
  return githubRepoFromRemote(await gitRead(path, ['remote', 'get-url', 'origin']) ?? '')?.toLowerCase() ?? null
}

/** A session started on main may have used create_worktree afterwards. Only a tree
 * already associated with that session can be the target of an unattended intervention. */
export async function pullWorkspace(db: Db, project: ProjectRow, conversation: ConversationRow, repo: string, branch: string) {
  const cwd = conversation.worktreeId
    ? db.select().from(worktrees).where(and(eq(worktrees.id, conversation.worktreeId), eq(worktrees.projectId, project.id), isNull(worktrees.removedAt))).get()?.path
    : project.workspacePath
  if (!cwd) return null
  const allowed = [cwd, ...linkedWorktreePaths(db, conversation.id, project.id)].map((path) => resolve(path))
  const matches = (await listWorktrees(project.workspacePath)).filter((tree) =>
    tree.branch === branch && !tree.prunable && allowed.includes(resolve(tree.path)))
  const tree = matches.length === 1 ? matches[0] : null
  if (!tree?.head || await originRepo(tree.path) !== repo) return null
  const push = await gitRead(tree.path, ['remote', 'get-url', '--push', '--all', 'origin'])
  if (!push || push.includes('\n') || githubRepoFromRemote(push)?.toLowerCase() !== repo) return null
  return { path: tree.path, head: tree.head }
}

export async function cleanWorkspace(path: string) {
  return await gitRead(path, ['status', '--porcelain', '--untracked-files=normal']) === ''
}

function commandOf(input: unknown): string {
  if (typeof input === 'string') return input
  if (!input || typeof input !== 'object') return ''
  const { command, cmd, source } = input as Record<string, unknown>
  if (source === 'userShell') return ''
  const value = command ?? cmd
  if (typeof value === 'string') return value
  if (!Array.isArray(value) || !value.every((arg) => typeof arg === 'string')) return ''
  return isShellCommand(value) ? value[2]! : value.join(' ')
}

function creation(name: string, input: unknown, session: string) {
  if (/(?:^|[./_-])github[\w.-]*[./_-](?:create_pull_request|createPullRequest|create_pr)$/i.test(name)) return 'tool'
  if (!/^(?:bash|shell|run_command|exec_command|powershell)$/i.test(name)) return
  const command = commandOf(input)
  if (!command || command.length > 256_000) return
  // Strip a CLI's outer shell, then keep quoted examples and comments out of command position.
  // Never run the script to discover a URL. An unfamiliar command can be attached manually.
  const wrapper = /^\s*(?:\S*\/)?(?:bash|zsh|sh|dash|fish)\s+-[a-z]*c\s+(['"])([\s\S]*)\1\s*$/i.exec(command)
  const script = (wrapper?.[2] ?? command).replace(/\\\r?\n/g, ' ')
  const executable = script.replace(/'(?:[^']*)'|"(?:[^"\\]|\\.)*"|(?:^|\s)#[^\n]*/g, '_')
  const gh = /(?:^|&&|;|\n|\$\()\s*(?:[\w]+=\S+\s+)*(?:[\w/.-]*\/)?gh(?:\.exe)?\s+(?:(?:--repo|-R)\s+\S+\s+)?/g
  for (const match of executable.matchAll(gh)) {
    const args = executable.slice(match.index + match[0].length).split(/[;&\n]/, 1)[0]!
    if (/(?:^|\s)(?:--web|-w|--dry-run)(?=\s|$)/.test(args)) continue
    if (/^pr\s+(?:create|new)(?:\s|$|\))/.test(args)) return 'tool'
    if (/^api\s+/.test(args) && /\/pulls(?=\s|$)/.test(args) &&
      (/(?:-X\s*|--method[= ]+)POST\b/i.test(args) ||
       (!/(?:-X|--method)\b/.test(args) && /\s(?:-[fF]|--(?:raw-)?field|--input)\b/.test(args)))) return 'tool'
  }
  // Alternate publishers must show this exact marker in the new PR's body on GitHub too.
  if (findSessionMarkers(command).includes(session) &&
    /(?:^|&&|;|\n|\$\()\s*(?:\S*\/)?(?:curl|gh\s+api)\s/.test(executable) &&
    (/\/pulls(?=\s|['"]|$)/.test(script) || /\bcreatePullRequest\s*\(/.test(script))) return 'marker'
}

function createdUrl(output: unknown): string | null {
  const text = typeof output === 'string' ? output : JSON.stringify(output)
  if (!text || text.length > 256_000) return null
  const links = new Set<string>()
  for (const match of text.matchAll(/https:\/\/github\.com\/[a-z\d-]+\/[a-z\d_.-]+\/pull\/[1-9]\d{0,9}(?=\/?(?:$|[\s"'\\)\]]))/gi)) {
    if (watchPullRequestSchema.safeParse({ url: match[0] }).success) links.add(match[0].toLowerCase())
  }
  return links.size === 1 ? [...links][0]! : null
}

/** Live journal only. Imports, an arbitrary link in a reply and failed creation calls
 * (gh can print the URL of an existing PR on error) must never turn on a watch. */
export class PullDiscovery {
  private calls = new Map<string, { started: number; name: string; marker: boolean }>()
  observe({ conversationId, event, ts }: JournalEntry) {
    if (event.type === 'turn.completed') {
      for (const key of this.calls.keys()) if (key.startsWith(conversationId + ':')) this.calls.delete(key)
      return
    }
    if (event.type !== 'tool.started' && event.type !== 'tool.input_updated' && event.type !== 'tool.completed') return
    const key = `${conversationId}:${event.toolCallId}`
    const current = this.calls.get(key)
    if (event.type !== 'tool.completed') {
      const name = event.name ?? current?.name ?? 'Bash'
      const kind = creation(name, event.input, conversationId)
      if (kind) this.calls.set(key, { name, started: current?.started ?? ts, marker: kind === 'marker' })
      else this.calls.delete(key)
      return
    }
    this.calls.delete(key)
    if (!current || event.isError) return
    const url = createdUrl(event.output)
    if (url) return { url, started: current.started, marker: current.marker }
  }
}
