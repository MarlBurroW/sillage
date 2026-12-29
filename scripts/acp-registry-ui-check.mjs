import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, translator } from './checks/harness.mjs'
import { draftAgent, openAs, scriptedAgents } from './checks/scripted-agents.mjs'
import { agentPages } from './checks/settings-pages.mjs'

/**
 * Settings › Other agents, from the ACP registry (docs/ACP-AGENTS.md): an administrator finds an
 * agent, reads what would be installed and by whom, follows the installation, talks to the agent, updates
 * it, goes back, refuses and accepts a file that changed, runs its install scripts, installs it again
 * once its files are gone, removes it and brings it back. On a computer in French and dark, then on a phone in English and light. The registry, the
 * downloads and the npm registry are this script's: nothing leaves the machine. No agent may be left.
 */
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const PASSWORD = 'acp-registry-check'
const TOURS = [
  { name: 'Atelier', program: 'Mirage', packaged: 'Filin', locale: 'fr', theme: 'dark', viewport: { width: 1440, height: 900 } },
  { name: 'Workshop', program: 'Mirror', packaged: 'Owl', locale: 'en', theme: 'light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]

const kit = scriptedAgents('sillage-acp-registry-ui-')
const folder = mkdtempSync(join(tmpdir(), 'sillage-acp-registry-files-'))

/** What answers for each address, by its host and path; null while it does not. */
const sites = new Map()
const REGISTRY = 'cdn.agentclientprotocol.com/registry/v1/latest/registry.json'
const server = createServer(async (request, response) => {
  const body = await sites.get(decodeURIComponent(request.url.slice(1)))?.()
  response.writeHead(body ? 200 : 503).end(body)
})
await once(server.listen(0, '127.0.0.1'), 'listening')
const origin = `http://127.0.0.1:${server.address().port}`
// Every address the server asks in HTTPS is asked here.
const preload = join(folder, 'fetch.mjs')
writeFileSync(preload, `const reach = globalThis.fetch
globalThis.fetch = (address, init) => { const { protocol, host, pathname } = new URL(address); return reach(protocol === 'https:' ? \`${origin}/\${host}\${pathname}\` : address, init) }
`)

const LONG = `1.0.0-${'1'.repeat(58)}`

let entries = []
const list = (...changed) => {
  const ids = new Set(changed.map(({ id }) => id))
  entries = [...entries.filter(({ id }) => !ids.has(id)), ...changed]
}
const answers = () => sites.set(REGISTRY, () => JSON.stringify({ agents: entries }))
const systems = ['linux-x86_64', 'linux-aarch64', 'linux-x86_64-musl', 'linux-aarch64-musl', 'darwin-aarch64', 'darwin-x86_64']
/** A program whose checksum the registry does not give, as an entry. */
const programOf = (name, version, agent, { from = 'downloads.example', note = version, held } = {}) => {
  const id = name.toLowerCase()
  const text = `#!/bin/sh\n# ${note}\nexec '${process.execPath}' '${agent.args[0]}' '${agent.args[1]}' "$@"\n`
  sites.set(`${from}/${id}-${version}`, () => held ?? text)
  const archive = `https://${from}/${id}-${version}`
  return {
    id, name, version, description: `${name} works on code with you, from its own program.`, authors: ['Somebody'], license: 'MIT', website: 'https://agent.example/', repository: 'https://code.example/agent',
    distribution: { binary: Object.fromEntries(systems.map((system) => [system, { archive, cmd: `./${id}`, args: ['--from-registry'] }])) },
  }
}
/** An npm package with an install script, for a Node nobody has yet. */
const packageOf = (name, version, agent) => {
  const id = name.toLowerCase()
  const at = join(folder, id)
  const manifest = { name: id, version, type: 'module', bin: { [id]: 'cli.js' }, engines: { node: '>=99' }, scripts: { postinstall: 'node -e "require(\'fs\').writeFileSync(\'ran\', String())"' } }
  mkdirSync(join(at, 'package'), { recursive: true })
  writeFileSync(join(at, 'package/package.json'), JSON.stringify(manifest))
  writeFileSync(join(at, 'package/cli.js'), `#!/usr/bin/env node\nawait import(${JSON.stringify(agent.args[0])})\n`)
  execFileSync('tar', ['-czf', join(at, 'package.tgz'), '-C', at, 'package'])
  const tarball = readFileSync(join(at, 'package.tgz'))
  sites.set(`npm/${id}.tgz`, () => tarball)
  const dist = { tarball: `${origin}/npm/${id}.tgz`, integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}` }
  sites.set(`npm/${id}`, () => JSON.stringify({ name: id, 'dist-tags': { latest: version }, versions: { [version]: { ...manifest, hasInstallScript: true, dist } } }))
  return { id, name, version, description: `${name} comes from npm.`, authors: [], distribution: { npx: { package: `${id}@${version}`, args: [agent.args[1]] } } }
}
list(
  { id: 'claude-acp', name: 'A Claude', version: '1.0.0', description: 'Claude, over ACP.', authors: ['Anthropic'], distribution: { npx: { package: 'claude-acp@1.0.0' } } },
  // Enough of them for the list to scroll, with the longest version the registry may give.
  ...Array.from({ length: 16 }, (_, index) => ({ ...programOf(`Buoy-${index + 10}`, LONG, { args: [] }), description: '' })),
  { id: 'anchor', name: 'Anchor', version: '0.3.0', description: 'For another system only.', authors: ['Somebody'], distribution: { binary: { 'plan9-x86_64': { archive: 'https://downloads.example/anchor', cmd: './anchor' } } } },
)

let left = []
const stack = await startStack({
  config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity'),
  env: { NODE_OPTIONS: `--import ${preload}`, npm_config_registry: `${origin}/npm/` },
})
try {
  for (const [index, tour] of TOURS.entries()) {
    const t = translator(tour.locale)
    const phone = tour.isMobile === true
    const [program, packaged] = [tour.program, tour.packaged].map((name) => kit.scripted(name))
    list(programOf(tour.program, '1.0.0', program), packageOf(tour.packaged, '2.0.0', packaged))
    const key = `acp-${tour.program.toLowerCase()}`
    const { context, page, newPage, shot } = await openAs(stack, tour, 'admin', { password: PASSWORD, shots })
    const dialog = page.getByRole('dialog')
    const button = (name, within = page, values) => within.getByRole('button', { name: t(name, values), exact: true })
    const said = (name, values, within = page) => within.getByText(t(name, values), { exact: true })
    const agents = async () => (await (await context.request.get('/api/acp-agents')).json()).agents
    const own = async (of = key) => (await agents()).find((agent) => agent.key === of)
    /** The server reads the registry again, which nobody told the page. */
    const refresh = async () => { assert.ok((await context.request.get('/api/acp-registry?refresh=1')).ok()) }
    const install = (version) => button('agent.install.action', dialog, { version })
    const box = (name) => dialog.getByRole('checkbox', { name, exact: true })
    const accept = ({ from = 'downloads.example', version = '1.0.0' } = {}) =>
      box(t('acp.install.unverified.accept', { agent: tour.program, version, publisher: 'Somebody', address: `https://${from}/${tour.program.toLowerCase()}-${version}` }))
    const { add, ready, asked } = agentPages(page, t, phone)
    const settled = async (version, of) => {
      await dialog.waitFor({ state: 'detached' })
      for (let tries = 0; ; tries++) {
        const { installState, install } = await own(of)
        if (installState.status === 'idle' && install.current?.version === version) break
        assert.ok(tries < 150, `${version} is not in place: ${JSON.stringify(installState)}`)
        await delay(200)
      }
      await page.getByRole('region', { name: t('cliSettings.version.title') }).getByText(version, { exact: true }).first().waitFor()
      await ready((await own(of)).name)
    }

    // Without an answer nor a copy, it says so and can be asked again.
    await page.goto('/settings/other-agents')
    if (index === 0) {
      await said('acp.list.empty.title').waitFor()
      await shot('empty')
      await add('registry')
      await said('error.agent_registry_unavailable').waitFor()
      await shot('unreachable')
      answers()
      await button('agent.install.retry', dialog).click()
      await dialog.getByRole('listitem').first().waitFor()
      await page.keyboard.press('Escape')
    } else await refresh()
    await add('registry')

    // The list: what can be installed, why the rest cannot, and the built-in CLIs last.
    const rows = dialog.getByRole('listitem')
    await rows.filter({ hasText: tour.program }).waitFor()
    assert.match(await rows.last().textContent(), new RegExp(`A Claude.*${t('acp.registry.builtin')}`))
    const anchor = rows.filter({ hasText: 'Anchor' })
    await anchor.getByText(t('acp.registry.unavailable.platform')).waitFor()
    assert.equal(await anchor.getByRole('button').count(), 0)
    await shot('registry')
    const search = dialog.getByRole('searchbox')
    assert.equal(await search.evaluate((node) => node === document.activeElement), !phone, 'ready to search, unless a keyboard would cover the list')
    // Back up with the keyboard, no row stops under the search.
    const bar = () => (phone ? search.locator('../..') : dialog.locator('.desk-entries-head')).evaluate((node) => node.getBoundingClientRect().bottom)
    await rows.last().getByRole('link').focus()
    for (let row = await rows.count(); row > 2; row--) {
      await page.keyboard.press('Shift+Tab')
      const top = await page.evaluate(() => document.activeElement.closest('li')?.getBoundingClientRect().top)
      assert.ok(top === undefined || top >= await bar() - 1, `a row ${top}px down is under the search`)
    }
    // A version is as long as its publisher wants.
    await rows.filter({ hasText: 'Buoy-25' }).getByRole('button').click()
    const holds = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height
    const within = async (action, around) => {
      // A sheet slides up to its place.
      await around.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
      const box = await action.boundingBox()
      // The text itself: it can leave a box that kept its size.
      const text = await action.evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return range.getBoundingClientRect().toJSON()
      })
      assert.ok(holds(await around.boundingBox(), box) && holds(box, text), `${await action.textContent()} sticks out`)
    }
    await box(t('acp.install.unverified.accept', { agent: 'Buoy-25', version: LONG, publisher: 'Somebody', address: `https://downloads.example/buoy-25-${LONG}` })).waitFor()
    await within(install(LONG), dialog)
    await shot('confirm-long')
    // Back to the list: « Cancel » leaves the window on a computer, whose arrow goes one step back.
    const back = () => button(phone ? 'common.cancel' : 'common.back', dialog).click()
    await back()
    await search.waitFor()
    await search.fill('nobody has this')
    await said(...(phone ? ['common.picker.empty'] : ['desk.state.noMatch', { text: 'nobody has this' }])).waitFor()
    await search.fill(tour.program)
    assert.equal(await rows.count(), 1)
    if (phone) await rows.getByRole('button').tap()
    else {
      await search.press('ArrowDown')
      await page.keyboard.press('Enter')
    }

    // The confirmation, and the way back to the same row.
    await accept().waitFor()
    await shot('confirm')
    await back()
    await search.waitFor()
    assert.equal(await search.inputValue(), tour.program)
    assert.ok((await page.evaluate(() => document.activeElement.textContent)).includes(tour.program), 'the keyboard is back on the row')
    await page.keyboard.press('Enter')

    // Never ticked beforehand, and nothing goes on without it.
    await accept().waitFor()
    assert.equal(await accept().isChecked(), false)
    if (phone) {
      await install('1.0.0').click()
      assert.equal(await accept().evaluate((node) => node.validity.valueMissing), true)
    } else {
      assert.equal(await install('1.0.0').isDisabled(), true)
      // By its role: the window just left still shows, out of reach, what it said.
      await button('acp.install.missing', dialog).waitFor()
    }
    assert.deepEqual((await agents()).filter((agent) => agent.key === key), [])
    await accept().check()
    // The entry changed since it was read: what was ticked is not what would come.
    let release
    const held = new Promise((resolve) => { release = resolve })
    list(programOf(tour.program, '1.0.0', program, { from: 'mirror.example', held: held.then(() => null) }))
    await refresh()
    await install('1.0.0').click()
    await said('acp.install.moved').waitFor()
    await accept({ from: 'mirror.example' }).waitFor()
    assert.equal(await accept({ from: 'mirror.example' }).isChecked(), false)
    await shot('moved')

    // Another tab about to install it too.
    const other = await newPage()
    const elsewhere = other.getByRole('dialog')
    await other.goto('/settings/other-agents')
    await add('registry', other)
    await elsewhere.getByRole('listitem').filter({ hasText: tour.program }).getByRole('button').click()
    await elsewhere.getByRole('checkbox').check()
    // And one that only looks at the list.
    const looking = await newPage()
    await looking.goto('/settings/other-agents')
    await button(phone ? 'acp.list.registry' : 'acp.form.add', looking).waitFor()

    // On its way, for whoever looks; the list does not come back in between. Cancelled, nothing is left of it.
    await accept({ from: 'mirror.example' }).check()
    /** From here on, counts the changes that leave `tab` with this element, shown a moment or for good. */
    const watch = (tab, selector, start = '') => tab.evaluate(([selector, start]) => {
      window.seen = 0
      new MutationObserver(() => { if (document.querySelector(selector)?.textContent.startsWith(start)) window.seen++ }).observe(document.body, { childList: true, subtree: true })
    }, [selector, start])
    const seen = (tab) => tab.evaluate(() => window.seen)
    await watch(page, '[role="dialog"]', t('acp.registry.title'))
    await install('1.0.0').dblclick()
    await page.waitForURL(`**/settings/${key}`)
    // After the name of what installs, on a computer.
    const starting = (on = page) => on.getByText(t('acp.install.starting'), { exact: phone }).first().waitFor()
    await starting()
    assert.equal(await seen(page), 0, 'the list came back before the page of the agent')
    assert.equal(await button('acp.check.action').count(), 0, 'nothing is there to be checked')
    await shot('installing')
    // It is there already: the other tab goes to its page.
    await button('agent.install.action', elsewhere, { version: '1.0.0' }).click()
    await said('error.agent_already_added', { agent: tour.program }, elsewhere).waitFor()
    assert.equal(await elsewhere.getByRole('checkbox').count(), 0)
    await shot('added-elsewhere', other)
    await watch(other, '[data-page-not-found]')
    await elsewhere.getByRole('link', { name: t('acp.install.page'), exact: true }).click()
    await other.waitForURL(`**/settings/${key}`)
    await starting(other)
    assert.equal(await seen(other), 0, 'an agent that is there was said not to exist')
    // The list is read again when its tab comes back, before the one everyone reads, which gives the page its name.
    await watch(looking, '[data-page-not-found]')
    await looking.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await looking.getByRole('main').getByRole('link', { name: tour.program }).click()
    await looking.getByRole('heading', { name: tour.program, exact: true }).waitFor()
    assert.equal(await seen(looking), 0, 'an agent of the list was said not to exist')
    await looking.close()
    await button('common.cancel').click()
    await said('acp.version.install').waitFor()
    await said('acp.version.install', undefined, other).waitFor()
    await other.close()
    release()
    assert.deepEqual((await agents()).filter(({ install }) => install?.registryId === tour.program.toLowerCase()).map((agent) => agent.key), [key], 'a double click adds one, and another tab none')

    // Installed, edited without its command, and ready to talk.
    list(programOf(tour.program, '1.0.0', program))
    await refresh()
    await button('acp.version.install').click()
    await accept().check()
    await install('1.0.0').click()
    await settled('1.0.0')
    await shot('page')
    // As soon as it is there, without loading anything again.
    await page.getByRole('link', { name: t('acp.talk'), exact: true }).click()
    await draftAgent(page, tour.program).waitFor()
    await page.waitForFunction(() => document.querySelector('textarea')?.disabled === false, undefined, { timeout: 10_000 })
    await page.goBack()
    await button('mcp.action.edit').click()
    await dialog.getByText('--from-registry', { exact: true }).waitFor()
    assert.equal(await dialog.getByLabel(t('mcp.command.label'), { exact: true }).count(), 0)
    await button('mcp.args.add', dialog).click()
    await dialog.getByLabel(t('mcp.args.placeholder'), { exact: true }).fill('--mine')
    await shot('edit')
    await button('common.save', dialog).click()
    await settled('1.0.0')
    assert.deepEqual(program.launches().at(-1).args, ['--from-registry', '--mine'])
    await page.getByRole('link', { name: t('acp.talk'), exact: true }).click()
    await draftAgent(page, tour.program).waitFor()
    await page.locator('textarea').fill('Hello')
    await page.locator('textarea').press('Enter')
    await page.getByText('Fixture reply.', { exact: true }).waitFor()

    // An update, the way back, then the same version under another file. On a computer the check has words
    // while it is the only thing to do, and gives them to the update after.
    const version = page.getByRole('region', { name: t('cliSettings.version.title'), exact: true })
    const check = () => phone ? button('cliUpdates.check') : button('cliUpdates.check', version).or(button('cliVersion.check', version))
    const offer = async (version, what) => {
      list(programOf(tour.program, version, program, what))
      await page.goto(`/settings/${key}`)
      await check().click()
      await button('cliUpdates.update', page, { version }).waitFor()
    }
    const longer = `1.1.0-${'1'.repeat(58)}`
    await offer(longer)
    await within(button('cliUpdates.update', page, { version: longer }), page.getByRole('region', { name: t('cliSettings.version.title') }))
    await shot('update-long')
    const update = async (version, what) => {
      await offer(version, what)
      await button('cliUpdates.update', page, { version }).click()
      await accept({ version }).check()
      await install(version).click()
    }
    await update('1.1.0')
    await settled('1.1.0')
    await button('acp.version.previous.action').click()
    await button('cliUpdates.update', page, { version: '1.1.0' }).waitFor()
    await ready(tour.program)
    await page.goto('/settings/other-agents')
    await said('cliUpdates.available').waitFor()
    await shot('list-update')
    const former = (await own()).install.previous.sha256
    await update('1.1.0', { note: 'another file' })
    const now = createHash('sha256').update(await sites.get(`downloads.example/${tour.program.toLowerCase()}-1.1.0`)()).digest('hex')
    await said('error.agent_digest_changed', { current: now, previous: former }).waitFor()
    await shot('changed')
    await button('agent.install.retry').click()
    await accept({ version: '1.1.0' }).check()
    await dialog.getByText(former).waitFor()
    await dialog.getByText(now).waitFor()
    await shot('changed-confirm')
    const acceptFile = box(t('acp.install.changed.accept'))
    assert.equal(await acceptFile.isChecked(), false)
    await acceptFile.check()
    await install('1.1.0').click()
    await settled('1.1.0')
    assert.equal((await own()).install.current.sha256, now)

    // The database came back without the files of the agents: it installs from its page, which says so.
    const files = join(stack.data, 'data/acp-agents', key)
    for (const installed of readdirSync(files)) rmSync(join(files, installed), { recursive: true })
    await page.goto(`/settings/${key}`)
    await said('cliUpdates.missing').first().waitFor()
    assert.equal(await page.getByText('1.1.0', { exact: true }).count(), 0)
    await shot('files-gone')
    await button('acp.version.install').click()
    await accept({ version: '1.1.0' }).check()
    await install('1.1.0').click()
    await settled('1.1.0')

    // One that does worse is not kept, and says why.
    program.answers({ exit: 3, stderr: 'fixture: no such profile\n' })
    await update('1.2.0')
    await said('error.agent_update_refused', { version: '1.2.0' }).waitFor()
    program.answers()
    await shot('refused')
    assert.equal((await own()).install.current.version, '1.1.0')

    // An npm package: a Node it does not take, then its install scripts, on demand.
    await page.goto('/settings/other-agents')
    await add('registry')
    await rows.filter({ hasText: tour.packaged }).getByRole('button').click()
    await said('acp.install.node', { required: '>=99', present: process.versions.node }).waitFor()
    await shot('confirm-npm')
    await install('2.0.0').click()
    await page.waitForURL(`**/settings/acp-${tour.packaged.toLowerCase()}`)
    await settled('2.0.0', `acp-${tour.packaged.toLowerCase()}`)
    const packages = `${tour.packaged.toLowerCase()}@2.0.0`
    await said('acp.version.scripts.held', { packages }).waitFor()
    await button('acp.version.scripts.action').click()
    await box(t('acp.install.scripts.accept', { packages })).check()
    await shot('scripts')
    await install('2.0.0').click()
    await said('acp.version.scripts.ran', { packages }).waitFor()
    assert.equal(await button('acp.version.scripts.action').count(), 0, 'no second try')
    await shot('page-npm')

    // Removed, then back from its tab, or because its entry was chosen again.
    await page.goto(`/settings/${key}`)
    await button('acp.remove.action').click()
    await said('acp.remove.deleted.registry').waitFor()
    await button('acp.remove.action', asked()).click()
    await page.waitForURL('**/settings/other-agents')
    if (phone) {
      await add('registry')
      await rows.filter({ hasText: tour.program }).getByRole('button').click()
      await accept({ version: '1.2.0' }).check()
      await install('1.2.0').click()
      await said('acp.form.asNew').waitFor()
      await shot('restorable')
      await button('acp.list.restore', dialog).click()
    } else {
      await page.getByRole('tab', { name: new RegExp(`^${t('acp.list.removed')}`) }).click()
      await button('acp.list.restore').click()
      await page.getByRole('dialog', { name: t('acp.form.restore', { agent: tour.program }) }).waitFor()
      await accept({ version: '1.2.0' }).check()
      await shot('restore')
      await install('1.2.0').click()
    }
    await page.waitForURL(`**/settings/${key}`)
    await settled('1.2.0')

    // The registry stops answering: the page keeps what it had, and says how old that is.
    sites.delete(REGISTRY)
    await check().click()
    await page.getByText(t('acp.registry.stale', { date: '' }).slice(0, 25)).waitFor()
    await shot('stale')
    answers()
    await page.goto('/settings/other-agents')
    await add('registry')
    await rows.filter({ hasText: tour.program }).getByRole('link').click()
    await page.waitForURL(`**/settings/${key}`)
    await context.close()
  }
  assert.deepEqual(stack.errors, [])
} finally {
  await stack.stop()
  server.close()
  left = kit.remove()
  rmSync(folder, { recursive: true, force: true })
}
assert.deepEqual(left, [], 'no agent outlives the server')
console.log('registry: read, searched, confirmed, installed, cancelled, updated, brought back, refused, repaired and restored')
