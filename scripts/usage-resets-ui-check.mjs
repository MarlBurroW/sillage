import assert from 'node:assert/strict'
import { mountComponent, startStack, t } from './checks/harness.mjs'

// Codex free quota resets in the real usage panel, against a mocked API: no CLI is started and no
// reset of any real account is spent.
const stack = await startStack({ server: false })

const expiresAt = Date.UTC(2026, 11, 3, 12)
const usage = (available) => ({
  agent: 'codex', plan: 'pro', limitsAvailable: true, fetchedAt: Date.now(), credits: null,
  windows: [{ id: 'codex:primary', label: '7 jours', utilization: available === 3 ? 1 : 0, resetsAt: Date.now() + 3 * 86_400_000 }],
  resetCredits: available > 0 ? { available, nextExpiresAt: expiresAt, title: 'Full reset', description: "Thanks for using Codex! You've been granted one free rate limit reset." } : null,
})

try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    for (const who of ['admin', 'member']) {
      const context = await stack.newContext({ viewport, hasTouch: viewport.width < 700, isMobile: viewport.width < 700 })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      let available = 3
      const resets = []
      await page.route('**/api/**', async (route) => {
        const request = route.request()
        const path = new URL(request.url()).pathname
        if (path === '/api/auth/me') return route.fulfill({ json: { id: who, username: who, displayName: who, isAdmin: who === 'admin' } })
        if (path === '/api/agents/codex/usage/reset') {
          resets.push(request.postDataJSON())
          available -= 1
          return route.fulfill({ json: { outcome: 'reset', resumed: 2 } })
        }
        if (path === '/api/agents/codex/usage') return route.fulfill({ json: usage(available) })
        return route.fulfill({ json: {} })
      })
      // The member looks at the CLI's own login: the resets are shown but belong to the admin.
      await mountComponent(page, 'src/components/chat/UsagePanel.tsx', { agent: 'codex', account: null, open: true }, { theme: 'light', callbacks: ['onOpenChange'] })
      const section = page.locator('[data-usage-resets]')
      await section.getByText(t('usage.resets.title'), { exact: true }).waitFor()
      await section.getByText(t('usage.resets.count', { count: 3 }), { exact: true }).waitFor()
      await section.getByText(/La prochaine expire le 3 décembre\./).waitFor()
      const use = section.getByRole('button', { name: t('usage.resets.use'), exact: true })
      if (who === 'member') {
        assert.equal(await use.count(), 0)
        await section.getByText(/Seul un administrateur/).waitFor()
      } else {
        // Nothing is spent without the explicit confirmation, and cancelling spends nothing.
        await use.click()
        const dialog = page.getByRole('dialog', { name: t('usage.resets.confirm.title') })
        await dialog.getByText(/consommée pour de bon/).waitFor()
        await dialog.getByRole('button', { name: t('dialog.cancel'), exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        assert.deepEqual(resets, [])
        await use.click()
        const bounds = await dialog.boundingBox()
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1, 'The confirmation fits the screen')
        await dialog.getByRole('button', { name: t('usage.resets.confirm.action'), exact: true }).click()
        await section.getByRole('status').getByText(/reprennent dans la minute/).waitFor()
        assert.deepEqual(resets, [{ account: null }])
        // The panel reads usage again: one reset fewer.
        await section.getByText(t('usage.resets.count', { count: 2 }), { exact: true }).waitFor()
        await page.screenshot({ path: `/var/tmp/sillage-audit-codex/usage-resets-${viewport.width}.png` })
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.deepEqual(errors, [])
      console.log(`OK ${viewport.width}×${viewport.height} (${who}): resets listed, admin-only on the CLI login, confirmation, outcome, refetch`)
      await context.close()
    }
  }
} finally {
  await stack.stop()
}
