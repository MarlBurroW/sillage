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
  await context.request.patch('/api/me/settings', { data: { onboarding: { pending: false }, whatsNew: { showAfterUpdate: false } } })
  const projects = await (await context.request.get('/api/projects')).json()
  const [project, outside] = projects.filter((p) => !p.archivedAt)
  const [existing] = await (await context.request.get('/api/projects/' + project.id + '/conversations')).json()
  assert.ok(existing.id)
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
  for (const [locale, width, level] of [['fr', 1280, 'observer'], ['en', 360, 'deny'], ['fr', 360, 'manager'], ['en', 1280, 'developer'], ['fr', 1280, 'custom']]) {
    const phone = width < 600
    const allow = level !== 'deny'
    const login = level === 'observer'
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
    const preset = page.getByRole('combobox', { name: t('mcpConsent.preset') })
    const choose = async (choice) => {
      await preset.click()
      await page.getByRole('option', { name: t('mcpConsent.' + choice), exact: true }).click()
      await page.locator('[role=listbox]').waitFor({ state: 'detached' })
    }
    assert.equal(await preset.innerText(), t('mcpConsent.observer'))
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
      assert.ok(await preset.evaluate((node) => node.matches(':focus-visible')))
    }
    assert.ok(await accept.isEnabled())
    const clis = page.getByRole('group', { name: t('mcpConsent.agents') })
    const autonomous = page.getByRole('checkbox', { name: t('apiTokens.scopeLabel.autonomous'), exact: true })
    assert.equal(await autonomous.count(), 0)
    assert.equal(await clis.count(), 0)
    if (level !== 'observer') {
      await choose(level === 'deny' ? 'manager' : level)
      if (level === 'custom') {
        const check = (key) => page.getByRole('checkbox', { name: t('mcpConsent.' + key), exact: true })
        assert.ok(await check('approve').isDisabled())
        await check('boardCreate').click()
        await check('boardWrite').click()
        await check('context').click()
        await check('boardRead').click()
        assert.ok(!(await check('boardCreate').isChecked()))
        assert.ok(!(await check('boardWrite').isChecked()))
        assert.ok(await accept.isDisabled())
        assert.ok(await check('boardWrite').isDisabled())
        await check('delegate').click()
        await check('approve').click()
        assert.ok(!(await autonomous.isChecked()))
        await autonomous.click()
        await check('delegate').click()
        assert.equal(await autonomous.count(), 0)
        assert.ok(!(await check('approve').isChecked()))
        await check('delegate').click()
        await check('approve').click()
        await check('history').click()
        await check('projectHistory').click()
        await check('control').click()
        await check('history').click()
        assert.ok(!(await check('projectHistory').isChecked()))
        assert.ok(!(await check('control').isChecked()))
        await check('history').click()
      }
      assert.ok(!(await autonomous.isChecked()), 'No preset or permission to answer a prompt grants autonomy')
      if (level === 'developer') {
        await autonomous.press('Space')
        assert.ok(await autonomous.isChecked())
        assert.equal(await preset.innerText(), t('mcpConsent.developer'))
      }
      const claude = clis.getByRole('checkbox', { name: 'Claude Code' })
      const codex = clis.getByRole('checkbox', { name: 'Codex' })
      const byDefault = clis.getByRole('combobox', { name: t('apiTokens.agent.label') })
      assert.equal(await clis.getByRole('checkbox').count(), 6)
      assert.ok(await claude.isChecked())
      assert.equal(await byDefault.count(), 0)
      await claude.click()
      assert.ok(await accept.isDisabled())
      await clis.getByText(t('apiTokens.policy.selectCli')).waitFor()
      await claude.click()
      await codex.click()
      assert.equal(await byDefault.innerText(), 'Claude Code')
      await byDefault.click()
      assert.equal(await page.getByRole('option').count(), 2)
      await page.getByRole('option', { name: 'Codex', exact: true }).click()
      await page.locator('[role=listbox]').waitFor({ state: 'detached' })
      assert.equal(await byDefault.innerText(), 'Codex')
      if (level === 'custom') {
        await claude.click()
        assert.equal(await byDefault.count(), 0)
        assert.ok(await codex.isChecked())
      }
      if (level === 'deny') {
        await codex.click()
        assert.equal(await byDefault.count(), 0)
        await codex.click()
        assert.equal(await byDefault.innerText(), 'Claude Code')
      }
      assert.ok(await accept.isEnabled())
      await accept.scrollIntoViewIfNeeded()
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
    assert.equal((await init.json()).result.instructions?.includes('read_memory') ?? false, level !== 'custom')
    const listing = (await (await rpc('tools/list')).json()).result.tools
    const names = listing.map(({ name }) => name)
    for (const tool of listing) {
      if (level === 'observer') assert.equal(tool.annotations.readOnlyHint, true)
      assert.deepEqual(tool.securitySchemes, [{ type: 'oauth2', scopes: server.scopes_supported }])
      assert.deepEqual(tool._meta.securitySchemes, tool.securitySchemes)
    }
    assert.equal(names.includes('read_task'), level !== 'observer')
    assert.equal(names.includes('read_memory'), level !== 'custom')
    assert.ok(!names.includes('create_project'))
    assert.equal(names.includes('create_task'), level !== 'observer')
    assert.equal(names.includes('write_memory'), level === 'developer')
    const call = await (await rpc('tools/call', { name: 'list_task_projects' })).json()
    assert.deepEqual(call.result.structuredContent.data.map((p) => p.id), [project.id])
    assert.equal((await fetch(base + '/api/v1/access', { headers: { authorization: 'Bearer ' + credentials.access_token } })).status, 401)
    const invoke = async (name, args) => (await (await rpc('tools/call', { name, arguments: args })).json()).result
    if (level !== 'custom') {
      const instructions = await invoke('read_instructions', { project: project.id })
      assert.match(instructions.content[0].text, /SILLAGE\.md, project section/)
      assert.ok(!(await invoke('read_memory', { project: project.id })).isError)
      for (const name of ['read_instructions', 'read_memory']) {
        assert.ok((await invoke(name, { project: outside.id })).isError)
      }
    }
    if (level !== 'observer') {
      const access = (await invoke('inspect_access')).structuredContent.data
      assert.equal(access.defaults.agent, 'codex')
      assert.equal(access.defaults.config.model, '', 'A new grant uses the default model of its CLI')
      assert.equal(access.mcpPermissions.includes('mcp:approve'), level === 'custom')
      assert.equal(access.mcpPermissions.includes('mcp:autonomous'), level === 'developer')
      const reply = listing.find((tool) => tool.name === 'reply_task').inputSchema.properties
      if (level !== 'custom') {
        assert.deepEqual(reply.kind.enum, ['question'])
        for (const kind of ['permission', 'plan', 'elicitation']) {
          const denied = await invoke('reply_task', { taskId: existing.id, requestId: 'test', kind })
          assert.match(denied.content[0].text, /scope_missing/)
        }
      }
      const expectedAgents = level === 'custom' ? ['codex'] : ['claude', 'codex']
      assert.deepEqual(access.executionPolicy.agents.map((rule) => rule.agent), expectedAgents)
      assert.ok(!access.scopes.includes('tasks:autonomous'))
      const properties = listing.find((tool) => tool.name === 'create_task').inputSchema.properties
      assert.deepEqual(properties.agent.enum, expectedAgents)
      assert.deepEqual(listing.find((tool) => tool.name === 'start_session').inputSchema.properties.agent.enum, expectedAgents)
      assert.ok(!('webhookUrl' in properties))
      assert.ok((await invoke('create_task', { webhookUrl: 'https://other.example' })).isError)
    }
    if (level === 'custom') {
      assert.ok(names.includes('read_session') && !names.includes('search_history') && !names.includes('read_conversation'))
      assert.ok(!(await invoke('read_task', { taskId: existing.id })).isError)
      const other = await invoke('interrupt_task', { taskId: existing.id })
      assert.match(other.content[0].text, /task_not_found/)
    }
    if (level === 'developer' || level === 'manager') {
      assert.ok(names.includes('create_card') && names.includes('list_projects') && !names.includes('move_card'))
      assert.ok(!('github' in listing.find((tool) => tool.name === 'create_card').inputSchema.properties))
      assert.match((await invoke('create_card', { project: project.id, github: true })).content[0].text, /scope_missing/)
      const card = await invoke('read_card', { number: 2, project: project.id })
      assert.ok(!card.isError)
      assert.equal(card.content[0].text.includes('session(s) on this card'), level === 'developer')
      assert.equal(names.includes('list_worktrees'), level === 'developer')
      assert.ok(!names.includes('register_action') && !names.includes('run_action') && !names.includes('count_active_sessions'))
      assert.deepEqual(listing.find((tool) => tool.name === 'read_instructions').inputSchema.properties.scope.enum, ['project'])
      assert.ok(!(await invoke('list_cards', { project: project.id })).isError)
      assert.ok((await invoke('list_cards', { project: outside.id })).isError)
      for (const scope of ['global', 'personal']) {
        assert.ok((await invoke('read_instructions', { scope, project: project.id })).isError)
      }
    }
    if (level === 'manager') {
      assert.ok(!names.includes('list_sessions') && !names.includes('write_instructions') && !names.includes('run_schedule'))
      const local = await invoke('create_card', { project: project.id, title: 'Update the storefront' })
      assert.ok(!local.isError, JSON.stringify(local))
      assert.match((await invoke('list_cards', { project: project.id })).content[0].text, /Update the storefront/)
      assert.ok((await invoke('list_tasks', { scope: 'user' })).isError)
      assert.deepEqual((await invoke('list_tasks', {})).structuredContent.data, [])
      for (const name of ['read_task', 'read_task_events', 'interrupt_task']) {
        assert.match((await invoke(name, { taskId: existing.id })).content[0].text, /task_not_found/)
      }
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
    for (const name of ['create_task', 'start_session', 'read_memory', 'write_memory', 'edit_instructions', 'list_sessions', 'wait_for_session', 'read_session', 'read_conversation', 'search_history', 'list_schedules', 'create_card', 'register_action', 'run_action', 'count_active_sessions'].filter((name) => !names.includes(name))) {
      const denied = await (await rpc('tools/call', { name, arguments: { projectId: project.id } })).json()
      assert.equal(denied.result.isError, true)
      assert.match(denied.result.content[0].text, /scope_missing/)
    }
    if (level !== 'observer') {
      if (level === 'manager' || level === 'developer') {
        // Use a stable catalog so these choices don't depend on a locally signed-in CLI.
        await page.route('**/api/agents/*/models*', (route) => route.fulfill({ json: {
          models: [{ value: 'alpha', displayName: 'Alpha', isDefault: true, defaultEffort: 'medium',
            efforts: ['medium', 'high'].map((value) => ({ value, label: value, hint: null })) }],
          outputStyles: [],
        } }))
        await page.goto('/settings/api')
        const edit = async () => {
          if (phone) await page.getByRole('button', { name: t('apiTokens.edit.action'), exact: true }).click()
          else {
            await page.getByRole('button', { name: t('apiKeys.actions', { name: 'OAuth · client.example' }), exact: true }).click()
            await page.getByRole('menuitem', { name: t('apiTokens.edit.action') }).click()
          }
          assert.equal(await preset.innerText(), t('mcpConsent.' + level))
        }
        const save = async () => {
          await page.getByRole('button', { name: t('apiTokens.edit.save') }).click()
          await page.locator('[role=dialog]').waitFor({ state: 'detached' })
        }
        await edit()
        assert.equal(await autonomous.isChecked(), level === 'developer')
        await page.getByRole('button', { name: t('apiTokens.scopeLabel.autonomous'), exact: true }).click()
        const explanation = page.getByText(t('apiTokens.scope.tasks:autonomous'), { exact: true }).first()
        await explanation.waitFor()
        const bounds = await explanation.boundingBox()
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width)
        if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `autonomy-help-${phone ? 'phone' : 'wide'}.png`) })
        await page.keyboard.press('Escape')
        await explanation.waitFor({ state: 'hidden' })
        await autonomous.click()
        assert.equal(await autonomous.isChecked(), level === 'manager')
        if (shots) {
          await autonomous.evaluate((node) => node.scrollIntoView({ block: 'center' }))
          await page.screenshot({ animations: 'disabled', path: join(shots, `autonomy-${phone ? 'phone' : 'wide'}.png`) })
        }
        const model = page.getByRole('combobox', { name: t('apiTokens.model.label'), exact: true })
        assert.equal(await model.innerText(), t('apiTokens.model.default'))
        if (phone) {
          const effort = page.getByRole('combobox', { name: t('apiTokens.effort.label'), exact: true })
          assert.equal(await effort.innerText(), t('apiTokens.effort.default'))
          // Effort options come from the selected model, so reset them before clearing it.
          await model.click()
          await page.getByRole('option', { name: 'Alpha', exact: true }).click()
          assert.equal(await model.innerText(), 'Alpha')
          await effort.click()
          await page.getByRole('option').filter({ hasNotText: t('apiTokens.effort.default') }).first().click()
          for (const [field, key] of [[effort, 'effort'], [model, 'model']]) {
            const fallback = t(`apiTokens.${key}.default`)
            assert.notEqual(await field.innerText(), fallback)
            await field.click()
            await page.getByRole('option', { name: fallback, exact: true }).click()
            assert.equal(await field.innerText(), fallback)
          }
        }
        await model.evaluate((node) => node.scrollIntoView({ block: 'center' }))
        if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `defaults-${phone ? 'phone' : 'wide'}.png`) })
        await model.click()
        const projectChoice = page.getByRole('option', { name: t('apiTokens.model.project'), exact: true })
        await projectChoice.waitFor()
        if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `models-${phone ? 'phone' : 'wide'}.png`) })
        await projectChoice.click()
        await save()
        const updated = (await invoke('inspect_access')).structuredContent.data
        assert.equal(updated.mcpPermissions.includes('mcp:autonomous'), level === 'manager')
        assert.equal(updated.executionPolicy.inheritProjectModel, true)
        assert.equal(updated.defaults.config.model, '')
        await page.reload()
        await edit()
        assert.equal(await autonomous.isChecked(), level === 'manager')
        assert.equal(await model.innerText(), t('apiTokens.model.project'))
        await model.evaluate((node) => node.scrollIntoView({ block: 'center' }))
        if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `inherit-${phone ? 'phone' : 'wide'}.png`) })
        await choose('observer')
        assert.equal(await autonomous.count(), 0)
        await save()
        assert.ok(!(await invoke('inspect_access')).structuredContent.data.mcpPermissions.includes('mcp:autonomous'))
        // A live MCP session must respect the edit even if its client cached the old catalog.
        assert.match((await invoke('create_task', {})).content[0].text, /scope_missing/)
        assert.match((await invoke('start_session', {})).content[0].text, /scope_missing/)
        assert.ok((await (await rpc('tools/list')).json()).result.tools.every((tool) => tool.annotations.readOnlyHint))
      }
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
  // The address shown to any MCP client must match the resource advertised by discovery.
  const origin = 'https://sillage.example'
  assert.ok((await context.request.patch('/api/settings', { data: { publicUrl: origin } })).ok())
  const pinned = await (await fetch(base + '/.well-known/oauth-protected-resource')).json()
  assert.equal(pinned.resource, origin + '/api/v1/mcp')
  assert.deepEqual(pinned.authorization_servers, [origin])
  for (const [locale, phone] of [['fr', false], ['fr', true], ['en', false], ['en', true]]) {
    const t = translator(locale)
    const client = await stack.newContext({ locale, viewport: phone ? { width: 360, height: 740 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone })
    await client.addInitScript((theme) => localStorage.setItem('sillage.theme', theme), locale === 'fr' ? 'dark' : 'light')
    const page = await client.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => stack.errors.push(error.message))
    await page.goto('/settings/api')
    if (!phone) await page.getByRole('tab', { name: t('apiKeys.tab.client'), exact: true }).click()
    const row = page.locator('li').filter({ has: page.getByText('MCP · OAuth', { exact: true }) }).filter({ hasText: pinned.resource })
    const view = `${locale === 'fr' ? '' : 'en-'}${phone ? 'phone' : 'wide'}`
    const info = row.getByRole('button', { name: 'MCP · OAuth', exact: true })
    if (shots) await row.screenshot({ animations: 'disabled', path: join(shots, `row-${view}.png`) })
    await info.click()
    const help = page.getByText(t('mcpConsent.help'), { exact: true })
    await help.waitFor()
    assert.match(await help.innerText(), /DCR/)
    if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `help-${view}.png`) })
    await page.keyboard.press('Escape')
    await help.waitFor({ state: 'hidden' })
    const copy = phone ? `${t('apiTokens.secret.copy')} · ${t('apiTokens.surface.endpoint')}` : t('apiKeys.copyAddress')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value) => { window.copiedUrl = value } } })
    })
    await row.getByRole('button', { name: copy, exact: true }).click()
    assert.equal(await page.evaluate(() => window.copiedUrl), pinned.resource)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, `settings-${view}.png`) })
    await client.close()
  }
  assert.deepEqual(stack.errors, [])
  console.log('MCP OAuth: sign-in, project selection, presets, custom permissions, multiple CLIs, task access, renewal, revocation, phone denial and copying the HTTPS URL passed.')
} catch (error) {
  for (const page of stack.browser.contexts().flatMap((c) => c.pages())) console.error((await page.locator('body').innerText()).slice(0, 800))
  throw error
} finally {
  await stack.stop()
}
