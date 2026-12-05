import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { browserProfiles, browserProfileSites, projects, type BrowserProfileRow, type BrowserProfileSiteRow, type Db } from '@sillage/db'
import { BROWSER_SITE_DEFAULT_INTERVAL, type BrowserProfileSiteDto, type BrowserSiteStatus, type NotificationSource } from '@sillage/protocol'
import type { Notifications } from '../notifications/dispatcher.js'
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

/** Names that usually carry a session or a sign-in token. */
const SESSION_NAME = /(^|[_.-])(sess|session|sessionid|sid|auth|token|login|logged|jwt|user)([_.-]|$)/i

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
export function cookiesForDomain(domain: string, cookies: BrowserCookie[]): BrowserCookie[] {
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

/** Hosts holding cookies in a profile, most cookies first, without those already followed. */
export function siteSuggestions(cookies: BrowserCookie[], followed: string[]): string[] {
  const counts = new Map<string, number>()
  for (const cookie of cookies) {
    const host = cookie.domain.replace(/^\./, '').replace(/^www\./, '').toLowerCase()
    if (!host.includes('.')) continue
    counts.set(host, (counts.get(host) ?? 0) + 1)
  }
  return [...counts.entries()]
    .filter(([host]) => !followed.some((domain) => host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`)))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([host]) => host)
}

/** Statuses that need the person: notified when a site enters one, resolved when it signs in again. */
const NEEDS_PERSON: readonly BrowserSiteStatus[] = ['signed_out', 'challenge']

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
  private timer: NodeJS.Timeout | null = null
  private notifications: Notifications | null = null
  private readonly chains = new Map<string, Promise<unknown>>()
  private readonly refreshing = new Set<string>()
  private ticking = false

  constructor(private readonly db: Db, private readonly browsers: BrowserManager) {}

  /** Where change notifications go; without it (tests), statuses still update. */
  setNotifications(notifications: Notifications): void {
    this.notifications = notifications
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => { this.tick().catch(() => {}) }, 60_000)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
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

  remove(row: BrowserProfileSiteRow): void {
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

  /** Due sites, grouped by profile, one profile after another. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      const due = this.db.select().from(browserProfileSites).all()
        .filter((site) => site.intervalHours > 0 && !this.refreshing.has(site.id) && (site.lastRefreshAt === null || site.lastRefreshAt + site.intervalHours * 3_600_000 <= now))
      const byProfile = new Map<string, string[]>()
      for (const site of due) byProfile.set(site.profileId, [...(byProfile.get(site.profileId) ?? []), site.id])
      for (const ids of byProfile.values()) {
        for (const id of ids) await this.refresh(id).catch(() => {})
      }
    } finally {
      this.ticking = false
    }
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
    }
    const outcome = judgeVisit(site, visit, cookies, anonymous)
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
    await this.announce(site, outcome.status).catch((err: unknown) => process.stderr.write(`[browser-sites] notification failed: ${String(err)}\n`))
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

/** Who hears about a profile: its account, or the owner of its project. */
function profileOwner(db: Db, profile: BrowserProfileRow): string | null {
  if (profile.projectId === null) return profile.ownerId
  return db.select({ ownerId: projects.ownerId }).from(projects).where(eq(projects.id, profile.projectId)).get()?.ownerId ?? null
}
