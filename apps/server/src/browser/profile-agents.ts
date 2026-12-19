import { and, asc, eq, isNull, or } from 'drizzle-orm'
import { browserProfiles, browserProfileSites, conversationBrowserProfiles, type BrowserProfileRow, type Db } from '@sillage/db'
import type { BrowserSiteStatus, BrowserToolsReason } from '@sillage/protocol'
import type { BrowserManager } from './manager.js'
import { Refusal } from '../errors.js'

/**
 * Agents and browser profiles (card #215): which profiles a session may act in, the
 * `use_browser_profile` and `list_browser_profiles` tools, and the line announcing them at start.
 * Model-facing text is in English.
 */

/** A session's account and project: what decides the profiles its agent may act in. */
export interface ProfileSession {
  id: string
  userId: string
  projectId: string | null
}

/**
 * A session may act in its account's own profiles and in its project's, whatever the account's
 * role: an administrator gets no one else's sign-ins, a member gets the project's.
 */
export function profileReachable(profile: Pick<BrowserProfileRow, 'ownerId' | 'projectId'>, session: Pick<ProfileSession, 'userId' | 'projectId'>): boolean {
  return profile.projectId === null ? profile.ownerId === session.userId : profile.projectId === session.projectId
}

export function profilesForSession(db: Db, session: Pick<ProfileSession, 'userId' | 'projectId'>): BrowserProfileRow[] {
  return db.select().from(browserProfiles)
    .where(or(
      and(isNull(browserProfiles.projectId), eq(browserProfiles.ownerId, session.userId)),
      session.projectId ? eq(browserProfiles.projectId, session.projectId) : undefined,
    ))
    .orderBy(asc(browserProfiles.name))
    .all()
}

/** The profile a session's agent currently acts in, if still reachable. */
function currentProfile(db: Db, session: ProfileSession): BrowserProfileRow | null {
  const row = db.select({ profile: browserProfiles }).from(conversationBrowserProfiles)
    .innerJoin(browserProfiles, eq(browserProfiles.id, conversationBrowserProfiles.profileId))
    .where(eq(conversationBrowserProfiles.conversationId, session.id))
    .get()
  return row && profileReachable(row.profile, session) ? row.profile : null
}

function describe(profile: BrowserProfileRow): string {
  const scope = profile.projectId === null ? 'personal' : 'project'
  return `“${profile.name}” (${scope}${profile.description ? `: ${profile.description}` : ''})`
}

const SITE_STATES: Record<BrowserSiteStatus, string> = {
  signed_in: 'signed in',
  signed_out: 'signed out',
  challenge: 'stopped by a bot check',
  error: 'last check failed',
  unknown: 'not checked yet',
}

/**
 * Where a profile is signed in, for the agent: its followed sites with what their last check
 * found, then the other hosts its cookies looked signed in to. Followed sites alone left a company's
 * single sign-on unknown until someone followed it by hand (card #234).
 */
function sitesLine(db: Db, profileId: string): string | null {
  const sites = db.select({ domain: browserProfileSites.domain, status: browserProfileSites.status }).from(browserProfileSites)
    .where(eq(browserProfileSites.profileId, profileId)).orderBy(asc(browserProfileSites.domain)).all()
  const followed = sites.map((site) => `${site.domain} ${SITE_STATES[site.status]}`)
  const raw = db.select({ signedInSites: browserProfiles.signedInSites }).from(browserProfiles).where(eq(browserProfiles.id, profileId)).get()?.signedInSites
  let others: string[] = []
  try {
    const parsed = JSON.parse(raw ?? '[]') as unknown
    if (Array.isArray(parsed)) others = parsed.filter((entry): entry is string => typeof entry === 'string' && !sites.some((site) => site.domain === entry))
  } catch {
    // A hand-edited value: the followed sites still say enough.
  }
  const parts = [...followed, ...others.map((domain) => `${domain} signed in when last opened`)]
  return parts.length ? parts.join(', ') : null
}

export class BrowserProfileRefusal extends Refusal {}

const NONE = 'The user creates profiles in Settings › Sillage browsers (their own) or on a project page (Sillage browsers tab), then signs in to sites there.'

