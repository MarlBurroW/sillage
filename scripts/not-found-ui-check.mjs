import assert from 'node:assert/strict'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// Dead links (a deleted session, a removed project, an unknown address) must say so and lead
// somewhere that exists, instead of offering a retry or silently landing on home.
// Repeated phone navigations over Vite leave Chromium holding several GB of temporary module data.
const shots = process.env.SILLAGE_CHECK_SHOTS
const stack = await startStack({ web: 'build', config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
try {
  const missing = '00000000-0000-0000-0000-000000000000'

  for (const [label, mobile] of [['desktop', false], ['phone', true]]) {
    const context = mobile ? await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }) : stack.context
    const projects = await (await context.request.get('/api/projects')).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    const page = mobile ? await context.newPage() : stack.page
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const notFound = page.locator('[data-page-not-found]')
    const expect = async (path, title, button, name) => {
      await page.goto(path)
      await notFound.getByText(title, { exact: true }).waitFor()
      // The shell's phone header and the page's own bar must not both offer a way out.
      // An address the app does not know has no page above it: its button is the way out.
      if (mobile) assert.equal(await page.locator('[data-back]:visible').count(), path === '/nulle-part' ? 0 : 1, `${path}: one way out`)
      assert.equal(await page.getByRole('button', { name: t('editor.retry') }).count(), 0, `${path}: a 404 offers no retry`)
      if (shots) await page.screenshot({ path: join(shots, `not-found-${label}-${name}.png`) })
      await notFound.getByRole('button', { name: button, exact: true }).click()
      await notFound.waitFor({ state: 'detached' })
    }

    // A deleted session leads to a new conversation in its project, and the dead address leaves history.
    await expect(`/p/${project.id}/c/${missing}`, t('conversation.notFound'), t('draft.title'), 'conversation')
    assert.equal(new URL(page.url()).pathname, `/p/${project.id}/c/new`)
    await expect(`/discussions/${missing}`, t('conversation.notFound'), t('draft.title'), 'discussion')
    assert.equal(new URL(page.url()).pathname, '/discussions/new')

    // A removed project: page and column both say it is missing, never that there are no projects.
    for (const [suffix, name] of [['', 'project'], ['/board', 'board'], ['/c/new', 'draft']]) {
      await page.goto(`/p/${missing}${suffix}`)
      await notFound.getByText(t('project.notFound'), { exact: true }).waitFor()
      if (mobile) assert.equal(await page.locator('[data-back]:visible').count(), 1, `${suffix}: one way out`)
      if (shots) await page.screenshot({ path: join(shots, `not-found-${label}-${name}.png`) })
      if (!mobile) {
        assert.equal(await page.locator('[data-nav-column]').getByText(t('shell.projects.empty'), { exact: true }).count(), 0)
        assert.equal(await page.locator('[data-nav-column]').getByText(t('project.notFound'), { exact: true }).count(), 1)
      }
    }

    // An unknown address stays put and says so, inside the shell.
    await expect('/nulle-part', t('notFound.page'), t('notFound.home'), 'route')
    assert.notEqual(new URL(page.url()).pathname, '/nulle-part')

    assert.deepEqual(errors, [], `${label}: page errors`)
    await context.close()
  }
  console.log('not-found UI check: OK')
} finally {
  await stack.stop()
}
