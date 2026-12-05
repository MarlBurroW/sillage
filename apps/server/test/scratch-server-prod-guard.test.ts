import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { restartMode } from '../src/restart.js'
import { detectChannel, runsFromInstall } from '../src/update/channel.js'

/** A server started from an agent shell inherits production's environment: it must neither update nor restart production. */

async function installLayout(t: TestContext): Promise<{ dir: string; releaseMain: string; linkedMain: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-install-guard-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const release = join(dir, 'releases', 'v1.0.0')
  await mkdir(join(release, 'server'), { recursive: true })
  await writeFile(join(release, 'server', 'main.js'), '')
  await symlink(release, join(dir, 'current'))
  return { dir, releaseMain: join(release, 'server', 'main.js'), linkedMain: join(dir, 'current', 'server', 'main.js') }
}

function withEnv(t: TestContext, values: Record<string, string | undefined>): void {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]))
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

test('a release under the install directory is the installer channel, through current or directly', async (t) => {
  const { dir, releaseMain, linkedMain } = await installLayout(t)
  assert.equal(runsFromInstall(dir, releaseMain), true)
  assert.equal(runsFromInstall(dir, linkedMain), true)
})

test('code outside the install directory is not the installer channel, whatever SILLAGE_INSTALL_DIR says', async (t) => {
  const { dir } = await installLayout(t)
  // The running test file stands for a checkout or a worktree.
  assert.equal(runsFromInstall(dir, new URL(import.meta.url).pathname), false)
  // A sibling folder whose name starts like `releases` must not pass the prefix check.
  const lookalike = join(dir, 'releases-old', 'server', 'main.js')
  await mkdir(join(dir, 'releases-old', 'server'), { recursive: true })
  await writeFile(lookalike, '')
  assert.equal(runsFromInstall(dir, lookalike), false)
  assert.equal(runsFromInstall(join(dir, 'missing'), lookalike), false)
})

test('detectChannel gives none to a checkout that inherited the daemon environment', { skip: process.env.SILLAGE_PROFILE === 'desktop' }, async (t) => {
  const { dir, releaseMain } = await installLayout(t)
  withEnv(t, { SILLAGE_INSTALL_DIR: dir, SILLAGE_UPDATE_CHANNEL: undefined })
  if (existsSync('/.dockerenv')) return t.skip('running inside Docker')
  assert.equal(detectChannel(new URL(import.meta.url).pathname), 'none')
  assert.equal(detectChannel(releaseMain), 'installer')
  withEnv(t, { SILLAGE_INSTALL_DIR: undefined })
  assert.equal(detectChannel(releaseMain), 'none')
})

test('only the unit main process restarts the systemd unit', () => {
  assert.equal(restartMode('linux', 4242, () => 4242), 'systemd')
  // Another process owns the unit (production), or the unit is stopped (MainPID 0).
  assert.equal(restartMode('linux', 4242, () => 1717), 'refuse')
  assert.equal(restartMode('linux', 4242, () => 0), 'refuse')
})

test('without a systemd answer the server exits for its supervisor, and macOS keeps its signal', () => {
  assert.equal(restartMode('linux', 4242, () => null), 'exit')
  let asked = false
  assert.equal(restartMode('darwin', 4242, () => { asked = true; return 1 }), 'signal')
  assert.equal(asked, false)
})