/** `list_browser_profiles`: what this session may use, and what it uses now. */
export function listBrowserProfiles(db: Db, session: ProfileSession): string {
  const profiles = profilesForSession(db, session)
  if (profiles.length === 0) return `No browser profile is available to this session. ${NONE}`
  const current = currentProfile(db, session)
  const lines = profiles.map((profile) => {
    const sites = sitesLine(db, profile.id)
    return `- ${describe(profile)}, id ${profile.id}${profile.id === current?.id ? ' — in use by this session' : ''}${sites ? `\n  sites: ${sites}` : ''}`
  })
  return [
    'Browser profiles the user signed in to, which your `sillage-browser` tools can act in after `use_browser_profile`:',
    ...lines,
    current ? `Your browser tools act in ${describe(current)}.` : "Your browser tools act in this session's own browser, signed in to nothing.",
  ].join('\n')
}

/**
 * Points a session's browser at a profile, or back at its own with null: its agent's connection
 * drops and its live views reopen there (`resetConversation`). The agent tool and the panel's
 * choice both go through here.
 */
export function setSessionProfile(db: Db, browsers: BrowserManager, conversationId: string, profileId: string | null): void {
  // Its own browser has no use left once it works in a profile: it ran on for ten minutes, and the
  // thread's line kept pointing at it (audit of card #234, n°9).
  if (profileId !== null) browsers.close({ kind: 'conversation', conversationId }).catch(() => {})
  if (profileId === null) {
    db.delete(conversationBrowserProfiles).where(eq(conversationBrowserProfiles.conversationId, conversationId)).run()
  } else {
    db.insert(conversationBrowserProfiles).values({ conversationId, profileId, createdAt: Date.now() })
      .onConflictDoUpdate({ target: conversationBrowserProfiles.conversationId, set: { profileId, createdAt: Date.now() } })
      .run()
  }
  browsers.resetConversation(conversationId)
}

/**
 * `use_browser_profile`: points this session's browser tools at a profile, or back at its own
 * browser with `none`. The agent's current browser connection is dropped so its next tool call
 * reconnects there (Playwright MCP reconnects after a disconnect).
 */
export function useBrowserProfile(db: Db, browsers: BrowserManager, session: ProfileSession, payload: Record<string, unknown>, publicUrl: string): string {
  const wanted = typeof payload.profile === 'string' ? payload.profile.trim() : ''
  if (!wanted) throw new BrowserProfileRefusal('The `profile` parameter is required: a profile name or id from list_browser_profiles, or `none` for your own browser.')
  if (wanted.toLowerCase() === 'none') {
    setSessionProfile(db, browsers, session.id, null)
    return "Your `sillage-browser` tools act in this session's own browser again, signed in to nothing."
  }
  const profiles = profilesForSession(db, session)
  let found = profiles.filter((profile) => profile.id === wanted)
  if (found.length === 0) found = profiles.filter((profile) => profile.name.toLowerCase() === wanted.toLowerCase())
  if (found.length > 1) {
    throw new BrowserProfileRefusal(`Several profiles are named “${wanted}”: pass the id instead.\n${found.map((profile) => `- ${describe(profile)}, id ${profile.id}`).join('\n')}`)
  }
  const profile = found[0]
  if (!profile) {
    throw new BrowserProfileRefusal(profiles.length
      ? `No browser profile “${wanted}” for this session.\n${listBrowserProfiles(db, session)}`
      : `No browser profile is available to this session. ${NONE}`)
  }
  setSessionProfile(db, browsers, session.id, profile.id)
  const screen = `${publicUrl.replace(/\/$/, '')}/browser-profiles/${profile.id}`
  const sites = sitesLine(db, profile.id)
  return [
    `Your \`sillage-browser\` tools now act in browser profile ${describe(profile)}, signed in to the user's own accounts. Your next \`sillage-browser\` tool call opens a tab there.`,
    ...(sites ? [`Sites, as last checked or seen: ${sites}. Other sites may be signed in too.`] : []),
    "You see this conversation's tabs there: those you open, and those the user opens for you from this conversation's Browser panel. Other sessions' tabs, and those of the profile's own screen, stay hidden.",
    'You act as the user on these sites: ask them before anything irreversible or public (sending, posting, buying, deleting, accepting).',
    `If a site shows you signed out, ask the user to sign in again from the profile's screen: ${screen}`,
    'Call `use_browser_profile` with `none` to return to your own browser.',
  ].join('\n')
}

