#!/usr/bin/env node
// Deterministic fake OpenCode 2 `opencode serve` (2.4.1 shapes): no models, networking or database.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createServer } from 'node:http'

if (process.argv.includes('--version')) {
  console.log('opencode v2.6.4')
  process.exit(0)
}

// Beside the script rather than cwd, like the 1.x fixture.
const here = dirname(process.argv[1])

// The port taken between Sillage's choice and the bind, once: the real binaries' words
// (probed with a taken port), 2.4.2 by default, 1.19.3 with FIXTURE_PORT_TAKEN_TEXT=1.
if (process.env.FIXTURE_PORT_TAKEN && !existsSync(process.env.FIXTURE_PORT_TAKEN)) {
  writeFileSync(process.env.FIXTURE_PORT_TAKEN, '')
  const port = process.argv[process.argv.indexOf('--port') + 1]
  process.stderr.write(process.env.FIXTURE_PORT_TAKEN_TEXT === '1'
    ? 'Error: Unexpected error\n\nServeError\n'
    : `ServeError: \n    at O (/$bunfs/root/chunk.js:52:10092)\n  [cause]: Error: Failed to start server. Is port ${port} in use?\n      at serve (unknown)\n}\n`)
  process.exit(1)
}
writeFileSync(join(here, 'launch.json'), JSON.stringify({
  config: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}'),
  disableProjectConfig: process.env.OPENCODE_DISABLE_PROJECT_CONFIG ?? null,
  pid: process.pid,
}))

// 2.x reads OPENCODE_PASSWORD only.
const expected = `Basic ${Buffer.from(`opencode:${process.env.OPENCODE_PASSWORD}`).toString('base64')}`
const streams = new Set()
let nextEvent = 1

const emit = (event) => {
  const frame = `id: evt_${nextEvent}\nevent: message\ndata: ${JSON.stringify({ id: `evt_${nextEvent++}`, created: Date.now(), ...event })}\n\n`
  for (const stream of streams) stream.write(frame)
}

// `ses_spent` was used before Sillage resumes it: its running total is not this run's spending.
const session = (id) => ({
  id, projectID: 'global', model: { id: 'small', providerID: 'fixture', variant: 'default' }, cost: id === 'ses_spent' ? 2 : 0,
  tokens: { input: id === 'ses_spent' ? 5000 : 0, output: id === 'ses_spent' ? 300 : 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 },
  location: { directory: process.cwd() },
})

/** A session begun outside Sillage, with stored history in 2.4.1 shapes (oldest first). */
const NATIVE = 'ses_native'
const nativeHistory = [
  { id: 'msg_01', type: 'user', time: { created: 1 }, text: 'Fix the typo in a.txt' },
  { id: 'msg_02', type: 'model-switched', time: { created: 2 } },
  { id: 'msg_03', type: 'assistant', time: { created: 3, completed: 9 }, agent: 'build', model: { id: 'small', providerID: 'fixture' },
    cost: 0.25, tokens: { input: 50, output: 10, reasoning: 2, cache: { read: 100, write: 0 } },
    content: [
      { type: 'reasoning', text: 'Look at the file' },
      { type: 'tool', id: 'call_e', name: 'edit', time: { created: 4, ran: 4, completed: 6 },
        state: { status: 'completed', input: { path: '/w/a.txt', oldString: 'teh', newString: 'the' }, content: [{ type: 'text', text: 'Edited a.txt' }],
          metadata: { files: [{ file: 'a.txt', patch: '@@ -1 +1 @@\n-teh\n+the\n', status: 'modified' }] } } },
      { type: 'tool', id: 'call_q', name: 'question', time: { created: 7 }, state: { status: 'completed', input: {}, content: [{ type: 'text', text: 'answered' }] } },
      { type: 'text', text: 'Fixed.' },
    ] },
  { id: 'msg_04', type: 'idle', time: { created: 10 }, outcome: 'succeeded' },
  { id: 'msg_05', type: 'shell', time: { created: 11, completed: 12 }, shellID: 'sh_x', command: 'ls', status: 'exited', exit: 0, output: { output: 'a.txt\n', cursor: 6, size: 6, truncated: false } },
  { id: 'msg_06', type: 'compaction', time: { created: 13 }, status: 'completed', reason: 'manual', summary: 'S' },
  { id: 'msg_07', type: 'synthetic', time: { created: 14 }, text: '<background-result kind="subagent">r</background-result>' },
  { id: 'msg_08', type: 'assistant', time: { created: 15 }, agent: 'build', model: { id: 'small', providerID: 'fixture' },
    content: [{ type: 'tool', id: 'call_b', name: 'shell', time: { created: 15, ran: 15, completed: 16 }, state: { status: 'error', input: { command: 'false' }, error: { type: 'ShellError', message: 'exit 1' } } }] },
  { id: 'msg_09', type: 'idle', time: { created: 17 }, outcome: 'interrupted' },
]

