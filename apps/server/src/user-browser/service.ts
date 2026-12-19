import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import { USER_BROWSER_MCP_SERVER_NAME, featureOn, type McpServer } from '@sillage/protocol'
import { loadKey } from '../browser/manager.js'
import type { Config } from '../config.js'
import { loopbackAuthority } from '../http/loopback.js'
import { readUserSettings } from '../settings/user-settings.js'
import { DbDeviceStore, EnrollmentTickets } from './devices.js'
import { UserBrowserHub, type HubOptions } from './hub.js'
import { userBrowserTheme } from './theme.js'

/** The daemon's hub: devices in the database, tickets in memory, the token key in the data folder. */
export function createUserBrowserHub(db: Db, config: Config, events: Pick<HubOptions, 'linked'> = {}): UserBrowserHub {
  return new UserBrowserHub(
    new DbDeviceStore(db),
    new EnrollmentTickets(),
    (conversationId) => {
      const row = db.select({ userId: conversations.userId, title: conversations.title, agent: conversations.agent })
        .from(conversations).where(eq(conversations.id, conversationId)).get()
      return row ? { userId: row.userId, title: row.title, agent: row.agent } : null
    },
    loadKey(join(config.paths.data, 'user-browser', 'key')),
    {
      themeOf: (userId) => userBrowserTheme(readUserSettings(db, userId).appearance),
      allowed: (userId) => featureOn(readUserSettings(db, userId), 'userBrowser'),
      ...events,
    },
  )
}

/** What a session gets of the user's browser: nothing, the offer to set it up, or the tools. */
export type UserBrowserTier = 'off' | 'offer' | 'tools'

/** Server file under source or bundle layouts, like the built-in `sillage` server's. */
function entry(): string {
  const candidates = [join(import.meta.dirname, '../mcp/user-browser-mcp.mjs'), join(import.meta.dirname, 'mcp/user-browser-mcp.mjs')]
  const found = candidates.find((path) => existsSync(path))
  if (!found) throw new Error(`User browser MCP server not found (looked in ${candidates.join(', ')})`)
  return found
}

/** The browser tools of one conversation: a stdio server that posts each call to this daemon. */
export function userBrowserMcpServer(config: Config, hub: UserBrowserHub, conversationId: string): McpServer {
  return {
    id: 'builtin:user-browser',
    name: USER_BROWSER_MCP_SERVER_NAME,
    enabled: true,
    projectId: null,
    transport: {
      type: 'stdio',
      command: process.execPath,
      args: [entry()],
      env: {
        SILLAGE_USER_BROWSER_URL: `http://${loopbackAuthority(config)}`,
        SILLAGE_USER_BROWSER_CONVERSATION: conversationId,
        SILLAGE_USER_BROWSER_TOKEN: hub.tokenFor(conversationId),
      },
    },
    createdAt: 0,
    updatedAt: 0,
  }
}

/**
 * The few words agents get about the user's browser, in English like all model-facing text. The
 * tools' own server repeats the rules for CLIs that read MCP instructions.
 */
export function userBrowserNote(tier: UserBrowserTier): string | null {
  if (tier === 'offer') {
    return 'The user can let you act in their own browser (their signed-in accounts, their open tabs) through the Sillage extension, not set up for them yet. When a task needs it, call `offer_user_browser` instead of asking them to copy things by hand.'
  }
  if (tier === 'tools') {
    return `The \`${USER_BROWSER_MCP_SERVER_NAME}\` tools act in the user's own browser, signed in to their real accounts: use them only when the task needs their sessions or a page they have open. Work in tabs you open, take one of theirs only when they point you to it, and ask before anything irreversible (sending, paying, deleting, publishing).`
  }
  return null
}
