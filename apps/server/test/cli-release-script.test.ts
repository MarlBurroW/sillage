import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { builtinAgentSchema, PREFERRED_CLI_RELEASES } from '@sillage/protocol'

// CI installs the CLIs whose bindings it checks through this script, which reads cli-versions.ts
// as text: a reshaped table must fail here, not install the wrong version in CI.
const script = fileURLToPath(new URL('../../../scripts/cli-release.mjs', import.meta.url))
const release = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }).trim()

test('cli-release.mjs reads every target of PREFERRED_CLI_RELEASES', () => {
  for (const kind of builtinAgentSchema.options) {
    const { package: name, version } = PREFERRED_CLI_RELEASES[kind]
    assert.equal(release(kind), `${name}@${version}`)
  }
})

test('cli-release.mjs gives the generation a target replaces', () => {
  for (const kind of builtinAgentSchema.options) {
    const { replaces, alsoSupported } = PREFERRED_CLI_RELEASES[kind]
    if (!replaces?.[0] || !alsoSupported?.[0]) continue
    assert.equal(release(kind, '--previous'), `${replaces[0]}@${alsoSupported[0]}`)
  }
  assert.throws(() => execFileSync(process.execPath, [script, 'codex', '--previous'], { stdio: 'ignore' }))
})