/** Integrations become known once listed, as on a fresh 2.4.2 server. */
let integrationsLoaded = false

/** Credentials saved through `connect/key`, kept across servers like OpenCode's database. */
const credentialsFile = join(dirname(process.argv[1]), 'credentials.json')
let credentials = existsSync(credentialsFile) ? JSON.parse(readFileSync(credentialsFile, 'utf8')) : []
const saveCredentials = () => writeFileSync(credentialsFile, JSON.stringify(credentials))
/** Sign-ins in progress, by attempt. */
const attempts = new Map()

/** Captured shell output, set by scenarios: `{ "sh_1": "…" }`. */
let shells = {}

/** `window` of the experimental context route, set by scenarios; the route is refused until then. */
let contextWindow = null
// For the runner contract, set by the latest prompt: `interrupt: 'silent'` accepts an interrupt
// without ending the execution, `replied` plays once a permission is answered.
let interruptMode = null
let afterReply = null

/** Messages returned by `GET /api/session/:id/message`, newest first like the real server. */
let messages = ['msg_4', 'msg_3', 'msg_2', 'msg_1'].map((id) => ({ id, type: 'assistant', time: { created: 1 } }))

/** A session longer than the default page and than one page of 200 (`msg_001` … `msg_250`), newest first. */
const longHistory = Array.from({ length: 250 }, (_, i) => ({ id: `msg_${String(250 - i).padStart(3, '0')}`, type: 'assistant', time: { created: 1 } }))

/**
 * Pages like 2.4.2: 50 messages newest first unless `order`/`limit` say otherwise, the cursor
 * carrying its own order and refused alongside one.
 */
function paged(newestFirst, query) {
  const cursor = query.has('cursor') ? JSON.parse(Buffer.from(query.get('cursor'), 'base64url').toString()) : null
  const order = cursor?.order ?? query.get('order') ?? 'desc'
  const list = order === 'asc' ? [...newestFirst].reverse() : newestFirst
  const offset = cursor?.offset ?? 0
  const end = offset + Number(query.get('limit') ?? 50)
  const next = end < list.length ? Buffer.from(JSON.stringify({ order, offset: end })).toString('base64url') : null
  return { data: list.slice(offset, end), cursor: { next } }
}

const json = (response, status, body) => {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}
const located = (data) => ({ location: { directory: process.cwd() }, data })

