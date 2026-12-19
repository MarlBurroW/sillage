import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { browserProfiles, browserProfileSites, projects, type BrowserProfileRow, type BrowserProfileSiteRow, type Db } from '@sillage/db'
import { BROWSER_SITE_DEFAULT_INTERVAL, type BrowserLaunchCode, type BrowserProfileSiteDto, type BrowserSiteStatus, type NotificationSource } from '@sillage/protocol'
import type { Notifications } from '../notifications/dispatcher.js'
import { PeriodicTask } from '../lifecycle/periodic-task.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import { BrowserLaunchError } from './chromium.js'
import type { BrowserCookie, BrowserManager, SiteVisit } from './manager.js'

/**
 * Sites followed in browser profiles (card #215): a visit on a schedule, from a background tab of
 * the profile's browser, renews sliding sessions (most sites extend their session cookie on every
 * signed-in request); the cookies read afterwards say whether the profile is still signed in and
 * until when. A site that signs the profile out, or a bot check that will not clear by itself,
 * notifies whoever owns the profile, with a link to sign in again from its screen.
 *
 * It cannot keep every site signed in: a site may end sessions at a fixed age, ask for a second
 * factor again, or put a check in front only a person can pass (probe of 5 Dec 2026: Cloudflare's
 * automatic check clears, its "Verify you are human" box refuses clicks sent over DevTools). The
 * point is to say clearly what holds and to make signing in again quick.
 */

/** Cookies known to carry the session of common sites; elsewhere a name heuristic picks one. */
const KNOWN_SESSION_COOKIES: Record<string, string[]> = {
  'github.com': ['user_session'],
  'linkedin.com': ['li_at'],
  'reddit.com': ['reddit_session'],
  'google.com': ['__Secure-1PSID', 'SID'],
  'youtube.com': ['__Secure-1PSID', 'SID'],
  'x.com': ['auth_token'],
  'twitter.com': ['auth_token'],
  'facebook.com': ['c_user'],
  'instagram.com': ['sessionid'],
  'gitlab.com': ['_gitlab_session'],
  'notion.so': ['token_v2'],
  'slack.com': ['d'],
  'atlassian.net': ['cloud.session.token'],
  'stackoverflow.com': ['acct'],
}

/** Names that usually carry a session or a sign-in token; "remember me" cookies too (audit of card #234, n°17). */
const SESSION_NAME = /(^|[_.-])(sess|session|sessionid|sid|auth|token|login|logged|jwt|user|remember|rememberme)([_.-]|$)/i

