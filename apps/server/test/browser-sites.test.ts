import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { browserProfiles, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { BrowserCookie, BrowserManager, SiteVisit } from '../src/browser/manager.js'
import { BrowserSiteKeeper, cookiesForDomain, detectedSites, judgeVisit, normalizeSite, pickSessionCookie } from '../src/browser/sites.js'
import type { Notifications, OutgoingNotification } from '../src/notifications/dispatcher.js'

const cookie = (name: string, domain: string, extra: Partial<BrowserCookie> = {}): BrowserCookie => ({ name, domain, expires: Date.now() / 1000 + 86400 * 14, session: false, httpOnly: true, ...extra })
const page = (finalUrl: string, title = 'Home'): SiteVisit => ({ finalUrl, title, challenge: false })

test('a site is a host without www, visited at its home unless a page is given', () => {
  assert.deepEqual(normalizeSite('github.com'), { domain: 'github.com', url: 'https://github.com/' })
  assert.deepEqual(normalizeSite('https://www.linkedin.com/feed/'), { domain: 'linkedin.com', url: 'https://www.linkedin.com/feed/' })
  assert.deepEqual(normalizeSite('http://127.0.0.1:8080'), { domain: '127.0.0.1', url: 'http://127.0.0.1:8080/' })
  assert.equal(normalizeSite('not a site'), null)
  assert.equal(normalizeSite('ftp://example.com'), null)
})

test('a site sees its own cookies, its subdomains\' and its parents\', not its neighbours\'', () => {
  const cookies = [cookie('li_at', '.www.linkedin.com'), cookie('bcookie', '.linkedin.com'), cookie('x', 'ads.linkedin.com'), cookie('y', '.example.com')]
  assert.deepEqual(cookiesForDomain('linkedin.com', cookies).map((entry) => entry.name), ['li_at', 'bcookie', 'x'])
})

test('the session cookie is a known one when the site is common, else the likeliest name', () => {
  assert.equal(pickSessionCookie('github.com', [cookie('_octo', '.github.com'), cookie('user_session', 'github.com')]), 'user_session')
  // Signed out of GitHub: everyone's `_gh_sess` is no session, the known name is still the one.
  assert.equal(pickSessionCookie('github.com', [cookie('_gh_sess', 'github.com', { session: true })]), 'user_session')
  assert.equal(pickSessionCookie('example.org', [cookie('theme', 'example.org'), cookie('auth_token', 'example.org', { httpOnly: false }), cookie('sessionid', 'example.org')]), 'sessionid')
  assert.equal(pickSessionCookie('example.org', [cookie('theme', 'example.org')]), null)
})

test('a cookie an anonymous visitor also gets is never taken for the session', () => {
  const profile = [cookie('laravel_session', 'example.org'), cookie('remember_me', 'example.org'), cookie('cf_clearance', '.example.org'), cookie('prefs', 'example.org', { httpOnly: false })]
  const anonymous = [cookie('laravel_session', 'example.org'), cookie('prefs', 'example.org')]
  // Without the comparison the framework session would win; with it, the sign-in's own cookie does.
  assert.equal(pickSessionCookie('example.org', profile), 'laravel_session')
  assert.equal(pickSessionCookie('example.org', profile, anonymous), 'remember_me')
  // Signed out: the profile holds only what everyone gets, so nothing is a session.
  assert.equal(pickSessionCookie('example.org', anonymous, anonymous), null)
  assert.equal(judgeVisit({ domain: 'example.org', sessionCookie: null, sessionCookieChosen: false }, page('https://example.org/'), anonymous, anonymous).status, 'unknown')
})

test('a visit is judged by the session cookie, the page reached, a stuck check or an error', () => {
  const site = { domain: 'github.com', sessionCookie: null, sessionCookieChosen: false }
  const signedIn = judgeVisit(site, page('https://github.com/'), [cookie('user_session', 'github.com')])
  assert.equal(signedIn.status, 'signed_in')
  assert.equal(signedIn.sessionCookie, 'user_session')
  assert.ok(signedIn.expiresAt && signedIn.expiresAt > Date.now())
  const session = judgeVisit(site, page('https://github.com/'), [cookie('user_session', 'github.com', { session: true, expires: -1 })])
  assert.deepEqual([session.status, session.sessionOnly, session.expiresAt], ['signed_in', true, null])
  // A wrong guess stored before (everyone's `_gh_sess`) does not stick on a common site.
  assert.equal(judgeVisit({ domain: 'github.com', sessionCookie: '_gh_sess', sessionCookieChosen: false }, page('https://github.com/'), [cookie('_gh_sess', 'github.com', { session: true })]).status, 'signed_out')
  // A common site without its known cookie is signed out, whatever else it set.
  assert.equal(judgeVisit(site, page('https://github.com/'), [cookie('_gh_sess', 'github.com', { session: true })]).status, 'signed_out')
  // The cookie chosen before is gone: signed out, the choice kept.
  const out = judgeVisit({ domain: 'github.com', sessionCookie: 'user_session', sessionCookieChosen: true }, page('https://github.com/login'), [cookie('_octo', 'github.com')])
  assert.deepEqual([out.status, out.sessionCookie], ['signed_out', 'user_session'])
  // An expired cookie does not count.
  assert.equal(judgeVisit({ domain: 'github.com', sessionCookie: 'user_session', sessionCookieChosen: true }, page('https://github.com/'), [cookie('user_session', 'github.com', { expires: 1 })]).status, 'signed_out')
  // No cookie known: a redirect to a sign-in page says signed out; otherwise nobody knows.
  assert.equal(judgeVisit({ domain: 'example.org', sessionCookie: null, sessionCookieChosen: false }, page('https://example.org/users/sign_in'), []).status, 'signed_out')
  assert.equal(judgeVisit({ domain: 'example.org', sessionCookie: null, sessionCookieChosen: false }, page('https://example.org/'), []).status, 'unknown')
  assert.equal(judgeVisit(site, { finalUrl: 'https://github.com/', title: 'Just a moment...', challenge: true }, []).status, 'challenge')
  assert.equal(judgeVisit(site, { error: 'net::ERR_NAME_NOT_RESOLVED' }, []).status, 'error')
})

test('detected sites hold a session-like cookie and are neither followed, stopped, common nor a bot check', () => {
  const cookies = [
    cookie('sessionid', '.example.org'), cookie('auth', 'app.example.org'), cookie('_ga', '.example.org'),
    cookie('sid', '.tracker.net', { httpOnly: false }), cookie('theme', 'nosession.io'), cookie('user_session', 'github.com'),
    cookie('cf_clearance', '.guarded.com'), cookie('laravel_session', 'shop.com'), cookie('sess', 'localhost'),
  ]
  // The subdomain folds into its parent, which then counts two session-like cookies.
  assert.deepEqual(detectedSites(cookies, ['shop.com']).map((site) => site.domain), ['example.org', 'tracker.net'])
  // The address comes from the page that set the cookie: a local http site keeps its scheme and port.
  const local = [cookie('session_id', '127.0.0.1', { sourceScheme: 'NonSecure', sourcePort: 8080 }), cookie('sessionid', 'secure.dev', { sourceScheme: 'Secure', sourcePort: 443 })]
  assert.deepEqual(detectedSites(local, []), [{ domain: '127.0.0.1', url: 'http://127.0.0.1:8080/' }, { domain: 'secure.dev', url: 'https://secure.dev/' }])
})

test('a site that signs the profile out notifies its owner once, and signing in again settles it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-browser-sites-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: dir, ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  db.insert(browserProfiles).values({ id: 'team', name: 'Team', description: '', ownerId: null, projectId: 'p', lastUsedAt: null, createdAt: 1, updatedAt: 1 }).run()

  // The browser is faked: what matters here is what each visit leads to.
  let jar: BrowserCookie[] = [cookie('user_session', 'github.com')]
  const visits: string[] = []
  const browsers = {
    visitPage: async (_profileId: string, url: string) => { visits.push(url); return page(url) },
    profileCookies: async () => jar,
    runningProfileIds: () => [],
  } as unknown as BrowserManager
  const sent: Array<{ userId: string; notification: OutgoingNotification }> = []
  const resolved: string[] = []
  const notifications = {
    dispatch: async (userId: string, notification: OutgoingNotification) => { sent.push({ userId, notification }) },
    resolve: (source: { id: string }) => { resolved.push(source.id) },
  } as unknown as Notifications
  const keeper = new BrowserSiteKeeper(db, browsers)
  keeper.setNotifications(notifications)

  // A site followed before anyone signed in to it is not a sign-out: nobody is told.
  jar = []
  const early = keeper.add('team', 'https://gitlab.com/')
  await keeper.refresh(early.id)
  assert.equal(keeper.list('team').find((entry) => entry.id === early.id)?.status, 'signed_out')
  assert.equal(sent.length, 0)
  keeper.remove(keeper.list('team').find((entry) => entry.id === early.id)!)
  resolved.length = 0
  jar = [cookie('user_session', 'github.com')]

  const added = keeper.add('team', 'github.com')
  await keeper.refresh(added.id)
  let site = keeper.list('team')[0]
  assert.equal(site?.status, 'signed_in')
  assert.equal(site?.sessionCookie, 'user_session', 'the detected cookie is kept')
  assert.ok(site?.lastSignedInAt)
  assert.deepEqual(visits.slice(-1), ['https://github.com/'])

  jar = []
  await keeper.refresh(added.id)
  await keeper.refresh(added.id)
  site = keeper.list('team')[0]
  assert.equal(site?.status, 'signed_out')
  assert.equal(sent.length, 1, 'notified once, not at every visit')
  assert.equal(sent[0]?.userId, 'owner', 'a project profile notifies the project owner')
  assert.equal(sent[0]?.notification.kind, 'browserSite')
  assert.deepEqual(sent[0]?.notification.toast, { kind: 'browserSite', profileId: 'team', profileName: 'Team', domain: 'github.com', state: 'signed_out' })

  jar = [cookie('user_session', 'github.com')]
  await keeper.refresh(added.id)
  assert.equal(keeper.list('team')[0]?.status, 'signed_in')
  assert.deepEqual(resolved, [`browser-site:${added.id}`])

  // Due sites are visited by the schedule; a manual-only site is not.
  keeper.update(keeper.list('team')[0]!, { intervalHours: 0 })
  const before = visits.length
  await keeper.tick(Date.now() + 365 * 86_400_000)
  assert.equal(visits.length, before)
  keeper.update(keeper.list('team')[0]!, { intervalHours: 6 })
  await keeper.tick(Date.now() + 7 * 3_600_000)
  assert.equal(visits.length, before + 1)
  assert.deepEqual(keeper.summaries(['team']).get('team'), { total: 1, attention: 0 })
})