const server = createServer((request, response) => {
  if (request.headers.authorization !== expected) return json(response, 401, { _tag: 'UnauthorizedError', message: 'Authentication required' })

  const { pathname } = new URL(request.url, 'http://fixture')
  if (request.method === 'GET' && pathname === '/api/event') {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    streams.add(response)
    request.on('close', () => streams.delete(response))
    emit({ type: 'server.connected', data: {} })
    return
  }

  let raw = ''
  request.on('data', (chunk) => { raw += chunk })
  request.on('end', () => {
    const body = raw ? JSON.parse(raw) : null
    appendFileSync(join(here, 'http.jsonl'), `${JSON.stringify({ method: request.method, path: pathname, body })}\n`)
    const route = `${request.method} ${pathname}`

    if (route === 'POST /api/session') return json(response, 200, { data: session('ses_root') })
    if (route === 'GET /api/model') {
      // Like 2.5.1, the list fills in passes: a declared provider's models a little after the
      // first ones, a declared runtime's (an entry with an address only) once it has answered,
      // and never when it is off.
      const declared = Object.entries(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}').providers ?? {})
      const listed = (providerID, id) => ({ id, modelID: id, providerID, name: id, enabled: true, status: 'active', variants: [], limit: { context: 200000, output: 32000 } })
      const uptime = process.uptime()
      return json(response, 200, located([
        ...declared.flatMap(([providerID, entry]) => entry.models
          ? uptime > 0.6 ? Object.keys(entry.models).map((id) => listed(providerID, id)) : []
          : uptime > 1.2 && !entry.settings.baseURL.includes('//off') ? [listed(providerID, 'qwen3-coder:latest')] : []),
        { id: 'small', modelID: 'small', providerID: 'fixture', name: 'Small', enabled: true, status: 'active',
          variants: [{ id: 'default' }, { id: 'low' }, { id: 'high' }], limit: { context: 1000, output: 100 } },
        { id: 'old', modelID: 'old', providerID: 'fixture', name: 'Old', enabled: true, status: 'deprecated', variants: [], limit: { context: 10, output: 1 } },
        { id: 'claude', modelID: 'claude', providerID: 'github-copilot', name: 'Claude', enabled: true, status: 'active', variants: [], limit: { context: 2000, output: 100 } },
        { id: 'auto', modelID: 'auto', providerID: 'github-copilot', name: 'Auto', enabled: true, status: 'active', variants: [], limit: { context: 2000, output: 100 } },
      ]))
    }
    if (route === 'GET /api/model/default') return json(response, 200, located(null))
    if (route === 'GET /api/provider') {
      // Empty at first too, then whole (2.5.1: about 300 ms after the start).
      return json(response, 200, located(process.uptime() > 0.3 ? [{ id: 'fixture', name: 'Fixture Cloud' }, { id: 'github-copilot', name: 'GitHub Copilot' }] : []))
    }
    if (route === 'GET /api/session') {
      const query = new URL(request.url, 'http://fixture').searchParams
      const root = { ...session(NATIVE), title: 'Native work', time: { created: 1, updated: 17 } }
      // OpenCode titles sessions after their first answer: a fresh one has none yet.
      const untitled = { ...session('ses_untitled'), time: { created: 1, updated: 18 } }
      return json(response, 200, { data: query.get('directory') === process.cwd() ? [untitled, root] : [], cursor: {} })
    }
    // Providers, in 2.5.1 shapes: saved credentials appear as connections, without their secret,
    // the active account of each provider first.
    if (route === 'GET /api/integration') {
      // Loaded lazily like 2.4.2: the first read is empty and starts the load.
      if (!integrationsLoaded) {
        integrationsLoaded = true
        return json(response, 200, located([]))
      }
      const connections = (id) => credentials.filter((credential) => credential.integrationID === id)
        .sort((a, b) => Number(b.active) - Number(a.active))
        .map((credential) => ({
          type: 'credential', id: credential.id, label: credential.label, method: credential.method,
          ...(credential.method === 'external' ? { status: { status: 'needs_auth', message: 'Claude Code is not logged in.' } } : {}),
          ...(credential.method === 'oauth' ? { experimental: { identity: 'octocat' } } : {}),
        }))
      // Providers declared in the launch configuration are integrations too, with a key method.
      const declared = Object.entries(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}').providers ?? {})
        .map(([id, provider]) => ({ id, name: provider.name ?? id, methods: [{ type: 'key', label: 'Manually enter API Key' }], connections: connections(id) }))
      return json(response, 200, located([
        { id: 'zeta', name: 'Zeta AI', methods: [{ type: 'key' }, { type: 'env', names: ['ZETA_API_KEY'] }], connections: connections('zeta') },
        { id: 'anthropic', name: 'Anthropic', methods: [{ type: 'key' }], connections: connections('anthropic') },
        { id: 'azure', name: 'Azure', methods: [{ type: 'key', label: 'API key', form: [{ key: 'resourceName', title: 'Enter Azure Resource Name', required: true, type: 'string', placeholder: 'e.g. my-models' }] }], connections: connections('azure') },
        { id: 'github-copilot', name: 'GitHub Copilot', methods: [{ type: 'env', names: ['GITHUB_TOKEN'] }, { type: 'oauth', id: 'device', label: 'Login with GitHub Copilot', form: [
          { key: 'deploymentType', title: 'Select GitHub deployment type', required: true, type: 'string', options: [{ value: 'github.com', label: 'GitHub.com', description: 'Public' }, { value: 'enterprise', label: 'GitHub Enterprise' }] },
          { key: 'enterpriseUrl', title: 'Enter your GitHub Enterprise URL or domain', required: true, when: [{ key: 'deploymentType', op: 'eq', value: 'enterprise' }], type: 'string' },
        ] }], connections: connections('github-copilot') },
        { id: 'openai', name: 'OpenAI', methods: [{ type: 'key' }, { type: 'oauth', id: 'chatgpt-browser', label: 'Sign in with ChatGPT' }, { type: 'oauth', id: 'pasted-code', label: 'Paste a code' }], connections: connections('openai') },
        { id: 'claude-agent', name: 'Claude Agent', methods: [{ type: 'external', id: 'claude-login', label: 'Claude Code login (claude auth login)' }], connections: connections('claude-agent') },
        { id: 'gcloud', name: 'Cloud Run', methods: [{ type: 'command', id: 'token', label: 'gcloud token', command: ['gcloud', 'auth', 'print-access-token'] }], connections: connections('gcloud') },
        { id: 'vertex', name: 'Vertex', methods: [{ type: 'external' }], connections: [{ type: 'env', name: 'GOOGLE_CLOUD_PROJECT' }] },
        ...declared,
      ]))
    }
    const save = (integrationID, method, label, extra = {}) => {
      for (const credential of credentials) if (credential.integrationID === integrationID) credential.active = false
      credentials.push({ id: `cred_${credentials.length + 1}`, integrationID, label: label ?? integrationID, method, active: true, ...extra })
      saveCredentials()
    }
    const connect = /^\/api\/integration\/([^/]+)\/connect\/(key|external)$/.exec(pathname)
    if (request.method === 'POST' && connect) {
      if (!integrationsLoaded) return json(response, 400, { _tag: 'InvalidRequestError', message: `Integration not found: ${connect[1]}` })
      if (connect[1] === 'azure' && !body.answer?.resourceName) {
        return json(response, 400, { _tag: 'InvalidRequestError', message: 'Missing required form field: resourceName', kind: 'integration_authorization' })
      }
      save(connect[1], connect[2], body.label, connect[2] === 'key' ? { key: body.key } : {})
      return response.writeHead(204).end()
    }
    // Sign-ins followed as attempts: they live in this process only, like a real server's.
    const begin = /^\/api\/integration\/([^/]+)\/connect\/(oauth|command)$/.exec(pathname)
    if (request.method === 'POST' && begin) {
      if (begin[1] === 'github-copilot' && !body.answer?.deploymentType) {
        return json(response, 400, { _tag: 'InvalidRequestError', message: 'Missing required form field: deploymentType', kind: 'integration_authorization' })
      }
      const attemptID = `con_${attempts.size + 1}`
      const time = { created: Date.now(), expires: Date.now() + 600_000 }
      attempts.set(attemptID, { integrationID: begin[1], label: body.label, polls: 0, methodID: body.methodID, kind: begin[2] })
      if (begin[2] === 'command') return json(response, 200, located({ attemptID, time }))
      const shape = body.methodID === 'device' ? { url: 'https://github.com/login/device', instructions: 'Enter code: 6D96-40AE', mode: 'auto' }
        : body.methodID === 'pasted-code' ? { url: 'https://auth.example/authorize', instructions: 'Paste the code shown by the page.', mode: 'code' }
        : { url: 'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback', instructions: 'Complete authorization in your browser.', notice: 'Requests on this plan follow the Unpaid Services Terms.', mode: 'auto', paste: true }
      return json(response, 200, located({ attemptID, ...shape, time }))
    }
    const attemptRoute = /^\/api\/integration\/([^/]+)\/connect\/(oauth|command)\/([^/]+)(\/complete)?$/.exec(pathname)
    if (attemptRoute) {
      const attempt = attempts.get(attemptRoute[3])
      if (!attempt) return json(response, 404, { _tag: 'IntegrationAttemptNotFoundError', message: 'Attempt not found' })
      const time = { created: 1, expires: Date.now() + 600_000 }
      if (request.method === 'DELETE') {
        attempts.delete(attemptRoute[3])
        return response.writeHead(204).end()
      }
      if (attemptRoute[4]) {
        if (body.code === 'wrong') return json(response, 400, { _tag: 'InvalidRequestError', message: 'Invalid authorization code' })
        // A pasted code stores the credential at once and the attempt is forgotten; a pasted
        // redirect address only lets the automatic attempt finish, seen through its status.
        if (attempt.methodID === 'pasted-code') {
          save(attempt.integrationID, 'oauth', attempt.label)
          attempts.delete(attemptRoute[3])
        } else {
          attempt.pasted = true
        }
        return response.writeHead(204).end()
      }
      // The device code is confirmed between two polls; a browser sign-in waits for its paste.
      attempt.polls++
      const done = attempt.methodID === 'device' || attempt.kind === 'command' ? attempt.polls >= 2 : attempt.pasted === true
      if (!done) return json(response, 200, located({ status: 'pending', ...(attempt.kind === 'command' ? { message: 'Waiting for gcloud…' } : {}), time }))
      save(attempt.integrationID, attempt.kind === 'command' ? 'key' : 'oauth', attempt.label)
      attempts.delete(attemptRoute[3])
      return json(response, 200, located({ status: 'complete', time }))
    }
    const credential = /^\/api\/credential\/([^/]+)(\/activate)?$/.exec(pathname)
    if (credential) {
      const entry = credentials.find((candidate) => candidate.id === credential[1])
      if (request.method === 'DELETE') {
        credentials = credentials.filter((candidate) => candidate.id !== credential[1])
        // Like OpenCode, another account of the provider takes over.
        const next = entry?.active ? credentials.find((candidate) => candidate.integrationID === entry.integrationID) : null
        if (next) next.active = true
      } else if (!entry) {
        return json(response, 404, { _tag: 'NotFoundError', message: 'Credential not found' })
      } else if (request.method === 'POST' && credential[2]) {
        for (const candidate of credentials) if (candidate.integrationID === entry.integrationID) candidate.active = candidate === entry
      } else if (request.method === 'PATCH') {
        entry.label = body.label
      }
      saveCredentials()
      return response.writeHead(204).end()
    }
    if (route === 'GET /api/agent') {
      return json(response, 200, located([
        { id: 'build', name: 'Build', mode: 'primary', hidden: false, description: 'Default agent', permissions: [] },
        { id: 'title', name: 'Title', mode: 'primary', hidden: true, permissions: [] },
        { id: 'general', name: 'General', mode: 'subagent', hidden: false, description: 'General work', permissions: [] },
      ]))
    }
    if (route === 'GET /api/mcp') {
      return json(response, 200, located([{ name: 'declared', status: { status: 'connected' } }, { name: 'stray', status: { status: 'failed', error: 'boom' } }]))
    }
    if (route === 'GET /api/command') return json(response, 200, located([{ name: 'review', description: 'review changes' }]))
    if (route === 'GET /api/skill') {
      return json(response, 200, located([{ id: 'lib-skill', name: 'Library skill', description: 'From the library', path: '/lib/skills/lib-skill/SKILL.md', content: '' }]))
    }
    // Like 2.6.3 (route added in 2.4.6), reduced to the window the gauge reads.
    if (/^\/api\/experimental\/session\/[^/]+\/context\/usage$/.test(pathname) && request.method === 'GET') {
      return contextWindow ? json(response, 200, { data: { window: contextWindow } }) : json(response, 503, { _tag: 'ServiceUnavailable', message: 'off' })
    }
    const shell = /^\/api\/shell\/([^/]+)\/output$/.exec(pathname)
    if (shell && request.method === 'GET') {
      const all = shells[shell[1]]
      if (all === undefined) return json(response, 404, { _tag: 'ShellNotFoundError', message: 'Shell not found' })
      const query = new URL(request.url, 'http://fixture').searchParams
      const cursor = Number(query.get('cursor') ?? 0)
      const limit = query.has('limit') ? Number(query.get('limit')) : Infinity
      const output = all.slice(cursor, cursor + limit)
      return json(response, 200, located({ output, cursor: cursor + output.length, size: all.length, truncated: false }))
    }
    if (route === 'GET /api/session/active') return json(response, 200, { data: {} })
    if (route === 'POST /api/location/reload') return json(response, 200, true)

    const match = /^\/api\/session\/([^/]+)(?:\/(.+))?$/.exec(pathname)
    if (match) {
      const [, id, action] = match
      if (request.method === 'GET' && !action) {
        return id === 'ses_missing' ? json(response, 404, { _tag: 'SessionNotFoundError', message: 'Session not found' }) : json(response, 200, { data: session(id) })
      }
      if (request.method === 'GET' && action === 'message') {
        if (id === 'ses_untitled') return json(response, 200, { data: [{ id: 'msg_u', type: 'user', time: { created: 1 }, text: '  Draft the release notes  ' }], cursor: {} })
        const query = new URL(request.url, 'http://fixture').searchParams
        if (query.has('cursor') && query.has('order')) return json(response, 400, { _tag: 'InvalidCursorError', message: 'Cursor cannot be combined with order' })
        if (id !== NATIVE) return json(response, 200, paged(id === 'ses_long' ? longHistory : messages, query))
        // Two pages, to exercise the cursor. Like 2.4.1, a cursor carries its own order.
        return query.get('cursor') === 'page2'
          ? json(response, 200, { data: nativeHistory.slice(5), cursor: { next: null } })
          : json(response, 200, { data: nativeHistory.slice(0, 5), cursor: { next: 'page2' } })
      }
      if (action === 'fork') return json(response, 200, { data: session('ses_fork') })
      // Like 2.5.1: one answer, and only the session's totals move on the bus.
      if (action === 'generate') {
        return json(response, 200, { data: { text: `answer to ${body.prompt.split('\n').at(-2)}`, tokens: { input: 100, output: 9, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0 } })
      }
      if (action === 'interrupt') {
        if (interruptMode === 'silent') return json(response, 200, { interrupted: true })
        emit({ type: 'session.execution.interrupted', data: { sessionID: id, reason: 'user' } })
        return json(response, 200, { interrupted: true })
      }
      if (action === 'prompt' || action === 'command') {
        // Scenarios travel in message text: `fixture:{"events":[…]}`, on its first line since
        // Sillage appends attachment paths after it.
        const text = body.text ?? ''
        const scenario = text.startsWith('fixture:') ? JSON.parse(text.slice(8).split('\n')[0]) : {}
        if (scenario.messages) messages = scenario.messages
        if (scenario.shells) shells = { ...shells, ...scenario.shells }
        if (scenario.context) contextWindow = scenario.context
        if (scenario.fail) return json(response, 400, { _tag: 'InvalidRequestError', message: scenario.fail })
        interruptMode = scenario.interrupt ?? null
        afterReply = scenario.replied ?? null
        json(response, 200, { data: { id: 'msg_user', sessionID: id, type: 'user' } })
        for (const event of scenario.events ?? []) emit(event)
        // `later: {delay, events}` plays after a pause, `exit` ends the server mid-turn.
        if (scenario.later) setTimeout(() => { for (const event of scenario.later.events) emit(event) }, scenario.later.delay ?? 0)
        if (scenario.exit !== undefined) setTimeout(() => process.exit(scenario.exit), 20)
        return
      }
      if (request.method === 'POST' && /^permission\/[^/]+\/reply$/.test(action ?? '') && afterReply) {
        response.writeHead(204).end()
        const events = afterReply
        afterReply = null
        for (const event of events) emit(event)
        return
      }
    }

    // Model, agent, instructions, permission and form answers.
    response.writeHead(204).end()
  })
})

const port = Number(process.argv[process.argv.indexOf('--port') + 1])
server.listen(port, '127.0.0.1', () => {
  // 2.x announces itself this way (probed 2.4.1).
  console.log(`server listening on http://127.0.0.1:${server.address().port}`)
})
// `FIXTURE_IGNORE_SIGTERM` stands for a server that hangs on its way out: only SIGKILL ends it.
process.on('SIGTERM', () => { if (!process.env.FIXTURE_IGNORE_SIGTERM) process.exit(0) })
