/**
 * Pull requests to read and review, for the fake GitHub (`startFakeGitHub({ reviewable })`): the
 * lists, one pull request in full, its files, and what a review, a comment or a merge writes. The
 * one a session watches is scripted by its own check, through `pulls`.
 */
const HOUR = 3_600_000
const sha = (seed) => String(seed).padStart(40, '0')
const at = (hours) => new Date(Date.now() - hours * HOUR).toISOString()
const page = (nodes) => ({ pageInfo: { hasPreviousPage: false }, nodes })
const by = (login) => (login ? { login } : null)

function pull({ repo, number, title, author, branch, hours, files, body = '', checks = [], asked = [], mine = author === 'you', ...over }) {
  return {
    repo, number, title, body, files, asked, checks, mine, state: 'OPEN', draft: false, mergeable: 'MERGEABLE', decision: null, mineReview: null, association: 'MEMBER',
    author, branch, hours, head: sha(number), comments: [], reviews: [], threads: [], ...over,
  }
}

/** A working day's worth: two projects, a repository Sillage does not know, every reason to look. */
export function samplePulls() {
  const throttle = [
    '@@ -0,0 +1,9 @@', '+const failures = new Map<string, Entry>()', '+', '+export function registerFailure(key: string) {',
    '+  const entry = failures.get(key) ?? { count: 0, until: 0 }', '+  entry.count += 1', '+  if (entry.count >= 5) entry.until = Date.now() + 15 * 60_000',
    '+  failures.set(key, entry)', '+}', '+',
  ].join('\n')
  const login = [
    '@@ -38,9 +38,13 @@ export async function login(request: Request) {', '   const { email, password } = await request.json()', '   if (!email) throw badRequest()', ' ',
    '-  const user = await verify(email, password)', '+  const wait = blockedFor(email, request.ip)', '+  if (wait > 0) {', "+    reply.header('Retry-After', wait)",
    "+    throw tooMany('login_blocked')", '+  }', '+  const user = await verify(email, password)', "   if (!user) registerFailure(email)", '   return session(user)', ' }',
  ].join('\n')
  const change = (path, patch, status = 'modified', previous) => {
    const lines = patch?.split('\n') ?? []
    return { filename: path, status, additions: lines.filter((line) => line.startsWith('+')).length, deletions: lines.filter((line) => line.startsWith('-')).length, ...(patch ? { patch } : {}), ...(previous ? { previous_filename: previous } : {}) }
  }
  const one = (path) => [change(path, '@@ -1,3 +1,3 @@\n const before = true\n-export const value = 1\n+export const value = 2\n export default value')]
  return [
    pull({
      repo: 'acme/workshop', number: 482, title: 'Limit sign-in attempts', author: 'camille', branch: 'auth/login-throttle', hours: 2, asked: ['you'],
      body: 'After five failures, an account waits **15 minutes**. The page shows how long is left.\n\n- counted per account and address\n- `429` instead of `401`\n\n<!-- template: remove -->',
      files: [change('src/auth/throttle.ts', throttle, 'added'), change('src/routes/login.ts', login), change('assets/lock.png', null, 'added'), change('src/auth/limits.ts', null, 'renamed', 'src/limits.ts')],
      checks: [['Unit tests', 'SUCCESS'], ['Lint', 'SUCCESS'], ['End to end', null]],
      comments: [{ id: 'c1', author: 'yanis', hours: 1, body: 'Tested on staging: the countdown is right.' }],
      reviews: [{ id: 'r1', author: 'ines', hours: 1.5, state: 'APPROVED', body: '' }],
      threads: [{ id: 't1', path: 'src/routes/login.ts', line: 42, side: 'RIGHT', resolved: false, comments: [{ id: 9001, author: 'ines', hours: 1.4, body: 'Behind our proxy, is `request.ip` the visitor’s?' }] }],
    }),
    pull({ repo: 'acme/billing', number: 479, title: 'Export invoices as PDF', author: 'yanis', branch: 'billing/pdf-export', hours: 20, files: one('src/export.ts'), checks: [['Unit tests', 'FAILURE']], mineReview: { state: 'CHANGES_REQUESTED', head: sha(1) } }),
    pull({ repo: 'acme/workshop', number: 475, title: 'Store calendar dates in UTC', author: 'ines', branch: 'fix/calendar-utc', hours: 70, files: one('src/calendar.ts'), checks: [['Unit tests', 'SUCCESS']], asked: ['team:Core'] }),
    pull({ repo: 'acme/infra', number: 91, title: 'Open the new relay’s port', author: 'marc', association: 'NONE', branch: 'net/relay', hours: 5, files: one('net/relay.ts'), checks: [['Plan', 'SUCCESS']], asked: ['you'] }),
    pull({ repo: 'acme/billing', number: 481, title: 'Fix the rounding of discounts', author: 'you', branch: 'fix/discount-rounding', hours: 1, files: one('src/discount.ts'), checks: [['Unit tests', 'FAILURE']] }),
    pull({ repo: 'acme/workshop', number: 474, title: 'Group the morning’s notifications', author: 'you', branch: 'feat/morning-digest', hours: 95, files: one('src/digest.ts'), checks: [['Unit tests', 'SUCCESS']], decision: 'APPROVED' }),
    pull({ repo: 'acme/billing', number: 477, title: 'Update test dependencies', author: 'noe', branch: 'chore/test-deps', hours: 48, files: one('src/deps.ts'), checks: [['Unit tests', 'SUCCESS']] }),
    pull({ repo: 'acme/workshop', number: 470, title: 'New home page', author: 'ines', branch: 'draft/home', hours: 140, files: one('src/home.ts'), draft: true }),
  ]
}

