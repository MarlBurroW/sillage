import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { DEMO_LOGIN, startStack, translator } from './checks/harness.mjs'

const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')

// A real round trip with a local client. The callback never leaves the browser.
const stack = await startStack({ web: 'build' })
const { context, base } = stack
const resource = base + '/api/v1/mcp'
const redirect = 'https://client.example/oauth/callback'
const shots = process.env.MCP_PROVIDER_SHOTS
try {
  const settings = await context.request.patch('/api/settings', { data: { publicUrl: base } })
  assert.ok(settings.ok(), await settings.text())
  await context.request.patch('/api/me/settings', { data: { onboarding: { pending: false } } })
  const projects = await (await context.request.get('/api/projects')).json()
  const [project, outside] = projects.filter((p) => !p.archivedAt)
  const challenge = await fetch(resource)
  assert.equal(challenge.status, 401)
  const metadata = challenge.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1]
  const server = await (await fetch(metadata)).json()
  assert.equal(server.resource, resource)
  const endpoints = await (await fetch(server.authorization_servers[0] + '/.well-known/oauth-authorization-server')).json()
  const registration = await fetch(endpoints.registration_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Untrusted name', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }),
  })
  assert.equal(registration.status, 201)
  const { client_id } = await registration.json()
  for (const [locale, width, level] of [['fr', 1280, 'read'], ['en', 360, 'deny'], ['fr', 360, 'tools'], ['en', 1280, 'tasks']]) {
    const phone = width < 600
    const allow = level !== 'deny'
    const login = level === 'read'
    const t = translator(locale)
    const client = await stack.newContext({ locale, signIn: !login, viewport: { width, height: phone ? 740 : 800 }, isMobile: phone, hasTouch: phone, colorScheme: phone ? 'dark' : 'light' })
    const page = await client.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => stack.errors.push(error.message))
    await page.route(redirect + '**', (route) => route.fulfill({ contentType: 'text/plain', body: 'received' }))
    const verifier = randomBytes(32).toString('base64url')
    const query = new URLSearchParams({
      client_id, redirect_uri: redirect, resource, response_type: 'code', scope: server.scopes_supported[0],
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'), state: 'test',
    })
    await page.goto(endpoints.authorization_endpoint + '?' + query)
    if (login) {
      await page.getByLabel(t('login.username.label'), { exact: true }).fill(DEMO_LOGIN.username)
      await page.locator('input[name=password]').fill(DEMO_LOGIN.password)
      await page.getByRole('button', { name: t('login.submit.action'), exact: true }).click()
    }
    await page.getByText('https://client.example', { exact: true }).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), locale)
    assert.equal(await page.getByText('Untrusted name').count(), 0)
    const accept = page.getByRole('button', { name: t('mcpConsent.allow'), exact: true })
    assert.ok(await accept.isDisabled())
    assert.ok(await page.getByRole('radio', { name: t('mcpConsent.read'), exact: true }).isChecked())
    const picker = page.getByRole('button', { name: t('apiTokens.projects.label') })
    if (!phone) {
      await picker.focus()
      await page.keyboard.press('Enter')
    } else await picker.click()
    await page.getByRole('checkbox', { name: project.name, exact: true }).click()
    if (phone) await page.getByRole('button', { name: t('common.close'), exact: true }).last().click()
    else await page.keyboard.press('Escape')
    await page.locator('[role=dialog]').waitFor({ state: 'detached' })
    if (!phone) {
      await page.waitForFunction((node) => node === document.activeElement, await picker.elementHandle())
      await page.keyboard.press('Tab')
      assert.ok(await page.getByRole('radio', { name: t('mcpConsent.read') }).evaluate((node) => node.matches(':focus-visible')))
    }
    assert.ok(await accept.isEnabled())
    if (level !== 'read') {
      await page.getByRole('radio', { name: t(level === 'tools' ? 'mcpConsent.tools' : 'mcpConsent.tasks') }).check()
      await page.getByRole('combobox', { name: t('mcpConsent.agent') }).click()
      await page.getByRole('option', { name: 'Codex', exact: true }).click()
    }
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= window.innerWidth))
    if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `consent-${locale}-${level}.png`) })
    await (allow ? accept : page.getByRole('button', { name: t('mcpConsent.deny'), exact: true })).click()
    await page.waitForURL(redirect + '**')
    const callback = new URL(page.url()).searchParams
    assert.equal(callback.get('state'), 'test')
    assert.equal(callback.get('iss'), base)
    if (!allow) {
      assert.equal(callback.get('error'), 'access_denied')
      assert.ok(!callback.has('code'))
      continue
    }
    const token = async (data) => fetch(endpoints.token_endpoint, { method: 'POST', body: new URLSearchParams({ client_id, resource, ...data }) })
    const exchange = await token({ grant_type: 'authorization_code', code: callback.get('code'), code_verifier: verifier, redirect_uri: redirect })
    assert.equal(exchange.status, 200)
    const credentials = await exchange.json()
    let session
    const rpc = async (method, params = {}, access = credentials.access_token) => fetch(resource, {
      method: 'POST', headers: { authorization: 'Bearer ' + access, 'Content-Type': 'application/json', ...(session && { 'Mcp-Session-Id': session }) },
      body: JSON.stringify({ jsonrpc: '2.0', method, id: 1, params }),
    })
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'local', version: '1' } })
    assert.equal(init.status, 200)
    session = init.headers.get('mcp-session-id')
    const listing = (await (await rpc('tools/list')).json()).result.tools
    const names = listing.map(({ name }) => name)
    for (const tool of listing) {
      if (level === 'read') assert.equal(tool.annotations.readOnlyHint, true)
      assert.deepEqual(tool.securitySchemes, [{ type: 'oauth2', scopes: server.scopes_supported }])
      assert.deepEqual(tool._meta.securitySchemes, tool.securitySchemes)
    }
    assert.ok(names.includes('read_task') && !names.includes('create_project'))
    assert.equal(names.includes('create_task'), level !== 'read')
    assert.equal(names.includes('write_memory'), level === 'tools')
    const call = await (await rpc('tools/call', { name: 'list_task_projects' })).json()
    assert.deepEqual(call.result.structuredContent.data.map((p) => p.id), [project.id])
    assert.equal((await fetch(base + '/api/v1/access', { headers: { authorization: 'Bearer ' + credentials.access_token } })).status, 401)
    const invoke = async (name, args) => (await (await rpc('tools/call', { name, arguments: args })).json()).result
    if (level !== 'read') {
      const access = (await invoke('inspect_access')).structuredContent.data
      assert.deepEqual(access.executionPolicy.agents.map((rule) => rule.agent), ['codex'])
      assert.ok(!access.scopes.includes('tasks:autonomous'))
      const properties = listing.find((tool) => tool.name === 'create_task').inputSchema.properties
      assert.deepEqual(properties.agent.enum, ['codex'])
      assert.ok(!('webhookUrl' in properties))
      assert.ok((await invoke('create_task', { webhookUrl: 'https://other.example' })).isError)
    }
    if (level === 'tools') {
      assert.ok(names.includes('create_card') && names.includes('list_projects') && names.includes('link_cards'))
      assert.ok(!names.includes('register_action') && !names.includes('run_action') && !names.includes('count_active_sessions'))
      assert.deepEqual(listing.find((tool) => tool.name === 'read_instructions').inputSchema.properties.scope.enum, ['project'])
      assert.ok(!(await invoke('list_cards', { project: project.id })).isError)
      assert.ok((await invoke('list_cards', { project: outside.id })).isError)
      for (const scope of ['global', 'personal']) {
        assert.ok((await invoke('read_instructions', { scope, project: project.id })).isError)
      }
    }
    if (level === 'tasks') {
      // Check transport negotiation and parsing against the SDK, alongside the raw wire checks.
      const sdk = new Client({ name: 'Sillage integration test', version: '1' })
      const transport = new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { authorization: 'Bearer ' + credentials.access_token } },
      })
      try {
        await sdk.connect(transport)
        assert.deepEqual((await sdk.listTools()).tools.map((tool) => tool.name), names)
        const answer = await sdk.callTool({ name: 'list_task_projects', arguments: {} })
        assert.deepEqual(answer.structuredContent.data.map((p) => p.id), [project.id])
        await transport.terminateSession()
      } finally {
        await sdk.close()
      }
    }
    for (const name of ['create_task', 'write_memory', 'register_action', 'run_action', 'count_active_sessions'].filter((name) => !names.includes(name))) {
      const denied = await (await rpc('tools/call', { name, arguments: { projectId: project.id } })).json()
      assert.equal(denied.result.isError, true)
      assert.match(denied.result.content[0].text, /scope_missing/)
    }
    if (level !== 'read') {
      const revoked = await fetch(endpoints.revocation_endpoint, { method: 'POST', body: new URLSearchParams({ client_id, token: credentials.access_token }) })
      assert.equal(revoked.status, 200)
      assert.equal((await rpc('tools/list')).status, 401)
      continue
    }
    const renew = await token({ grant_type: 'refresh_token', refresh_token: credentials.refresh_token })
    assert.equal(renew.status, 200)
    const next = await renew.json()
    assert.equal((await rpc('tools/list')).status, 401)
    assert.equal((await rpc('tools/list', {}, next.access_token)).status, 200)
    await page.goto('/settings/api')
    const label = 'OAuth · client.example'
    await page.getByRole('button', { name: t('apiKeys.actions', { name: label }), exact: true }).click()
    await page.getByRole('menuitem', { name: t('apiTokens.action.revoke') }).click()
    await page.getByRole('dialog').getByRole('button', { name: t('apiTokens.action.revoke') }).click()
    await page.locator('[role=dialog]').waitFor({ state: 'detached' })
    assert.equal((await rpc('tools/list', {}, next.access_token)).status, 401)
    assert.equal((await token({ grant_type: 'refresh_token', refresh_token: next.refresh_token })).status, 400)
  }
  // The host configured by the administrator is also the one to paste into ChatGPT.
  const origin = 'https://sillage.example'
  assert.ok((await context.request.patch('/api/settings', { data: { publicUrl: origin } })).ok())
  const pinned = await (await fetch(base + '/.well-known/oauth-protected-resource')).json()
  assert.equal(pinned.resource, origin + '/api/v1/mcp')
  assert.deepEqual(pinned.authorization_servers, [origin])
  const t = translator('fr')
  for (const phone of [false, true]) {
    const client = await stack.newContext({ locale: 'fr', viewport: phone ? { width: 360, height: 740 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone })
    const page = await client.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => stack.errors.push(error.message))
    await page.goto('/settings/api')
    if (!phone) await page.getByRole('tab', { name: t('apiKeys.tab.client'), exact: true }).click()
    const row = page.locator('li').filter({ has: page.getByText(t('mcpConsent.chat'), { exact: true }) }).filter({ hasText: pinned.resource })
    const copy = phone ? `${t('apiTokens.secret.copy')} · ${t('apiTokens.surface.endpoint')}` : t('apiKeys.copyAddress')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value) => { window.copiedUrl = value } } })
    })
    await row.getByRole('button', { name: copy, exact: true }).click()
    assert.equal(await page.evaluate(() => window.copiedUrl), pinned.resource)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `settings-${phone ? 'phone' : 'wide'}.png`) })
  }
  assert.deepEqual(stack.errors, [])
  console.log('MCP OAuth: sign-in, project selection, three access levels, renewal, revocation, phone denial and copying the HTTPS URL passed.')
} catch (error) {
  for (const page of stack.browser.contexts().flatMap((c) => c.pages())) console.error((await page.locator('body').innerText()).slice(0, 800))
  throw error
} finally {
  await stack.stop()
}
