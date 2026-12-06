import { and, asc, eq, isNull, or } from 'drizzle-orm'
import { browserProfiles, browserProfileSites, conversationBrowserProfiles, type BrowserProfileRow, type Db } from '@sillage/db'
import type { BrowserSiteStatus } from '@sillage/protocol'
import type { BrowserManager } from './manager.js'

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

/** The sites followed in a profile and what their last check found, for the agent. */
function sitesLine(db: Db, profileId: string): string | null {
  const sites = db.select({ domain: browserProfileSites.domain, status: browserProfileSites.status }).from(browserProfileSites)
    .where(eq(browserProfileSites.profileId, profileId)).orderBy(asc(browserProfileSites.domain)).all()
  return sites.length ? sites.map((site) => `${site.domain} ${SITE_STATES[site.status]}`).join(', ') : null
}

export class BrowserProfileRefusal extends Error {}

const NONE = 'The user creates profiles in Settings › Sillage browsers (their own) or on a project page (Sillage browsers tab), then signs in to sites there.'

/** `list_browser_profiles`: what this session may use, and what it uses now. */
export function listBrowserProfiles(db: Db, session: ProfileSession): string {
  const profiles = profilesForSession(db, session)
  if (profiles.length === 0) return `No browser profile is available to this session. ${NONE}`
  const current = currentProfile(db, session)
  const lines = profiles.map((profile) => {
    const sites = sitesLine(db, profile.id)
    return `- ${describe(profile)}, id ${profile.id}${profile.id === current?.id ? ' — in use by this session' : ''}${sites ? `\n  followed sites: ${sites}` : ''}`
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
    `Your \`sillage-browser\` tools now act in browser profile ${describe(profile)}, signed in to the user's own accounts. Your next browser tool call opens a tab there.`,
    ...(sites ? [`Followed sites, as last checked: ${sites}. Other sites may be signed in too.`] : []),
    "Its other tabs (the user's, other sessions') are hidden from you: work in tabs you open; they close when your browser connection ends.",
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
  const panel = 'The user can open your browser from Sillage\'s Browser panel and prepare a page there for you (sign in, open a form): when they mention a page they opened, call `browser_tabs` to list the tabs and select it before acting.'
  const profiles = browserProfilesNote(db, session)
  return profiles ? `${panel}\n\n${profiles}` : panel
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