/** Where sites send someone signed out. */
const SIGN_IN_PATH = /\/(log-?in|sign-?in|sign_in|auth|checkpoint|authwall|session\/new|accounts?\/login)([/?#]|$)|accounts\.google\.com\/(v3\/)?signin/i

/** A host or a page, as typed: `github.com`, `https://www.linkedin.com/feed/`. */
export function normalizeSite(input: string): { domain: string; url: string } | null {
  const raw = input.trim()
  let parsed: URL
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const host = parsed.hostname.toLowerCase()
  if (!host.includes('.') && host !== 'localhost') return null
  const domain = host.replace(/^www\./, '')
  // A bare host is visited at its home; a page given is the page visited.
  const url = parsed.pathname === '/' && !parsed.search ? `${parsed.protocol}//${host}${parsed.port ? `:${parsed.port}` : ''}/` : parsed.toString()
  return { domain, url }
}

/** Cookies a site sees: its own, its subdomains', and those of parent domains it falls under. */
export function cookiesForDomain<T extends Pick<BrowserCookie, 'domain'>>(domain: string, cookies: T[]): T[] {
  return cookies.filter((cookie) => {
    const host = cookie.domain.replace(/^\./, '').toLowerCase()
    return host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`)
  })
}

export function knownSessionCookies(domain: string): string[] {
  return Object.entries(KNOWN_SESSION_COOKIES).find(([site]) => domain === site || domain.endsWith(`.${site}`))?.[1] ?? []
}

/** Bot checks' and load balancers' cookies, which say nothing about signing in. */
const NOT_A_SESSION = /^(cf_|__cf|_cf|__ddg|datadome|_px|ak_bmsc|bm_|AWSALB)/i

/**
 * The cookie that most likely means signed in. A common site's known one, present or not: its
 * absence then means signed out, whatever other cookies an anonymous visitor got (GitHub gives
 * everyone `_gh_sess`). Elsewhere, among the cookies an anonymous visitor does not get when that
 * is known (`anonymous`), a session-like name first, then those scripts cannot read, then the
 * longest-lived; without that comparison, only a session-like name.
 */
export function pickSessionCookie(domain: string, cookies: BrowserCookie[], anonymous: BrowserCookie[] | null = null): string | null {
  const known = knownSessionCookies(domain)
  if (known.length) return known.find((name) => cookies.some((cookie) => cookie.name === name)) ?? known[0] ?? null
  const everyone = new Set((anonymous ?? []).map((cookie) => cookie.name))
  const candidates = cookies
    .filter((cookie) => !NOT_A_SESSION.test(cookie.name) && !everyone.has(cookie.name) && (anonymous !== null || SESSION_NAME.test(cookie.name)))
    .sort((a, b) => Number(SESSION_NAME.test(b.name)) - Number(SESSION_NAME.test(a.name))
      // HttpOnly first: a cookie the page's scripts cannot read is far more often the session.
      || Number(b.httpOnly) - Number(a.httpOnly)
      || (b.session ? 0 : b.expires) - (a.session ? 0 : a.expires))
  return candidates[0]?.name ?? null
}

export interface SiteOutcome {
  status: BrowserSiteStatus
  detail: string | null
  sessionCookie: string | null
  expiresAt: number | null
  sessionOnly: boolean
}

/**
 * What a visit says about a site's session. Pure: the decisions are tested on their own.
 * `anonymous`: the cookies an anonymous visitor got, when the session cookie is still to be found.
 */
export function judgeVisit(site: Pick<BrowserProfileSiteRow, 'domain' | 'sessionCookie' | 'sessionCookieChosen'>, visit: SiteVisit, cookies: BrowserCookie[], anonymous: BrowserCookie[] | null = null, now = Date.now()): SiteOutcome {
  const none = { sessionCookie: site.sessionCookie, expiresAt: null, sessionOnly: false }
  if (visit.error !== undefined) return { ...none, status: 'error', detail: visit.error }
  if (visit.challenge) return { ...none, status: 'challenge', detail: visit.title || visit.finalUrl }
  const own = cookiesForDomain(site.domain, cookies)
  const name = settledCookie(site) ?? pickSessionCookie(site.domain, own, anonymous ? cookiesForDomain(site.domain, anonymous) : null)
  if (name) {
    const cookie = own
      .filter((entry) => entry.name === name && (entry.session || entry.expires * 1000 > now))
      .sort((a, b) => (b.session ? Infinity : b.expires) - (a.session ? Infinity : a.expires))[0]
    if (cookie) return { status: 'signed_in', detail: null, sessionCookie: name, expiresAt: cookie.session ? null : Math.round(cookie.expires * 1000), sessionOnly: cookie.session }
    return { ...none, sessionCookie: name, status: 'signed_out', detail: `No ${name} cookie after the visit (${visit.finalUrl})` }
  }
  if (SIGN_IN_PATH.test(visit.finalUrl)) return { ...none, status: 'signed_out', detail: `Sent to ${visit.finalUrl}` }
  return { ...none, status: 'unknown', detail: 'No cookie recognised as the session: choose one in the site settings.' }
}

/**
 * The session cookie to judge by without detecting it again: one a person chose, or one detected
 * earlier on an uncommon site (where detection compared with an anonymous visit). A common site's
 * detected cookie is detected again at every visit, from its known names.
 */
export function settledCookie(site: Pick<BrowserProfileSiteRow, 'domain' | 'sessionCookie' | 'sessionCookieChosen'>): string | null {
  if (site.sessionCookieChosen) return site.sessionCookie
  return knownSessionCookies(site.domain).length ? null : site.sessionCookie
}

const sameSite = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)

/** Where a cookie's site answers: the scheme and port of the page that set it, https by default. */
function siteUrl(host: string, cookie: BrowserCookie): string {
  const scheme = cookie.sourceScheme === 'NonSecure' ? 'http' : 'https'
  const port = cookie.sourcePort && cookie.sourcePort > 0 && cookie.sourcePort !== (scheme === 'http' ? 80 : 443) ? `:${cookie.sourcePort}` : ''
  return `${scheme}://${host}${port}/`
}

/**
 * Hosts whose cookies look like a sign-in (a session-like name, not a bot check's), offered for a
 * one-click follow, with the address their site answers at: neither followed, nor stopped by a
 * person, nor a common site (those follow by themselves once signed in). A subdomain folds into its
 * listed parent. Most such cookies first.
 */
export function detectedSites(cookies: BrowserCookie[], skip: string[]): Array<{ domain: string; url: string }> {
  const found = new Map<string, { count: number; url: string }>()
  for (const cookie of cookies) {
    if (!SESSION_NAME.test(cookie.name) || NOT_A_SESSION.test(cookie.name)) continue
    const host = cookie.domain.replace(/^\./, '').replace(/^www\./, '').toLowerCase()
    if (!host.includes('.') || knownSessionCookies(host).length > 0 || skip.some((domain) => sameSite(host, domain))) continue
    const entry = found.get(host)
    found.set(host, { count: (entry?.count ?? 0) + 1, url: entry?.url ?? siteUrl(host, cookie) })
  }
  const kept: string[] = []
  for (const host of [...found.keys()].sort((a, b) => a.length - b.length)) {
    const parent = kept.find((listed) => host.endsWith(`.${listed}`))
    const entry = found.get(host)
    const listed = parent ? found.get(parent) : undefined
    if (listed && entry) listed.count += entry.count
    else kept.push(host)
  }
  return kept
    .sort((a, b) => (found.get(b)?.count ?? 0) - (found.get(a)?.count ?? 0) || a.localeCompare(b))
    .slice(0, 12)
    .map((domain) => ({ domain, url: found.get(domain)?.url ?? `https://${domain}/` }))
}

/**
 * Every host these cookies look signed in to: common sites by their known session cookie, others
 * by a session-like name. For a person keeping a conversation's sign-ins in a profile (card #234).
 */
export function signedInHosts(cookies: BrowserCookie[], now = Date.now()): Array<{ domain: string; url: string }> {
  const known: Array<{ domain: string; url: string }> = []
  for (const [domain, names] of Object.entries(KNOWN_SESSION_COOKIES)) {
    const signedIn = cookiesForDomain(domain, cookies).some((cookie) => names.includes(cookie.name) && (cookie.session || cookie.expires * 1000 > now))
    const site = signedIn ? normalizeSite(domain) : null
    if (site) known.push(site)
  }
  return [...known, ...detectedSites(cookies, [])]
}

/** The hosts a person stopped following in a profile, from its stored JSON list. */
export function ignoredSites(profile: Pick<BrowserProfileRow, 'ignoredSites'>): string[] {
  try {
    const value = JSON.parse(profile.ignoredSites) as unknown
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

/** Statuses that need the person: notified when a site enters one, resolved when it signs in again. */
const NEEDS_PERSON: readonly BrowserSiteStatus[] = ['signed_out', 'challenge']

/**
 * A visit that failed, the browser not opening or the site not answering, is tried again after
 * this long rather than at the site's own frequency, a few times in a row: a failure that cleared
 * in an hour left sites unchecked for a day or more (card #253).
 */
const RETRY_MS = 3_600_000
const MAX_RETRIES = 5

/** Launch refusals that pass by themselves: nobody needs to hear of them. */
const PASSING: readonly BrowserLaunchCode[] = ['too_many_browsers', 'start_timeout', 'shutting_down']

/** Why a site cannot be followed or changed; the code reaches the interface, which words it. */
export class BrowserSiteRefusal extends Error {
  constructor(readonly code: 'invalid' | 'taken' | 'other_host', message: string) {
    super(message)
  }
}

/**
 * Visits followed sites when due, one profile at a time (each visit may start a browser, a few
 * hundred MB), and on demand from the interface. Visits of one profile run one after another.
 */
export class BrowserSiteKeeper {
  /** A failed pass is as silent as a failed visit: each visit records its own outcome on its site. */
  private readonly loop: PeriodicTask
  private readonly chains = new Map<string, Promise<unknown>>()
  private readonly refreshing = new Set<string>()
  /** Failed visits in a row, per site. */
  private readonly failures = new Map<string, number>()
  /** Profiles whose owner was told that they do not open. */
  private readonly unopenedProfiles = new Set<string>()
  private stopped = false

  constructor(
    private readonly db: Db,
    private readonly browsers: BrowserManager,
    /** Where change notifications go; without it (tests), statuses still update. */
    private readonly notifications: Pick<Notifications, 'dispatch' | 'resolve'> | null = null,
    /** The browsers': a site is one of their profiles' and logs as such. */
    private readonly logger: Logger = subsystemLogger('browser'),
  ) {
    this.loop = new PeriodicTask({ name: 'browser site pass', everyMs: 60_000, run: (signal) => this.pass(Date.now(), signal).catch(() => {}), logger })
  }

  start(): void {
    this.loop.start()
  }

  /**
   * A visit under way loses its browser as the daemon stops, which says nothing of its site.
   * Waits for the pass in progress (bounded, `PeriodicTask`), whose visits then end at once.
   */
  stop(): Promise<void> {
    this.stopped = true
    return this.loop.stop()
  }

  toDto(row: BrowserProfileSiteRow): BrowserProfileSiteDto {
    return {
      id: row.id,
      profileId: row.profileId,
      domain: row.domain,
      url: row.url,
      sessionCookie: row.sessionCookie,
      sessionCookieChosen: row.sessionCookieChosen,
      intervalHours: row.intervalHours,
      status: row.status,
      statusDetail: row.statusDetail,
      expiresAt: row.expiresAt,
      sessionOnly: row.sessionOnly,
      lastRefreshAt: row.lastRefreshAt,
      lastSignedInAt: row.lastSignedInAt,
      refreshing: this.refreshing.has(row.id),
    }
  }

  list(profileId: string): BrowserProfileSiteRow[] {
    return this.db.select().from(browserProfileSites).where(eq(browserProfileSites.profileId, profileId)).orderBy(asc(browserProfileSites.domain)).all()
  }

  /**
   * Follows the common sites the profile is signed in to and does not follow yet, unless a person
   * stopped following them: signing in is enough, nobody has to list them. Read from the cookies
   * of the profile's running browser, or those given (read just before it closes). A site followed
   * this way starts signed in, as of these cookies: no visit, which would start the browser again.
   */
  async discover(profileId: string, given?: BrowserCookie[]): Promise<BrowserProfileSiteRow[]> {
    const cookies = given ?? await this.browsers.profileCookiesIfRunning(profileId)
    const profile = this.db.select().from(browserProfiles).where(eq(browserProfiles.id, profileId)).get()
    if (!cookies || !profile) return []
    const followed = this.list(profileId).map((site) => site.domain)
    // Where else it looks signed in, for agents choosing a profile (card #234): kept, since the
    // cookies can only be read while its browser runs.
    const signedIn = JSON.stringify(detectedSites(cookies, followed).map((site) => site.domain))
    if (signedIn !== profile.signedInSites) this.db.update(browserProfiles).set({ signedInSites: signedIn }).where(eq(browserProfiles.id, profileId)).run()
    const skip = [...followed, ...ignoredSites(profile)]
    const now = Date.now()
    const added: BrowserProfileSiteRow[] = []
    for (const [domain, names] of Object.entries(KNOWN_SESSION_COOKIES)) {
      if (skip.includes(domain)) continue
      const cookie = cookiesForDomain(domain, cookies).find((entry) => names.includes(entry.name) && (entry.session || entry.expires * 1000 > now))
      if (!cookie) continue
      const site = normalizeSite(domain)
      if (!site) continue
      const row: BrowserProfileSiteRow = {
        id: randomUUID(), profileId, domain: site.domain, url: site.url, sessionCookie: cookie.name, sessionCookieChosen: false,
        intervalHours: BROWSER_SITE_DEFAULT_INTERVAL, status: 'signed_in', statusDetail: null,
        expiresAt: cookie.session ? null : Math.round(cookie.expires * 1000), sessionOnly: cookie.session,
        lastRefreshAt: now, lastSignedInAt: now, createdAt: now, updatedAt: now,
      }
      // A visit may have followed it meanwhile: the unique index keeps a single row.
      if (this.db.insert(browserProfileSites).values(row).onConflictDoNothing().run().changes > 0) added.push(row)
    }
    return added
  }

  /** Detected hosts worth offering for this profile, from these cookies. */
  detected(profileId: string, cookies: BrowserCookie[]): Array<{ domain: string; url: string }> {
    const profile = this.db.select().from(browserProfiles).where(eq(browserProfiles.id, profileId)).get()
    if (!profile) return []
    return detectedSites(cookies, [...this.list(profileId).map((site) => site.domain), ...ignoredSites(profile)])
  }

  /** Records a person's choice to follow or stop following a host, which automatic following respects. */
  private setIgnored(profileId: string, domain: string, ignored: boolean): void {
    const profile = this.db.select().from(browserProfiles).where(eq(browserProfiles.id, profileId)).get()
    if (!profile) return
    const others = ignoredSites(profile).filter((entry) => entry !== domain)
    this.db.update(browserProfiles).set({ ignoredSites: JSON.stringify(ignored ? [...others, domain].sort() : others) })
      .where(eq(browserProfiles.id, profileId)).run()
  }

  /** Follows a site; its first visit starts at once, in the background. */
  add(profileId: string, input: string): BrowserProfileSiteRow {
    const site = normalizeSite(input)
    if (!site) throw new BrowserSiteRefusal('invalid', 'Not a web address.')
    const taken = this.db.select({ id: browserProfileSites.id }).from(browserProfileSites)
      .where(and(eq(browserProfileSites.profileId, profileId), eq(browserProfileSites.domain, site.domain))).get()
    if (taken) throw new BrowserSiteRefusal('taken', 'This site is already followed in this profile.')
    const now = Date.now()
    const row: BrowserProfileSiteRow = {
      id: randomUUID(), profileId, domain: site.domain, url: site.url, sessionCookie: null, sessionCookieChosen: false, intervalHours: BROWSER_SITE_DEFAULT_INTERVAL,
      status: 'unknown', statusDetail: null, expiresAt: null, sessionOnly: false, lastRefreshAt: null, lastSignedInAt: null, createdAt: now, updatedAt: now,
    }
    this.db.insert(browserProfileSites).values(row).run()
    this.setIgnored(profileId, site.domain, false)
    this.refresh(row.id).catch(() => {})
    return row
  }

  update(row: BrowserProfileSiteRow, changes: { url?: string; sessionCookie?: string | null; intervalHours?: number }): BrowserProfileSiteRow {
    const next = { ...row, updatedAt: Date.now() }
    if (changes.url !== undefined) {
      const site = normalizeSite(changes.url)
      if (!site) throw new BrowserSiteRefusal('invalid', 'Not a web address.')
      if (site.domain !== row.domain) throw new BrowserSiteRefusal('other_host', `The page must stay on ${row.domain}: follow another site separately.`)
      next.url = site.url
    }
    // A cookie picked by hand is kept as chosen; automatic detection starts over from nothing.
    if (changes.sessionCookie !== undefined) {
      next.sessionCookie = changes.sessionCookie
      next.sessionCookieChosen = changes.sessionCookie !== null
    }
    if (changes.intervalHours !== undefined) next.intervalHours = changes.intervalHours
    this.db.update(browserProfileSites).set({ url: next.url, sessionCookie: next.sessionCookie, sessionCookieChosen: next.sessionCookieChosen, intervalHours: next.intervalHours, updatedAt: next.updatedAt })
      .where(eq(browserProfileSites.id, row.id)).run()
    return next
  }

  /** Stops following a site, still signed in; automatic following will not bring it back. */
  remove(row: BrowserProfileSiteRow): void {
    this.db.delete(browserProfileSites).where(eq(browserProfileSites.id, row.id)).run()
    this.setIgnored(row.profileId, row.domain, true)
    this.notifications?.resolve(siteSource(row.id))
  }

  /**
   * Signs the profile out of a site and stops following it. Not recorded as stopped by a person:
   * signing in to it again is a new choice, which automatic following then respects. Queued
   * behind any visit of the profile, which would otherwise read the cookies being deleted.
   */
  async signOut(row: BrowserProfileSiteRow): Promise<void> {
    const previous = this.chains.get(row.profileId) ?? Promise.resolve()
    const run = previous.then(() => this.browsers.signOut(row.profileId, row.domain, row.url))
    this.chains.set(row.profileId, run.catch(() => {}))
    await run
    this.db.delete(browserProfileSites).where(eq(browserProfileSites.id, row.id)).run()
    this.notifications?.resolve(siteSource(row.id))
  }

  /** Visits a site now, after any visit of the same profile already under way. */
  refresh(siteId: string): Promise<BrowserProfileSiteRow | null> {
    const row = this.db.select().from(browserProfileSites).where(eq(browserProfileSites.id, siteId)).get()
    if (!row) return Promise.resolve(null)
    this.refreshing.add(siteId)
    const previous = this.chains.get(row.profileId) ?? Promise.resolve()
    const run = previous.then(() => this.visit(siteId)).finally(() => this.refreshing.delete(siteId))
    this.chains.set(row.profileId, run.catch(() => {}))
    return run
  }

  /**
   * Each pass first follows what open profile browsers signed in to (someone may be signing in
   * right now), then visits due sites, grouped by profile, one profile after another.
   */
  tick(now = Date.now()): Promise<void> {
    return this.loop.tick((signal) => this.pass(now, signal))
  }

  private async pass(now: number, signal: AbortSignal): Promise<void> {
    for (const profileId of this.browsers.runningProfileIds()) await this.discover(profileId).catch(() => [])
    const due = this.db.select().from(browserProfileSites).all().filter((site) => !this.refreshing.has(site.id) && this.isDue(site, now))
    const byProfile = new Map<string, string[]>()
    for (const site of due) byProfile.set(site.profileId, [...(byProfile.get(site.profileId) ?? []), site.id])
    for (const ids of byProfile.values()) {
      for (const id of ids) {
        // Still due at the next start.
        if (signal.aborted) return
        await this.refresh(id).catch(() => {})
      }
    }
  }

  private isDue(site: BrowserProfileSiteRow, now: number): boolean {
    if (site.intervalHours === 0) return false
    if (site.lastRefreshAt === null) return true
    const interval = site.intervalHours * 3_600_000
    const retrying = site.status === 'error' && (this.failures.get(site.id) ?? 0) <= MAX_RETRIES
    return site.lastRefreshAt + (retrying ? Math.min(RETRY_MS, interval) : interval) <= now
  }

  /**
   * A profile's browser did not start for a visit or for an agent, with nobody there to see it:
   * its owner is told, once, until it opens again. One stayed shut for a day in silence, its
   * scheduled work failing behind it (9 Dec 2026).
   */
  unopened(profileId: string, err: unknown): void {
    if (!(err instanceof BrowserLaunchError) || PASSING.includes(err.code) || this.unopenedProfiles.has(profileId)) return
    const notifications = this.notifications
    const profile = this.db.select().from(browserProfiles).where(eq(browserProfiles.id, profileId)).get()
    const recipient = profile ? profileOwner(this.db, profile) : null
    if (!notifications || !profile || !recipient) return
    this.unopenedProfiles.add(profileId)
    const to = `/browser-profiles/${profile.id}`
    notifications.dispatch(recipient, {
      kind: 'browserSite',
      source: profileSource(profileId),
      projectId: profile.projectId,
      push: {
        kind: 'browserSite',
        title: `Browser profile “${profile.name}” does not open`,
        body: err.message,
        url: to,
        tag: `browser-profile-${profile.id}`,
        profileName: profile.name,
        siteState: 'unopened',
      },
      toast: { kind: 'browserSite', profileId: profile.id, profileName: profile.name, domain: null, state: 'unopened', reason: err.code },
    }).catch((err: unknown) => this.logger.warn({ err, profileId: profile.id }, 'followed site notification failed'))
  }

  /** Nothing left to tell of it: it opened, or it is deleted. */
  settled(profileId: string): void {
    this.unopenedProfiles.delete(profileId)
    this.notifications?.resolve(profileSource(profileId))
  }

  private async visit(siteId: string): Promise<BrowserProfileSiteRow | null> {
    const site = this.db.select().from(browserProfileSites).where(eq(browserProfileSites.id, siteId)).get()
    if (!site) return null
    let visit: SiteVisit
    let cookies: BrowserCookie[] = []
    let anonymous: BrowserCookie[] | null = null
    try {
      visit = await this.browsers.visitPage(site.profileId, site.url)
      if (visit.error === undefined) cookies = await this.browsers.profileCookies(site.profileId)
      // Until its session cookie is known, an uncommon site is compared with an anonymous visit.
      if (visit.error === undefined && !visit.challenge && settledCookie(site) === null && knownSessionCookies(site.domain).length === 0) {
        anonymous = await this.browsers.anonymousCookies(site.profileId, site.url).catch(() => null)
      }
    } catch (err) {
      visit = { error: err instanceof Error ? err.message : String(err) }
      this.unopened(site.profileId, err)
    }
    if (this.stopped) return null
    const outcome = judgeVisit(site, visit, cookies, anonymous)
    if (outcome.status === 'error') this.failures.set(siteId, (this.failures.get(siteId) ?? 0) + 1)
    else this.failures.delete(siteId)
    const now = Date.now()
    // Still there? The site may have been removed during the visit.
    const changed = this.db.update(browserProfileSites).set({
      status: outcome.status,
      statusDetail: outcome.detail,
      sessionCookie: outcome.sessionCookie,
      expiresAt: outcome.expiresAt,
      sessionOnly: outcome.sessionOnly,
      lastRefreshAt: now,
      ...(outcome.status === 'signed_in' ? { lastSignedInAt: now } : {}),
      updatedAt: now,
    }).where(eq(browserProfileSites.id, siteId)).run().changes
    if (changed === 0) return null
    await this.announce(site, outcome.status).catch((err: unknown) => this.logger.warn({ err, siteId }, 'followed site notification failed'))
    return this.db.select().from(browserProfileSites).where(eq(browserProfileSites.id, siteId)).get() ?? null
  }

  /**
   * Entering signed out or a stuck check notifies the profile's owner, once the site has been seen
   * signed in; signing in again settles it.
   */
  private async announce(site: BrowserProfileSiteRow, status: BrowserSiteStatus): Promise<void> {
    const notifications = this.notifications
    if (!notifications) return
    const source = siteSource(site.id)
    if (status === 'signed_in') {
      if (NEEDS_PERSON.includes(site.status)) notifications.resolve(source)
      return
    }
    if (!NEEDS_PERSON.includes(status) || NEEDS_PERSON.includes(site.status)) return
    // A site never seen signed in (just followed, not signed in yet) has signed nobody out.
    if (site.lastSignedInAt === null) return
    const profile = this.db.select().from(browserProfiles).where(eq(browserProfiles.id, site.profileId)).get()
    if (!profile) return
    const recipient = profileOwner(this.db, profile)
    if (!recipient) return
    const state = status as 'signed_out' | 'challenge'
    const to = `/browser-profiles/${profile.id}?tab=sites`
    await notifications.dispatch(recipient, {
      kind: 'browserSite',
      source,
      projectId: profile.projectId,
      // No button of its own: opening the notification already leads to the profile's sites.
      push: {
        kind: 'browserSite',
        title: state === 'challenge' ? `${site.domain}: a check needs you` : `${site.domain}: signed out`,
        body: `Browser profile “${profile.name}”. Open it in Sillage to sign in again.`,
        url: to,
        tag: `browser-site-${site.id}`,
        domain: site.domain,
        siteState: state,
      },
      toast: { kind: 'browserSite', profileId: profile.id, profileName: profile.name, domain: site.domain, state },
    })
  }

  /** Per profile: how many sites are followed, and how many need the person. */
  summaries(profileIds: string[]): Map<string, { total: number; attention: number }> {
    const out = new Map<string, { total: number; attention: number }>()
    if (profileIds.length === 0) return out
    const rows = this.db.select({ profileId: browserProfileSites.profileId, status: browserProfileSites.status }).from(browserProfileSites)
      .where(inArray(browserProfileSites.profileId, profileIds)).all()
    for (const row of rows) {
      const entry = out.get(row.profileId) ?? { total: 0, attention: 0 }
      entry.total++
      if (row.status === 'signed_out' || row.status === 'challenge' || row.status === 'error') entry.attention++
      out.set(row.profileId, entry)
    }
    return out
  }
}

function siteSource(siteId: string): NotificationSource {
  return { type: 'system', id: `browser-site:${siteId}` }
}

function profileSource(profileId: string): NotificationSource {
  return { type: 'system', id: `browser-profile:${profileId}` }
}

/** Who hears about a profile: its account, or the owner of its project. */
function profileOwner(db: Db, profile: BrowserProfileRow): string | null {
  if (profile.projectId === null) return profile.ownerId
  return db.select({ ownerId: projects.ownerId }).from(projects).where(eq(projects.id, profile.projectId)).get()?.ownerId ?? null
}