test('signing in to a common site follows it by itself, without a visit, unless a person stopped following it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-browser-discover-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'me', username: 'me', displayName: 'me', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(browserProfiles).values({ id: 'perso', name: 'Perso', description: '', ownerId: 'me', projectId: null, lastUsedAt: null, createdAt: 1, updatedAt: 1 }).run()

  let jar: BrowserCookie[] | null = [cookie('user_session', 'github.com'), cookie('li_at', '.www.linkedin.com', { expires: Date.now() / 1000 + 86400 * 365 }), cookie('sessionid', 'example.org'), cookie('_gh_sess', 'gitlab.com')]
  const visits: string[] = []
  const browsers = {
    profileCookiesIfRunning: async () => jar,
    visitPage: async (_profileId: string, url: string) => { visits.push(url); return page(url) },
    profileCookies: async () => jar ?? [],
    anonymousCookies: async () => [],
  } as unknown as BrowserManager
  const keeper = new BrowserSiteKeeper(db, browsers)

  const added = await keeper.discover('perso')
  assert.deepEqual(added.map((site) => [site.domain, site.status, site.sessionCookie, site.sessionCookieChosen]).sort(), [
    ['github.com', 'signed_in', 'user_session', false],
    ['linkedin.com', 'signed_in', 'li_at', false],
  ])
  assert.ok(added.every((site) => site.expiresAt && site.lastRefreshAt), 'they start as checked, with their expiry')
  assert.equal(visits.length, 0, 'no visit, which would start a closing browser again')
  assert.deepEqual(await keeper.discover('perso'), [], 'followed once')
  // The other session-like cookies are offered, not followed.
  assert.deepEqual(keeper.detected('perso', jar ?? []).map((site) => site.domain), ['example.org'])

  // Stopping to follow a site is a choice the next discovery respects.
  keeper.remove(keeper.list('perso').find((site) => site.domain === 'github.com')!)
  assert.deepEqual(await keeper.discover('perso'), [])
  assert.deepEqual(keeper.list('perso').map((site) => site.domain), ['linkedin.com'])
  // Following it again by hand lifts it.
  keeper.add('perso', 'github.com')
  const [profile] = db.select().from(browserProfiles).all()
  assert.equal(profile?.ignoredSites, '[]')
  // A closed browser has no cookies to read: nothing is decided.
  jar = null
  assert.deepEqual(await keeper.discover('perso'), [])
})