/**
 * What a session with the browser tools learns at start: that the user can prepare pages in its
 * browser from Sillage's panel, and the profiles it may sign in through, if any.
 */
export function browserToolsNote(db: Db, session: ProfileSession): string {
  const panel = 'The user can open your browser from Sillage\'s Browser panel and prepare a page there for you (sign in, open a form): when they mention a page they opened, call `browser_tabs` to list the tabs and select it before acting. When a page needs their account (a login form, single sign-on, a second factor, a bot check), call `request_browser_signin` rather than asking for credentials or trying to pass it.'
  const profiles = browserProfilesNote(db, session)
  return [panel, profiles, OTHER_BROWSERS].filter((part) => part !== null).join('\n\n')
}

/**
 * The user's own MCP configuration may hold another browser server with the same tool names under
 * another prefix (a `playwright` server, card #234): an agent took it for Sillage's, saw neither the
 * prepared page nor the profile, then connected to the profile's Chromium through its DevTools port.
 */
const OTHER_BROWSERS = 'Only your `sillage-browser` tools reach the browser the user sees in Sillage and their browser profiles. Other browser tools you may have (for instance a `playwright` server from the user\'s own MCP configuration) drive a separate browser that sees neither. Never connect to a Sillage browser by other means, such as its DevTools port or `DevToolsActivePort` file.'

const MISSING: Record<BrowserToolsReason | 'stale', { why: string; fix: string }> = {
  family_off: { why: 'the browser tool family is off for this project', fix: 'the project owner can turn it on in the project\'s Agents tab, “Agent tools”' },
  strict_mcp: { why: 'this session uses only its declared MCP servers (strict MCP)', fix: 'the user can turn strict MCP off in this conversation\'s settings' },
  installing: { why: 'Sillage is installing them', fix: 'they reach this session once installed; the Browser panel shows when' },
  install_failed: { why: 'their installation failed', fix: 'an administrator can retry from the Browser panel or under Settings › Agent tools' },
  no_engine: { why: 'no browser engine is installed on the host', fix: 'an administrator can install one from the Browser panel or under Settings › Agent tools' },
  stale: { why: 'this session started before they were ready', fix: 'the user can give them to this session from the Browser panel (“Give the agent access”, French interface: « Donner l\'accès à l\'agent »)' },
}

/**
 * Sent when the family is on but this session's CLI did not get the server: an agent left to guess
 * picked other browser tools and believed the profile tools' answers (card #234).
 */
export function browserMissingNote(reason: BrowserToolsReason | 'stale', error: string | null = null): string {
  const { why, fix } = MISSING[reason]
  return `Sillage's browser tools (\`sillage-browser\`) are not available in this session: ${why}${error ? ` (${error})` : ''}. The browser the user sees in Sillage's Browser panel and their browser profiles are out of your reach. Other browser tools you may have (for instance a \`playwright\` server from the user's own MCP configuration) drive a separate browser that sees neither, so do not use them for pages the user prepared in Sillage, and never connect to a Sillage browser by other means (its DevTools port or \`DevToolsActivePort\` file). When a task needs that browser, tell the user: ${fix}.`
}

/** The line a session gets at start when the user has profiles it may use. */
export function browserProfilesNote(db: Db, session: ProfileSession): string | null {
  const profiles = profilesForSession(db, session)
  if (profiles.length === 0) return null
  const current = currentProfile(db, session)
  const list = profiles.map(describe).join(', ')
  return current
    ? `Your \`sillage-browser\` tools act in browser profile ${describe(current)}, signed in to the user's accounts; others available: ${list}. Ask before anything irreversible or public; \`use_browser_profile\` switches.`
    : `The user signed in to sites in browser profiles you can use: ${list}. When a task needs one of those accounts, call \`use_browser_profile\`: your \`sillage-browser\` tools then act in it, signed in as the user. Ask before anything irreversible or public.`
}
