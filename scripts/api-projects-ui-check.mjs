import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// Check creation permissions on desktop/phone, then the real API.
const shots = process.env.API_PROJECTS_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-api-projects-shots-')))
const stack = await startStack({ config: disabledAgents('codex', 'opencode'), viewport: { width: 1440, height: 1000 } })

try {
  const { context, page } = stack
  for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await page.goto('/settings/api')
    await page.getByRole('button', { name: t('apiTokens.new'), exact: true }).click()
    const permission = page.getByRole('checkbox', { name: name === 'phone' ? /projects:write/ : t('apiTokens.scopeLabel.projectsWrite') })
    assert.equal(await permission.isChecked(), false)
    await permission.check()
    assert.ok(await permission.isChecked())
    await permission.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, `${name}.png`) })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.getByRole('textbox', { name: t('apiTokens.label.label'), exact: true }).fill('Création API')
  const created = page.waitForResponse(response => response.url().endsWith('/api/tokens') && response.request().method() === 'POST')
  await page.getByRole('button', { name: t('apiTokens.create.action'), exact: true }).click()
  const tokenResponse = await created
  assert.equal(tokenResponse.status(), 201, await tokenResponse.text())
  const token = await tokenResponse.json()
  assert.ok(token.token.scopes.includes('projects:write'))
  const payload = { name: 'Projet via API', parentDir: stack.data, directory: 'new-project' }
  const headers = { authorization: `Bearer ${token.secret}` }
  assert.equal((await context.request.post('/api/v1/projects', { data: payload })).status(), 401)
  assert.equal((await context.request.post('/api/projects', { headers, data: payload })).status(), 403)
  const response = await context.request.post('/api/v1/projects', { headers, data: payload })
  assert.equal(response.status(), 201, await response.text())
  const project = await response.json()
  const listed = await (await context.request.get('/api/v1/projects', { headers })).json()
  assert.ok(listed.some(entry => entry.id === project.id))
  assert.deepEqual(stack.errors, [])
  console.log(`api-projects-ui-check: ok — captures dans ${shots}`)
} finally {
  await stack.stop()
}
