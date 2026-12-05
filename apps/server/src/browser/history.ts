import { randomUUID } from 'node:crypto'
import { and, desc, eq, lt, sql } from 'drizzle-orm'
import { browserProfileHistory, browserProfileSites, type Db } from '@sillage/db'
import type { BrowserSuggestionDto } from '@sillage/protocol'

/**
 * Pages opened in browser profiles, for the address bar's suggestions (card #216). Recorded from
 * the tabs people use, never agents' own tabs (an agent reading fifty pages would bury the sites
 * people return to) nor the daemon's site visits.
 */

/** Entries kept per profile; the oldest go first. */
const KEEP = 2000
/** Entries older than this go at the next prune. */
const MAX_AGE_MS = 90 * 24 * 3_600_000
const SUGGESTIONS = 8

/**
 * Query parameters that carry a secret: an OAuth code, a sign-in link's token. Such an address is
 * not recorded, its page being reachable again without it, and a project profile's suggestions
 * being shared by its members.
 */
const SECRET_PARAMS = /[?&](code|token|access_token|id_token|refresh_token|password|passwd|secret|signature|sig|otp|ticket|magic|nonce)=/i

/** What is worth recording of an address: a web page, without its fragment, unless it carries a secret. */
export function historyEntry(raw: string): { url: string; host: string } | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || raw.length > 2048 || SECRET_PARAMS.test(url.search)) return null
  url.hash = ''
  return { url: url.toString(), host: url.host.toLowerCase() }
}

/** Where typed text and an address meet: without scheme nor `www.`, lowercase. */
function bare(value: string): string {
  return value.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '')
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

export class BrowserHistory {
  private recorded = 0

  constructor(private readonly db: Db) {}

  /** A page opened in a profile: a new entry, or one more visit of a known one. */
  record(profileId: string, address: string, title: string, now = Date.now()): void {
    const entry = historyEntry(address)
    if (!entry) return
    // A title still equal to the address is the page not having one yet.
    const named = title && title !== address ? title.slice(0, 300) : ''
    this.db.insert(browserProfileHistory)
      .values({ id: randomUUID(), profileId, url: entry.url, host: entry.host, title: named, visitCount: 1, lastVisitAt: now })
      .onConflictDoUpdate({
        target: [browserProfileHistory.profileId, browserProfileHistory.url],
        set: {
          visitCount: sql`${browserProfileHistory.visitCount} + 1`,
          lastVisitAt: now,
          ...(named ? { title: named } : {}),
        },
      })
      .run()
    if (++this.recorded % 100 === 0) this.prune(now)
  }

  /** Titles arrive after the address: kept on the entry once the page has one. */
  retitle(profileId: string, address: string, title: string): void {
    const entry = historyEntry(address)
    if (!entry || !title || title === address) return
    this.db.update(browserProfileHistory).set({ title: title.slice(0, 300) })
      .where(and(eq(browserProfileHistory.profileId, profileId), eq(browserProfileHistory.url, entry.url)))
      .run()
  }

  clear(profileId: string): number {
    return this.db.delete(browserProfileHistory).where(eq(browserProfileHistory.profileId, profileId)).run().changes
  }

  count(profileId: string): number {
    return this.db.select({ count: sql<number>`count(*)` }).from(browserProfileHistory).where(eq(browserProfileHistory.profileId, profileId)).get()?.count ?? 0
  }

  /** Drops entries past their age, then the oldest of profiles over the limit. */
  prune(now = Date.now()): void {
    this.db.delete(browserProfileHistory).where(lt(browserProfileHistory.lastVisitAt, now - MAX_AGE_MS)).run()
    const crowded = this.db.select({ profileId: browserProfileHistory.profileId }).from(browserProfileHistory)
      .groupBy(browserProfileHistory.profileId).having(sql`count(*) > ${KEEP}`).all()
    for (const { profileId } of crowded) {
      this.db.run(sql`DELETE FROM browser_profile_history WHERE profile_id = ${profileId} AND id NOT IN (
        SELECT id FROM browser_profile_history WHERE profile_id = ${profileId} ORDER BY last_visit_at DESC LIMIT ${KEEP})`)
    }
  }

  /**
   * What the address bar offers for typed text, best first: followed sites and visited hosts that
   * start with it (each as its home, ready for inline completion), then pages whose address or
   * title contains it, by visits and recency. Empty text: followed sites, then the most visited.
   */
  suggest(profileId: string, typed: string, now = Date.now()): BrowserSuggestionDto[] {
    const query = bare(typed.trim())
    const sites = this.db.select({ domain: browserProfileSites.domain, url: browserProfileSites.url }).from(browserProfileSites)
      .where(eq(browserProfileSites.profileId, profileId)).all()
    const out: Array<BrowserSuggestionDto & { score: number }> = []
    const seen = new Set<string>()
    const push = (entry: BrowserSuggestionDto, score: number) => {
      if (seen.has(entry.url)) return
      seen.add(entry.url)
      out.push({ ...entry, score })
    }

    for (const site of sites) {
      if (query && !site.domain.startsWith(query)) continue
      const host = new URL(site.url).host.toLowerCase()
      push({ url: site.url, title: site.domain, host, kind: 'site' }, query ? 1000 - site.domain.length : 500)
    }

    const pattern = `%${escapeLike(query)}%`
    const rows = this.db.select().from(browserProfileHistory)
      .where(and(
        eq(browserProfileHistory.profileId, profileId),
        query ? sql`(${browserProfileHistory.url} LIKE ${pattern} ESCAPE '\\' OR lower(${browserProfileHistory.title}) LIKE ${pattern} ESCAPE '\\')` : undefined,
      ))
      .orderBy(desc(browserProfileHistory.visitCount), desc(browserProfileHistory.lastVisitAt))
      .limit(200)
      .all()

    // Hosts that start with the text, each offered as its home: what someone typing "git" wants.
    const hosts = new Map<string, { visits: number; scheme: string; title: string; root: boolean }>()
    for (const row of rows) {
      const host = bare(row.host)
      if (query && !host.startsWith(query)) continue
      const url = new URL(row.url)
      const entry = hosts.get(row.host) ?? { visits: 0, scheme: url.protocol, title: '', root: false }
      entry.visits += row.visitCount
      if (url.pathname === '/' && !url.search) {
        entry.root = true
        entry.title = row.title
      }
      hosts.set(row.host, entry)
    }
    // A followed site already stands for its host, `www.` or not.
    const followed = new Set(sites.map((site) => site.domain))
    for (const [host, entry] of hosts) {
      if (followed.has(bare(host))) continue
      const score = query ? 900 - host.length + Math.min(entry.visits, 50) : 300 + Math.min(entry.visits, 100)
      push({ url: `${entry.scheme}//${host}/`, title: entry.root ? entry.title : '', host, kind: 'history' }, score)
    }

    for (const row of rows) {
      const address = bare(row.url)
      const title = row.title.toLowerCase()
      const relevance = !query ? 0
        : address.startsWith(query) ? 400
        : title.split(/\s+/).some((word) => word.startsWith(query)) ? 250
        : 100
      const age = now - row.lastVisitAt
      const recency = age < 86_400_000 ? 40 : age < 7 * 86_400_000 ? 20 : 0
      push({ url: row.url, title: row.title, host: row.host, kind: 'history' }, relevance + recency + Math.min(row.visitCount, 50) * 2)
    }

    return out.sort((a, b) => b.score - a.score).slice(0, SUGGESTIONS).map(({ score: _score, ...entry }) => entry)
  }
}
