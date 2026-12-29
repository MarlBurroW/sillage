import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'

/** Real browser downloads, only in temporary demo. */
export async function checkDownloads({ page, context, base, project, hero, data }) {
  assert.ok(project.workspacePath.startsWith(`${data}${sep}`))
  const folder = join(project.workspacePath, 'ui-downloads')
  await mkdir(folder)
  const binaryName = "rapport d'été (1) #+%.bin"
  const binary = Buffer.alloc(3 * 1024 * 1024 + 17, 0xa5)
  binary[0] = 0
  const fixtures = new Map([
    ['note.txt', Buffer.from('Version enregistrée sur le serveur.\n')],
    [binaryName, binary],
    ['image.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="blue"/></svg>')],
    ['document.pdf', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')],
    ['page.html', Buffer.from('<script>window.downloadHtmlExecuted = true</script>')],
    ['vide.txt', Buffer.alloc(0)],
  ])
  for (const [name, content] of fixtures) await writeFile(join(folder, name), content)
  const endpoint = `${base}/api/projects/${project.id}/file/download`
  const downloadUrl = (path) => `${endpoint}?path=${encodeURIComponent(path)}`

  for (const [name, content] of fixtures) {
    const response = await context.request.get(downloadUrl(`ui-downloads/${name}`))
    assert.equal(response.status(), 200)
    assert.deepEqual(await response.body(), content)
    assert.equal(response.headers()['content-type'], 'application/octet-stream')
    assert.equal(response.headers()['x-content-type-options'], 'nosniff')
    assert.equal(response.headers()['cache-control'], 'no-store')
    const disposition = response.headers()['content-disposition']
    assert.ok(disposition.startsWith("attachment; filename*=UTF-8''"))
    assert.equal(decodeURIComponent(disposition.split("UTF-8''")[1]), name)
  }
  const outside = join(data, 'outside-download.txt')
  await writeFile(outside, 'Outside the workspace')
  await symlink(outside, join(folder, 'outside-link'))
  await symlink(data, join(folder, 'outside-dir'))
  await promisify(execFile)('mkfifo', [join(folder, 'pipe')])
  const refused = async (path, status) => {
    const response = await context.request.get(downloadUrl(path))
    assert.equal(response.status(), status, path)
    assert.equal(response.headers()['content-disposition'], undefined, 'An error is not a downloadable file')
  }
  // Relative paths and links never leave the workspace, whatever the admin setting.
  for (const [path, status] of [
    ['missing-file', 404], ['ui-downloads', 404], ['ui-downloads/pipe', 404],
    ['../outside-download.txt', 400],
    ['ui-downloads/outside-link', 400], ['ui-downloads/outside-dir/outside-download.txt', 400],
  ]) await refused(path, status)
  // An absolute path outside every project follows « Files outside projects », on by default.
  const outsideResponse = await context.request.get(downloadUrl(outside))
  assert.equal(outsideResponse.status(), 200, 'Files outside projects are on by default')
  assert.equal((await outsideResponse.body()).toString(), 'Outside the workspace')
  const setOutsideFiles = async (outsideFiles) =>
    assert.ok((await context.request.patch(`${base}/api/settings`, { data: { outsideFiles } })).ok())
  await setOutsideFiles(false)
  try {
    await refused(outside, 403)
  } finally { await setOutsideFiles(true) }
  const anonymous = await context.browser().newContext()
  try {
    assert.equal((await anonymous.request.get(downloadUrl('ui-downloads/note.txt'))).status(), 401)
  } finally { await anonymous.close() }

  const conversationFile = `${base}/api/conversations/${hero.id}/file`
  const worktreeResponse = await context.request.get(`${conversationFile}/download?path=src/lib/forecast.ts`)
  assert.equal(worktreeResponse.status(), 200)
  const savedWorktree = await (await context.request.get(`${conversationFile}?path=src/lib/forecast.ts`)).json()
  assert.equal((await worktreeResponse.body()).toString(), savedWorktree.content)
  const projectResponse = await context.request.get(downloadUrl('src/lib/forecast.ts'))
  assert.notDeepEqual(await projectResponse.body(), await worktreeResponse.body(), 'A conversation downloads its own worktree')
  console.log('OK : téléchargement API, gros binaire, noms Unicode, fichier vide, worktree, authentification et bornage des chemins/liens.')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${base}/p/${project.id}/board`)
  await page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).click()
  const panel = page.locator('[data-panel="workspace"]')
  await panel.getByRole('button', { name: 'Plein écran', exact: true }).click()
  // The header only shows its quick-open button while the explorer is hidden: use the shortcut,
  // which the panel takes from wherever focus sits inside it.
  const quickOpen = async () => {
    // The PDF reader can hold focus inside the panel but in its own document. The
    // shortcut must reach Sillage, not the viewer's Print command.
    if (!(await panel.evaluate((node) => node.contains(document.activeElement) && !(document.activeElement instanceof HTMLIFrameElement)))) {
      await panel.getByRole('button', { name: 'Fermer le panneau', exact: true }).focus()
    }
    await page.keyboard.press('Control+p')
  }
  const openFile = async (path) => {
    await quickOpen()
    const picker = page.getByRole('dialog', { name: 'Ouvrir un fichier', exact: true })
    await picker.getByRole('combobox').fill(path)
    await picker.getByRole('option', { name: path, exact: true }).click()
    // It takes the keyboard once it is there, which would close a menu opened in the meantime.
    await page.waitForFunction((path) => document.activeElement?.closest('[data-editor-file]')?.getAttribute('data-editor-file') === path, path)
  }
  const expectDownload = async (name, action) => {
    const pending = page.waitForEvent('download').catch((error) => { throw new Error(`${name} never downloaded`, { cause: error }) })
    await action()
    const download = await pending
    assert.equal(download.suggestedFilename(), name)
    assert.equal(await download.failure(), null)
    assert.deepEqual(await readFile(await download.path()), fixtures.get(name))
    assert.equal(page.url(), `${base}/p/${project.id}/board`, 'Downloading must keep the IDE open')
  }

  await openFile('ui-downloads/note.txt')
  const code = panel.locator('.cm-content')
  await code.fill('Brouillon local, à conserver.')
  // The file that is open, whatever it is, from the menu of the files; one with nothing to show, from where it says so.
  const downloadOpen = async (label) => {
    const open = () => panel.getByRole('button', { name: 'Actions de l’explorateur', exact: true }).click()
    const entry = page.getByRole('menuitem', { name: label })
    await open()
    // The browser's own reader of a PDF takes the keyboard once its page is drawn, which closes a menu opened a moment before.
    await entry.click({ timeout: 3000 }).catch(async () => { await open(); await entry.click() })
  }
  await expectDownload('note.txt', () => downloadOpen(/^Télécharger la version enregistrée/))
  assert.equal(await code.innerText(), 'Brouillon local, à conserver.')
  assert.equal(await panel.getByRole('button', { name: 'Enregistrer', exact: true }).isEnabled(), true)

  await panel.getByRole('button', { name: `Actions de ${binaryName}`, exact: true }).click()
  await expectDownload(binaryName, () => page.getByRole('menuitem', { name: 'Télécharger', exact: true }).click())
  await panel.locator('[data-tree-path="ui-downloads/page.html"]').click({ button: 'right' })
  await expectDownload('page.html', () => page.getByRole('menuitem', { name: 'Télécharger', exact: true }).click())
  assert.equal(await page.evaluate(() => window.downloadHtmlExecuted), undefined)

  for (const name of ['image.svg', 'document.pdf', binaryName, 'vide.txt']) {
    const path = `ui-downloads/${name}`
    await openFile(path)
    await expectDownload(name, () => name === binaryName
      ? panel.locator(`[data-editor-file=${JSON.stringify(path)}]`).getByRole('button', { name: 'Télécharger', exact: true }).click()
      : downloadOpen(/^Télécharger/))
  }
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await openFile('ui-downloads/note.txt')
    // A phone has the actions of the file behind the « ⋯ » of its bar.
    const more = panel.locator('[data-screen-header]').getByRole('button', { name: 'Plus', exact: true })
    const bounds = await more.boundingBox()
    assert.ok(bounds.width >= 44 && bounds.height >= 44)
    await more.click()
    await expectDownload('note.txt', () => page.getByRole('menuitem', { name: 'Télécharger la version enregistrée', exact: true }).click())
    assert.equal(await code.innerText(), 'Brouillon local, à conserver.')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await panel.getByRole('button', { name: /^Quitter le plein écran/ }).click()
  await panel.getByRole('button', { name: 'Fermer le panneau', exact: true }).click()
  await panel.waitFor({ state: 'hidden' })
  console.log('OK : téléchargements via les deux menus et l’éditeur, images/PDF/binaire, brouillon préservé et mobile.')
}
