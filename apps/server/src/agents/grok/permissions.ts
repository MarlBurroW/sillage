/**
 * "Allow for the session" on Grok Build.
 *
 * Grok keeps only one answer for the session: the edits of the folder (`allow-edits-session`). Its
 * other lasting option, `always-allow`, is saved in `<GROK_HOME>/sessions/<project>/permission.toml`:
 * it then applies to every later conversation of the project and to the user's own TUI, and a
 * command is remembered by its beginning (`make deploy` also runs `make deploy prod`; probed on
 * 1.0.116). Sillage therefore never sends it: it replies `allow-once`, remembers the answer as long
 * as this Grok process lives, and gives it again when Grok asks the same thing.
 */
import type { PermissionOption } from '@agentclientprotocol/sdk'
import { fields } from '../acp/content.js'

const KEPT_FOR_THE_SESSION = 'allow-edits-session'

/**
 * The options that can be honoured. Grok also lists the lasting ones where it asks every time
 * whatever was answered: a hook that wants a person (`personAnswers`, `hookAsk`), a protected file
 * (`kind`: `git_hooks`…). It tells these by a `_meta` of the request itself, which an ordinary one
 * does not have; any other reason it may give there is taken the same way.
 */
export function honoured(options: PermissionOption[], meta: unknown): PermissionOption[] {
  return Object.keys(fields(meta)).length ? options.filter(({ kind }) => kind !== 'allow_always') : options
}

/** Why Grok asks, when the request says so beyond its title. */
export function reasonOf(meta: unknown): string | null {
  const { description } = fields(meta)
  return typeof description === 'string' ? description : null
}

/** Whether Sillage has to hold an answer "for the session" itself: Grok would keep it for longer. */
export function outlivesSession(options: readonly PermissionOption[]): boolean {
  return options.some(({ kind, optionId }) => kind === 'allow_always' && optionId !== KEPT_FOR_THE_SESSION)
}

/** What an answer for the session covers: this very command, this MCP tool whatever its arguments, or this very call. */
export function approvalKey(native: string, { name, input }: { name: string; input: unknown }): string {
  // `use_tool` that names its MCP tool becomes `server/tool` (tools.ts).
  if (native === 'use_tool' && name !== native) return JSON.stringify([name])
  // `run_terminal_command` and `monitor`, whose description is worded anew each time.
  const { command } = fields(input)
  return JSON.stringify([name, typeof command === 'string' ? command : input])
}