test('a visit that fails is tried again in an hour, five times, then as often as the site asks', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-browser-retries-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'me', username: 'me', displayName: 'me', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(browserProfiles).values({ id: 'perso', name: 'Perso', description: '', ownerId: 'me', projectId: null, lastUsedAt: null, createdAt: 1, updatedAt: 1 }).run()

  let failing: Error | null = new Error('The browser engine stopped at launch.')
  let visits = 0
  let held: Promise<never> | null = null
  const browsers = {
    visitPage: async (_profileId: string, url: string) => {
      visits++
      if (held) return held
      if (failing) throw failing
      return page(url)
    },
    profileCookies: async () => [cookie('user_session', 'github.com')],
    runningProfileIds: () => [],
  } as unknown as BrowserManager
  const keeper = new BrowserSiteKeeper(db, browsers)
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000_000_000 })
  /** Visits made each hour, for a number of hours. */
  const hours = async (count: number) => {
    const before = visits
    for (let i = 0; i < count; i++) {
      t.mock.timers.setTime(Date.now() + 3_600_000)
      await keeper.tick()
    }
    return visits - before
  }
  const site = keeper.add('perso', 'github.com')
  keeper.update(keeper.list('perso')[0]!, { intervalHours: 24 })
  await keeper.refresh(site.id)
  assert.equal(visits, 2, 'its first visit, and the one just asked for')

  // Two failures so far: four more hourly visits, then one a day.
  assert.equal(await hours(4), 4)
  assert.equal(await hours(23), 0)
  assert.equal(await hours(1), 1)
  assert.equal(keeper.list('perso')[0]?.status, 'error')
  failing = null
  assert.equal(await hours(24), 1)
  assert.equal(keeper.list('perso')[0]?.status, 'signed_in')
  // Settled: the next failure is tried again as the first was.
  failing = new Error('net::ERR_TIMED_OUT')
  assert.equal(await hours(24), 1)
  assert.equal(await hours(2), 2)

  // The daemon stopping takes the browser away from a visit: its site is left as it was known.
  failing = null
  await keeper.refresh(site.id)
  let drop = () => {}
  held = new Promise((_resolve, reject) => { drop = () => reject(new Error('DevTools connection closed')) })
  const visit = keeper.refresh(site.id)
  keeper.stop()
  drop()
  assert.equal(await visit, null)
  assert.equal(keeper.list('perso')[0]?.status, 'signed_in')
})
