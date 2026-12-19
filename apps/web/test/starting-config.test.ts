import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_CONFIGS, defaultConfigFor, type AgentConfig, type ProjectDto, type UserSettingsDto } from '@sillage/protocol'
import './helpers/storage'

// `lib/card-launch` reaches modules that listen on `window` when loaded.
Object.assign(globalThis, { window: globalThis, addEventListener: () => {}, removeEventListener: () => {} })
const { startingConfig } = await import('../src/lib/card-launch')

/** One starting configuration for every surface that opens sessions (card 330). */

const preset: AgentConfig = { ...DEFAULT_CONFIGS.codex, model: 'project-model' }
const account: AgentConfig = { ...DEFAULT_CONFIGS.codex, model: 'account-model' }
const project = { defaultConfig: { codex: preset } } as unknown as ProjectDto
const settings = { agentDefaults: { codex: account } } as unknown as UserSettingsDto

test('the project preset wins, then the account default, then the protocol default', () => {
  assert.equal(startingConfig(project, settings, 'codex'), preset)
  assert.equal(startingConfig({ defaultConfig: {} } as unknown as ProjectDto, settings, 'codex'), account)
  assert.equal(startingConfig(undefined, settings, 'codex'), account)
  assert.deepEqual(startingConfig(undefined, undefined, 'codex'), defaultConfigFor('codex'))
  // Another CLI's preset never applies.
  assert.deepEqual(startingConfig(project, settings, 'grok'), defaultConfigFor('grok'))
})

/** Every source file of the web app, as paths relative to `src`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? sources(path) : /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

test('no surface copies the precedence instead of calling startingConfig', () => {
  const src = fileURLToPath(new URL('../src', import.meta.url))
  // A project preset falling back on an account default, the chain `startingConfig` owns.
  const copy = /defaultConfig\[[^\]]+\]\s*\?\?\s*[\w?.]*agentDefaults\[/
  const copies = sources(src).filter((path) => copy.test(readFileSync(path, 'utf8'))).map((path) => relative(src, path))
  assert.deepEqual(copies, ['lib/card-launch.ts'])
})
