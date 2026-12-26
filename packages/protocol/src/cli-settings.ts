import { z } from 'zod'
import type { AgentKind } from './events.js'

/**
 * Each CLI has one settings page, `/settings/<cli>`, whose tabs are `?section=` values: the CLI
 * itself (`general`), what its new conversations start with (`defaults`) and who it signs in as
 * (`accounts`; OpenCode's model providers, whose declared endpoints and models take two more tabs).
 * Shared because the server links there too (a sign-in about to expire).
 */
export const CLI_SETTINGS_TABS = ['general', 'defaults', 'accounts', 'endpoints', 'models'] as const
export type CliSettingsTab = (typeof CLI_SETTINGS_TABS)[number]

/**
 * Address of a CLI's settings on one of its tabs (General when omitted), with extra query values.
 * The tab comes first, each value encoded on its own, so a link stays the same wherever it is built.
 */
export function cliSettingsPath(agent: AgentKind, tab?: CliSettingsTab, query: Record<string, string> = {}): string {
  const search = Object.entries(tab && tab !== 'general' ? { section: tab, ...query } : query)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&')
  return search ? `/settings/${agent}?${search}` : `/settings/${agent}`
}

/**
 * Claude Code's options in its General tab. Each one leaves the CLI alone at its default: only a
 * value the person changed reaches the launch, so the host's and a repository's own settings keep
 * deciding otherwise.
 */
export interface ClaudeOptions {
  /**
   * Claude's signature on what it writes for git: the `Co-Authored-By` trailer on commits and the
   * « Generated with Claude Code » line on pull requests. Off sends `attribution` with both texts
   * empty, which removes the instruction from the request (probed on 2.1.341).
   */
  attribution: boolean
  /**
   * Accept by itself what Claude Code still asks in `bypassPermissions`: its check on removals it
   * cannot vouch for. The one option Sillage applies rather than the CLI, which has no setting for
   * it, so it is read at each request and reaches running sessions at once.
   */
  neverAskInBypass: boolean
}

/**
 * What a person sets once for a CLI rather than per conversation (Settings › <CLI> › General),
 * read when one of their sessions starts: a change reaches the sessions started after it.
 * Personal like the composer defaults, so it travels with each launch (inline settings, flags,
 * environment) and is never written into the CLI's own files, which every account of the
 * machine shares. A CLI joins this record with its first option.
 */
export interface CliOptions {
  claude: ClaudeOptions
}

export const DEFAULT_CLI_OPTIONS: CliOptions = {
  claude: { attribution: true, neverAskInBypass: false },
}

/** Tolerant like the other stored settings: an unreadable value falls back to the CLI's default. */
export const cliOptionsSchema = z.object({
  claude: z.object({
    attribution: z.boolean().default(true).catch(true),
    neverAskInBypass: z.boolean().default(false).catch(false),
  }).default(DEFAULT_CLI_OPTIONS.claude).catch(DEFAULT_CLI_OPTIONS.claude),
})

/**
 * A change to some options of some CLIs, merged into the stored ones: the page sends the switch
 * it flipped, and another tab's change to a neighbouring option survives.
 */
export const cliOptionsPatchSchema = z.object({
  claude: z.object({ attribution: z.boolean(), neverAskInBypass: z.boolean() }).partial().strict().optional(),
}).strict()
export type CliOptionsPatch = z.infer<typeof cliOptionsPatchSchema>
