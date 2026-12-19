import { z } from 'zod'
import { agentKindSchema } from './events.js'
import { CODEX_BUILTIN_MCP_SERVER_NAME } from './mcp.js'
import { MAX_SESSION_TITLE_CHARS } from './session-title.js'
import { WELCOME_CARDS, WELCOME_PROFILES } from './welcome-cards.js'

/**
 * The welcome conversation: a personal discussion opened once a CLI is connected, where an agent
 * sets Sillage up with the person (card 285). Settings go through cards Sillage renders in the
 * thread, so they work the same with every CLI; the person's answer goes back to the agent as
 * their own message.
 */

export { WELCOME_CARDS, WELCOME_PROFILES, type WelcomeProfile } from './welcome-cards.js'
export const welcomeCardSchema = z.enum(WELCOME_CARDS)
export type WelcomeCard = z.infer<typeof welcomeCardSchema>
/** Whether a journaled card is one this version renders: the journal keeps any string. */
export const isWelcomeCard = (card: string): card is WelcomeCard => (WELCOME_CARDS as readonly string[]).includes(card)

/**
 * Interface parts the agent can point at (`show_interface`): the interface tour's anchors that
 * stay on screen in an open conversation. The web checks they are tour anchors (`steps.ts`).
 */
export const INTERFACE_LANDMARKS = ['rail', 'column', 'composer', 'panel', 'palette', 'menu'] as const
export const interfaceLandmarkSchema = z.enum(INTERFACE_LANDMARKS)
export type InterfaceLandmark = z.infer<typeof interfaceLandmarkSchema>

/** `show_interface` caption, one or two short sentences in a bubble. */
export const MAX_LANDMARK_CAPTION_CHARS = 200
/** A card answer, as the person's own message to the agent. */
export const MAX_WELCOME_ANSWER_CHARS = 2000

/**
 * Ambience presets of the appearance settings: how much of the accent colour tints the surfaces.
 * The web's presets and the server's `apply_user_setting` share them.
 */
export const AMBIENCE_TINTS = { sillage: 1, soft: 0.25, neutral: 0 } as const
export type Ambience = keyof typeof AMBIENCE_TINTS
export const APPEARANCE_THEMES = ['light', 'dark', 'dark-contrast'] as const

/**
 * Settings the welcome agent may apply itself for someone who could not judge them, with their
 * values. The mode without safeguards is absent on purpose: only the person chooses it, on the
 * `work` card. `profile` records what kind of user they said they are when they wrote it rather
 * than answering the card, so the interface's preset follows the same answer.
 */
export const WELCOME_SETTINGS = {
  profile: WELCOME_PROFILES,
  theme: APPEARANCE_THEMES,
  ambience: ['sillage', 'soft', 'neutral'],
  permission: ['manual', 'auto', 'acceptEdits'],
  project_instructions: ['auto', 'sillage', 'repo'],
  project_memory: ['sillage', 'native'],
} as const satisfies Record<string, readonly string[]>
export type WelcomeSetting = keyof typeof WELCOME_SETTINGS

export const startWelcomeBodySchema = z.object({
  agent: agentKindSchema,
  /** In the interface's language: the server has no catalog. */
  title: z.string().trim().min(1).max(MAX_SESSION_TITLE_CHARS),
})
export type StartWelcomeBody = z.infer<typeof startWelcomeBodySchema>

/**
 * The card's answer. `message` is what the person says to the agent, written by the interface in
 * its language; without it (the recap, which leads elsewhere) the agent is not woken.
 */
export const resolveWelcomeCardBodySchema = z.object({
  outcome: z.enum(['answered', 'skipped']),
  message: z.string().trim().min(1).max(MAX_WELCOME_ANSWER_CHARS).optional(),
})
export type ResolveWelcomeCardBody = z.infer<typeof resolveWelcomeCardBodySchema>

/**
 * The bare tool name of a call to Sillage's own MCP server, under each CLI's naming, or null for
 * any other tool: `mcp__sillage__x` (Claude), `sillage_builtin/x` (Codex), `sillage/x` (ACP CLIs),
 * `sillage_x` (OpenCode).
 *
 * The name is what the journal kept from the CLI, whatever its type. The web's row pass asks this
 * of every call outside the thread's per-element error boundaries: a name that is not text is no
 * Sillage tool, so the call's own view fails alone instead of the whole conversation page.
 */
export function sillageToolOf(name: string): string | null {
  if (typeof name !== 'string') return null
  for (const prefix of ['mcp__sillage__', `${CODEX_BUILTIN_MCP_SERVER_NAME}/`, 'sillage/']) {
    if (name.startsWith(prefix)) return name.slice(prefix.length) || null
  }
  // After the Codex prefix, which shares this start.
  if (name.startsWith('sillage_')) return name.slice('sillage_'.length) || null
  return null
}