function graph(entry) {
  const sum = (key) => entry.files.reduce((total, file) => total + file[key], 0)
  const states = entry.checks.map(([, state]) => state)
  const state = states.includes('FAILURE') ? 'FAILURE' : states.includes(null) ? 'PENDING' : 'SUCCESS'
  const url = `https://github.com/${entry.repo}/pull/${entry.number}`
  return {
    number: entry.number, title: entry.title, url, isDraft: entry.draft, createdAt: at(entry.hours + 24), updatedAt: at(entry.hours),
    additions: sum('additions'), deletions: sum('deletions'), changedFiles: entry.files.length, baseRefName: 'main', headRefName: entry.branch, headRefOid: entry.head,
    mergeable: entry.mergeable, reviewDecision: entry.decision, viewerDidAuthor: entry.mine, author: by(entry.author), repository: { nameWithOwner: entry.repo },
    comments: { totalCount: entry.comments.length },
    reviewRequests: { nodes: entry.asked.map((name) => ({ requestedReviewer: name.startsWith('team:') ? { __typename: 'Team' } : { __typename: 'User', login: name } })) },
    viewerLatestReview: entry.mineReview ? { state: entry.mineReview.state, commit: { oid: entry.mineReview.head } } : null,
    state: entry.state, body: entry.body, authorAssociation: entry.association,
    reviews: page(entry.reviews.map((review) => ({ id: review.id, state: review.state, body: review.body, submittedAt: at(review.hours), url, author: by(review.author) }))),
    discussion: page(entry.comments.map((comment) => ({ id: comment.id, body: comment.body, createdAt: at(comment.hours), url, author: by(comment.author) }))),
    reviewThreads: page(entry.threads.map((thread) => ({
      id: thread.id, isResolved: thread.resolved, path: thread.path, line: thread.line, diffSide: thread.side,
      comments: { nodes: thread.comments.map((comment) => ({ id: `x${comment.id}`, fullDatabaseId: String(comment.id), body: comment.body, createdAt: at(comment.hours), url, author: by(comment.author) })) },
    }))),
    statusCheckRollup: entry.checks.length === 0 ? null : { state, contexts: { nodes: entry.checks.map(([name, conclusion]) => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, detailsUrl: `${url}/checks` })) } },
  }
}

