import { z } from 'zod'

/**
 * Agent browsers (card #112): one headless Chromium per conversation, owned by the daemon. The
 * agent drives it through Playwright MCP connected to a daemon CDP proxy; people watch it live and
 * take over through the daemon's own CDP connection. Optional, behind the `browser` tool family.
 * Browser profiles (card #215) add persistent browsers people sign in to, watched the same way.
 */

/** Pinned like the CLIs: the MCP server's tool names and flags are what agents and Sillage rely on. */
export const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp'
export const PLAYWRIGHT_MCP_VERSION = '0.0.86'

/**
 * MCP server name the browser tools arrive under. Distinct from a user's own `browser` or
 * `playwright` server, and recognizable in tool names (`mcp__sillage-browser__browser_click`).
 */
export const BROWSER_MCP_SERVER_NAME = 'sillage-browser'

/** Where the browser engine came from, so the settings screen can explain what runs. */
export type BrowserEngineSource = 'config' | 'system' | 'playwright-cache' | 'sillage'

export interface BrowserStatusDto {
  /** The browser tools need both: the MCP server agents call, and an engine to drive. */
  mcp: { installed: boolean; version: string | null }
  engine: { path: string; source: BrowserEngineSource } | null
  /** Ready to hand to sessions: both parts present. */
  ready: boolean
  installing: boolean
  /** Last install step, shown while `installing`. */
  progress: string | null
  /** Last install failure, cleared by the next attempt. */
  error: string | null
}

export interface BrowserTabDto {
  targetId: string
  url: string
  title: string
}

/**
 * A running browser, as lists show it: a conversation's throwaway browser, or a profile's
 * persistent one. Exactly one of `conversationId` and `profile` is set.
 */
export interface BrowserDto {
  conversationId: string | null
  conversationTitle: string
  profile: { id: string; name: string } | null
  projectId: string | null
  startedAt: number
  /** The tab the live view follows by default: the one the agent used last. */
  activeTargetId: string | null
  tabs: BrowserTabDto[]
  /** Agent connections (Playwright MCP) currently attached. */
  agentConnected: boolean
  /** Conversations whose agent is connected: several share a profile's browser. */
  agentConversationIds: string[]
  viewers: number
}

export interface BrowserListDto {
  browsers: BrowserDto[]
}

/**
 * A persistent browser profile (card #215) that a person signs in to, so agents reach those sites
 * authenticated. Personal (`projectId` null, the account's own) or a project's. Holds many sites,
 * one account per site.
 */
export interface BrowserProfileDto {
  id: string
  name: string
  description: string
  projectId: string | null
  /** The caller may rename and delete it: its owner, or the project's owner. */
  canEdit: boolean
  /** Its browser is running now. */
  running: boolean
  lastUsedAt: number | null
  createdAt: number
}

export interface BrowserProfileListDto {
  profiles: BrowserProfileDto[]
}

export const BROWSER_PROFILE_NAME_MAX = 60
export const BROWSER_PROFILE_DESCRIPTION_MAX = 300

export const createBrowserProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(BROWSER_PROFILE_NAME_MAX),
  description: z.string().trim().max(BROWSER_PROFILE_DESCRIPTION_MAX).default(''),
  /** Null or absent: a personal profile. */
  projectId: z.string().min(1).nullable().default(null),
})
export type CreateBrowserProfileBody = z.infer<typeof createBrowserProfileBodySchema>

export const updateBrowserProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(BROWSER_PROFILE_NAME_MAX).optional(),
  description: z.string().trim().max(BROWSER_PROFILE_DESCRIPTION_MAX).optional(),
})
export type UpdateBrowserProfileBody = z.infer<typeof updateBrowserProfileBodySchema>

const modifiers = z.number().int().min(0).max(15).default(0)

/** Viewer → daemon, over `/api/conversations/:id/browser/live`. Coordinates are CSS pixels of the page. */
export const browserClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('watch'), targetId: z.string().min(1).nullable() }),
  z.object({
    t: z.literal('mouse'),
    type: z.enum(['mousePressed', 'mouseReleased', 'mouseMoved']),
    x: z.number(),
    y: z.number(),
    button: z.enum(['none', 'left', 'middle', 'right']).default('left'),
    clickCount: z.number().int().min(0).max(3).default(1),
    modifiers,
  }),
  z.object({ t: z.literal('wheel'), x: z.number(), y: z.number(), deltaX: z.number(), deltaY: z.number(), modifiers }),
  z.object({
    t: z.literal('key'),
    type: z.enum(['keyDown', 'keyUp']),
    key: z.string().max(32),
    code: z.string().max(32),
    /** Printable keys carry their text, so keyDown also inserts the character. */
    text: z.string().max(8).optional(),
    keyCode: z.number().int().min(0).max(255).optional(),
    modifiers,
  }),
  /** Pasted or composed text (IME, phone keyboards), inserted at the caret. */
  z.object({ t: z.literal('text'), text: z.string().max(10_000) }),
  z.object({ t: z.literal('navigate'), url: z.string().min(1).max(4096) }),
  z.object({ t: z.literal('history'), action: z.enum(['back', 'forward', 'reload']) }),
  /**
   * Closes a tab, such as a sign-in popup ("Continue with Google") left open after a failed or
   * abandoned login; the view falls back to another tab. The last tab is kept.
   */
  z.object({ t: z.literal('closeTab'), targetId: z.string().min(1) }),
  /**
   * Lays the watched page out at the viewer's size while they drive it from a narrow screen (a
   * phone), instead of a 1280-pixel page shrunk to illegible; null returns it to its own size.
   * CSS pixels, and the screen's pixel ratio for sharp frames.
   */
  z.object({
    t: z.literal('viewport'),
    size: z.object({ width: z.number().int().min(200).max(2000), height: z.number().int().min(200).max(2000), scale: z.number().min(1).max(3) }).nullable(),
  }),
])
export type BrowserClientMessage = z.infer<typeof browserClientMessageSchema>

/** Daemon → viewer. */
export type BrowserServerMessage =
  | { t: 'state'; browser: BrowserDto | null; watching: string | null }
  /** JPEG frame (base64) with the page size it was drawn at, for mapping pointer coordinates. */
  | { t: 'frame'; data: string; width: number; height: number }
  /** After a tap or click: whether the page now has a text field focused, for a phone to open its keyboard. */
  | { t: 'editable'; value: boolean }
  | { t: 'error'; code: string; message: string }
