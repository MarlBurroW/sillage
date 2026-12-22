import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { PREFERRED_CLI_RELEASES } from '@sillage/protocol'
import { CliBinary, newerSystemCopy } from '../src/agents/cli-binary.js'

/** CLIs installed while presence probes are cached must appear immediately after invalidation. Interface installation does this; otherwise 'Install' remained offered for a minute after success. */
test("un CLI installé après la sonde apparaît dès que la sonde est invalidée", async () => {
  const managed = mkdtempSync(join(tmpdir(), 'sillage-cli-'))
  const cli = new CliBinary('codex', 'Codex', 'sillage-test-absent-cli', true, managed)

  assert.equal((await cli.status()).found, false)

  mkdirSync(join(managed, 'bin'))
  const path = join(managed, 'bin', 'sillage-test-absent-cli')
  writeFileSync(path, '#!/bin/sh\necho codex-cli 9.9.9\n')
  chmodSync(path, 0o755)

  // Still cached: probes do not reread disk by themselves.
  assert.equal((await cli.status()).found, false)

  cli.invalidate()
  const after = await cli.describe()
  assert.equal(after.installed, true)
  assert.equal(after.managed, true)
  assert.equal(after.version, '9.9.9')
})

/** A fake CLI named `name` in `dir` answering `--version` with `version`, as Claude Code does. */
function fakeCliScript(dir: string, name: string, version: string): string {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/sh\necho "${version} (Claude Code)"\n`)
  chmodSync(path, 0o755)
  return path
}

/** `version` moved by `patch` patches, or onto the next major. */
function shifted(version: string, { patch = 0, major = 0 }: { patch?: number; major?: number }): string {
  const [a, b, c] = version.split('.').map(Number) as [number, number, number]
  return major ? `${a + major}.0.0` : `${a}.${b}.${c + patch}`
}

/**
 * Sillage's copy in its prefix and another in a PATH directory, the way a self-updating CLI sits
 * next to the one Sillage installed. PATH is restored after the test.
 */
function twoCopies(t: { after: (fn: () => void) => void }, managedVersion: string, systemVersion: string) {
  const root = mkdtempSync(join(tmpdir(), 'sillage-cli-'))
  const name = 'sillage-test-two-copies'
  const managed = fakeCliScript(join(root, 'agents', 'bin'), name, managedVersion)
  const system = fakeCliScript(join(root, 'system'), name, systemVersion)
  const path = process.env.PATH
  process.env.PATH = `${join(root, 'system')}${delimiter}${path ?? ''}`
  t.after(() => { process.env.PATH = path; rmSync(root, { recursive: true, force: true }) })
  return { cli: new CliBinary('claude', 'Claude Code', name, true, join(root, 'agents')), managed, system, root, name }
}

const target = PREFERRED_CLI_RELEASES.claude.version

// Opus 5.6 came with Claude Code 2.1.354 while Sillage 0.63.0 installed 2.1.353 in its prefix,
// which ran before the native install that had updated itself: the model stayed out of reach.
test('a newer system copy on the same major runs instead of the managed one', async (t) => {
  const newer = shifted(target, { patch: 2 })
  const { cli, system } = twoCopies(t, target, newer)

  const status = await cli.status()
  assert.deepEqual(status, { found: true, path: system, version: newer, managedVersion: target })
  const shown = await cli.describe()
  assert.equal(shown.managed, false)
  assert.equal(shown.managedVersion, target)
  assert.equal(cli.launchPath(), system, 'sessions spawn the binary the probe chose')
  assert.equal(await cli.executable(), system)
})

test('a system copy newer than a stale managed one runs, even below the recommended version', async (t) => {
  // Sillage updated, its copy not yet: the system's release is the closer one to the target.
  const { cli, system } = twoCopies(t, shifted(target, { patch: -3 }), shifted(target, { patch: -1 }))
  const status = await cli.status()
  assert.equal(status.found && status.path, system)
})

test('an older system copy, or one on another major, leaves the managed copy in place', async (t) => {
  const older = twoCopies(t, target, shifted(target, { patch: -1 }))
  const kept = await older.cli.status()
  assert.equal(kept.found && kept.path, older.managed)
  assert.equal(kept.found && kept.managedVersion, undefined)
  assert.equal(older.cli.launchPath(), older.managed)

  const major = twoCopies(t, target, shifted(target, { major: 1 }))
  const status = await major.cli.status()
  assert.equal(status.found && status.path, major.managed, 'a new major may break what Sillage relies on')

  assert.equal(newerSystemCopy(target, null), false, 'an unreadable version proves nothing')
  assert.equal(newerSystemCopy(null, shifted(target, { patch: 1 })), false)
  // 0.x moves its breaking line with the minor, as npm's caret does: Codex 0.180 is another line.
  assert.equal(newerSystemCopy('0.179.0', '0.179.4'), true)
  assert.equal(newerSystemCopy('0.179.0', '0.180.0'), false)
  // OpenCode 2 over a managed 1.x would migrate its history behind the update's warning.
  assert.equal(newerSystemCopy('1.19.5', '2.6.6'), false)
})

test('a CLI updated outside Sillage is told to listeners, once per change', async (t) => {
  const { cli, root, name } = twoCopies(t, target, shifted(target, { patch: -1 }))
  let changes = 0
  cli.onChange(() => { changes++ })

  await cli.status()
  assert.equal(changes, 0, 'the first probe has nothing to compare with')

  // The native installer replaced its copy with a newer release.
  fakeCliScript(join(root, 'system'), name, shifted(target, { patch: 1 }))
  cli.invalidate()
  await cli.status()
  assert.equal(changes, 1)

  cli.invalidate()
  await cli.status()
  assert.equal(changes, 1, 'the same binary again is no change')
})