/** Answers what these pull requests cover, and null for the rest of GitHub. `writes` records every publication. */
export function reviewableApi(list, { unreadable = [] } = {}) {
  const writes = []
  const open = () => list.filter((entry) => entry.state === 'OPEN')
  const nodes = (entries) => ({ nodes: entries.map(graph) })
  const answer = (method, path, body) => {
    if (path === '/graphql') {
      const viewer = { login: 'you' }
      if (body.query.includes('SillagePullInbox')) {
        return [200, { data: { viewer, requested: nodes(open().filter((entry) => entry.asked.length > 0 && !entry.mine)), reviewed: nodes(open().filter((entry) => entry.mineReview)), mine: nodes(open().filter((entry) => entry.mine)) } }]
      }
      if (body.query.includes('SillageOpenPulls')) {
        const data = { viewer }
        for (let i = 0; body.variables[`o${i}`]; i++) {
          const repo = `${body.variables[`o${i}`]}/${body.variables[`n${i}`]}`
          const found = open().filter((entry) => entry.repo === repo)
          data[`r${i}`] = unreadable.includes(repo) ? null : { pullRequests: { totalCount: found.length, ...nodes(found) } }
        }
        return [200, { data }]
      }
      if (body.query.includes('SillagePullDetail')) {
        const { owner, name, number } = body.variables
        const entry = list.find((candidate) => candidate.repo === `${owner}/${name}` && candidate.number === number)
        return [200, { data: { viewer, repository: { viewerPermission: 'WRITE', pullRequest: entry ? graph(entry) : null } } }]
      }
      return null
    }
    const match = /^\/repos\/([^/]+\/[^/]+)\/(pulls|issues)\/(\d+)(\/.*)?$/.exec(path)
    const entry = match && list.find((candidate) => candidate.repo.toLowerCase() === match[1].toLowerCase() && candidate.number === Number(match[3]))
    if (!entry) return null
    const rest = match[4] ?? ''
    if (method === 'GET' && rest === '') return [200, { head: { sha: entry.head } }]
    if (method === 'GET' && rest === '/files') return [200, entry.files]
    if (method === 'GET') return null
    writes.push({ method, path, body })
    if (rest === '/reviews') {
      const lines = new Set(entry.files.flatMap((file) => file.patch ? [file.filename] : []))
      if (body.comments.some((comment) => !lines.has(comment.path))) return [422, { message: 'Path could not be resolved' }]
      const state = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }[body.event]
      entry.reviews.push({ id: `w${writes.length}`, author: 'you', hours: 0, state, body: body.body ?? '' })
      for (const comment of body.comments) entry.threads.push({ id: `wt${comment.path}${comment.line}`, path: comment.path, line: comment.line, side: comment.side, resolved: false, comments: [{ id: 9100 + entry.threads.length, author: 'you', hours: 0, body: comment.body }] })
      entry.asked = entry.asked.filter((name) => name !== 'you')
      entry.mineReview = { state, head: entry.head }
      return [200, {}]
    }
    const reply = /^\/comments\/(\d+)\/replies$/.exec(rest)
    if (reply) {
      entry.threads.find((thread) => thread.comments[0].id === Number(reply[1])).comments.push({ id: 9200 + writes.length, author: 'you', hours: 0, body: body.body })
      return [201, {}]
    }
    if (rest === '/comments') {
      entry.comments.push({ id: `w${writes.length}`, author: 'you', hours: 0, body: body.body })
      return [201, {}]
    }
    if (rest === '/merge-async') {
      entry.state = 'MERGED'
      return [200, { status: 'merged' }]
    }
    return null
  }
  return { answer, writes, list }
}
