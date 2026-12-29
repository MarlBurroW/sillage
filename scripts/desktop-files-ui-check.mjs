import assert from 'node:assert/strict'
import { mountComponent, startStack, t } from './checks/harness.mjs'

const stack = await startStack({ server: false })
const plugin = 'D:/projets/Luma/dist/Luma.streamDeckPlugin'
const binary = 'D:/projets/Luma/dist/output.data'
const folder = 'dist'
const initial = 'D:/projets/Luma/dist'
const exe = 'D:/projets/Luma/setup.exe'
const large = 'dist/log.txt'
const text = `[Installer Luma](${plugin}) · [Dossier](${folder}) · [Programme](${exe}) · [Données](${binary}) · [Journal](${large})`

try {
  for (const [platform, width, label] of [
    ['win32', 1280, 'native.revealExplorer'], ['darwin', 820, 'openWith.revealFinder'], ['linux', 390, 'native.parent'],
  ]) {
    const context = await stack.newContext({ viewport: { width, height: 720 }, hasTouch: width < 500 })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', err => stack.errors.push(err.message))
    await page.addInitScript(platform => {
      localStorage.setItem('sillage.panelOpen', '0')
      const idle = async () => {}
      window.operations = []
      window.sillageDesktop = {
        window: { platform, menu: idle, colors: idle, layout: idle },
        updates: { state: async () => ({ status: 'idle' }), subscribe: () => () => {} },
        files: {
          chooseDirectory: async initial => { window.operations.push(initial); return window.choice ?? null },
          perform: async request => { window.operations.push(request); return request.action !== 'open' },
        },
      }
    }, platform)
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/fs/browse') return route.fulfill({ json: {
        path: initial, parent: 'D:/projets/Luma', roots: [], entries: [], isGitRepo: false, looksLikeProject: false, truncated: false,
      } })
      if (url.pathname === '/api/auth/me') return route.fulfill({ json: { id: 'owner' } })
      if (url.pathname.endsWith('/tree')) return route.fulfill({ json: {
        path: '', root: folder, entries: [{ path: 'Luma.streamDeckPlugin', name: 'Luma.streamDeckPlugin', isDirectory: false },
          { path: 'archives', name: 'archives', isDirectory: true }], total: 2, versioned: false,
      } })
      if (url.pathname.endsWith('/files/exist')) {
        const request = route.request().postDataJSON()
        assert.equal(request.desktop, true)
        if (url.pathname.includes('/drafts/')) return route.fulfill({ json: {
          files: request.paths, aliases: [[request.paths[0], 'lib/code.ts'], [binary, 'dist/output.data']],
        } })
        if (url.pathname.includes('/restored/')) return route.fulfill({ json: { files: request.paths, aliases: [[binary, 'dist/output.data']] } })
        return route.fulfill({ json: { files: [plugin, exe, binary, large], directories: [folder], aliases: [[binary, 'dist/output.data']] } })
      }
      if (url.pathname.endsWith('/file')) {
        if (url.searchParams.get('path') === large) return route.fulfill({ status: 413, json: { error: { code: 'too_large', message: 'Large', params: { sizeBytes: 5242880 } } } })
        assert.equal(url.searchParams.get('path'), 'dist/output.data')
        return route.fulfill({ status: 415, json: { error: { code: 'binary', message: 'Binary', params: { sizeBytes: 12345 } } } })
      }
      return route.fulfill({ json: [] })
    })
    await mountComponent(page, 'test/DesktopFileCheck.tsx', { text }, { theme: width === 820 ? 'light' : 'dark' })
    const operations = () => page.evaluate(() => window.operations)
    const link = name => page.getByRole('button', { name, exact: true })
    await link('Installer Luma').press('Enter')
    const menu = page.getByRole('menu')
    await menu.waitFor()
    assert.deepEqual(await operations(), [])
    assert.match(await menu.innerText(), /Luma\.streamDeckPlugin/i)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.textContent === 'Installer Luma')
    assert.deepEqual(await operations(), [])
    await link('Installer Luma').click()
    await menu.getByRole('menuitem', { name: t('native.open') }).click()
    await menu.getByRole('alert').waitFor()
    await menu.getByRole('menuitem', { name: t(label) }).click()
    await link('Programme').click()
    await link('Dossier').click()
    if (platform === 'darwin') {
      // The panel is 510 px wide after its rail, even when its outer frame exceeds 560 px.
      await page.addStyleTag({ content: '[data-panel="workspace"] { width: 580px; padding-left: 70px; }' })
    }
    await link('Données').click()
    await page.getByText(t('native.unavailable')).waitFor()
    assert.equal(await link(t('editor.retry')).count(), 0)
    if (platform === 'win32') await page.locator('[data-tree-path="archives"]').waitFor()
    if (platform === 'darwin') {
      const [tree, tab] = await Promise.all(['[data-tree-path="archives"]', '[data-editor-tab]'].map(async (part) => page.locator(part).boundingBox()))
      assert.ok(tree.y + tree.height <= tab.y, 'narrow, the tree stands over the file')
    }
    await link(t(label)).click()
    await page.evaluate(async () => (await import('/src/lib/editor-tabs.ts')).openTab('session', 'dist/output.data', { preview: true }))
    assert.equal(await page.locator('[data-editor-tab]').count(), 1)
    assert.deepEqual(await operations(), [
      ['open', plugin], ['reveal', plugin], ['reveal', exe], ['reveal', folder], ['reveal', 'dist/output.data'],
    ].map(([action, path]) => ({ action, base: '/api/conversations/session', path })))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)

    await page.evaluate(async absolute => {
      const tabs = { paths: [absolute, 'dist/output.data'], active: absolute, preview: 'dist/output.data' }
      localStorage.setItem('sillage.editorTabs', JSON.stringify([['restored', tabs]]))
      ;(await import('/src/lib/editor-tabs.ts')).restoreTabs('restored')
    }, binary)
    await page.waitForFunction(() => {
      const tabs = JSON.parse(localStorage.getItem('sillage.editorTabs')).find(([id]) => id === 'restored')[1]
      return tabs.paths.length === 1 && tabs.active === 'dist/output.data' && tabs.preview === null
    })
    // A chat link can restore tabs before the editor mounts and recovers its drafts.
    await page.evaluate(async absolute => {
      const path = 'D:/projets/Luma/lib/code.ts'
      const file = { content: 'saved', fingerprint: 'version', path, extension: 'ts' }
      localStorage.setItem('sillage.fileDraft:' + JSON.stringify(['owner', 'drafts', path]), JSON.stringify({ file, content: 'unsaved' }))
      const tabs = { paths: [path, absolute], active: path, preview: null }
      localStorage.setItem('sillage.editorTabs', JSON.stringify([['drafts', tabs]]))
      ;(await import('/src/lib/editor-tabs.ts')).restoreTabs('drafts', 'owner')
    }, binary)
    await page.waitForFunction(() => {
      const tabs = JSON.parse(localStorage.getItem('sillage.editorTabs')).find(([id]) => id === 'drafts')[1]
      return tabs.paths.includes('dist/output.data')
    })
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('sillage.editorTabs'))[0][1].active), 'D:/projets/Luma/lib/code.ts')
    await link('Journal').click()
    await page.getByText(t('native.large')).waitFor()
    await link(t(label)).click()
    assert.equal((await operations()).at(-1).path, large)

    if (platform === 'win32') {
      await mountComponent(page, 'src/components/panel/PhoneFileTree.tsx', { scope: 'project:demo' }, { callbacks: ['onOpenFile'] })
      for (const [path, title] of [['Luma.streamDeckPlugin', label], ['archives', 'native.folderExplorer']]) {
        await page.locator(`[data-tree-path="${path}"]`).click({ button: 'right' })
        await page.getByRole('menuitem', { name: t(title), exact: true }).click()
        assert.deepEqual((await operations()).at(-1), { action: 'reveal', base: '/api/projects/demo', path })
      }
    }
    await page.evaluate(() => { window.operations = [] })
    const field = await mountComponent(page, 'src/components/PathField.tsx', { label: 'Destination', value: initial, existingFolder: initial }, { callbacks: ['onChange'] })
    await link(t('pathField.browse')).click()
    await page.waitForFunction(() => window.operations.length === 1)
    assert.deepEqual(await field.calls(), [])
    await page.evaluate(() => { window.choice = 'D:\\projets\\Été 2026' })
    await link(t('pathField.browse')).click()
    await page.waitForFunction(() => window.__check.calls.length === 1)
    assert.deepEqual(await field.calls(), [{ name: 'onChange', args: ['D:\\projets\\Été 2026'] }])
    assert.deepEqual(await operations(), [initial, initial])
    const open = platform === 'win32' ? 'native.folderExplorer' : platform === 'darwin' ? 'native.folderFinder' : 'native.folder'
    await link(t(open)).click()
    assert.deepEqual((await operations()).at(-1), { action: 'folder', path: initial })
    // Both an unavailable local picker and an older or remote window keep the web picker.
    await page.evaluate(failed => {
      if (failed) window.sillageDesktop.files.chooseDirectory = async () => { throw new Error('dialog unavailable') }
      else delete window.sillageDesktop.files
    }, platform === 'win32')
    await link(t('pathField.browse')).click()
    await page.getByRole('dialog', { name: t('directoryPicker.title') }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.deepEqual(await field.calls(), [{ name: 'onChange', args: ['D:\\projets\\Été 2026'] }])
    await context.close()
    console.log(platform, width, 'OK')
  }
  assert.deepEqual(stack.errors, [])
} finally {
  await stack.stop()
}
