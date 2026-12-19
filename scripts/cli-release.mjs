#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * npm spec of a CLI release Sillage targets, read from PREFERRED_CLI_RELEASES
 * (packages/protocol/src/cli-versions.ts). CI installs what the bindings were generated from
 * without a copy of each version in ci.yml, where every "Target Codex x" had to edit it.
 *
 *   node scripts/cli-release.mjs codex                 @openai/codex@0.179.0
 *   node scripts/cli-release.mjs opencode              @opencode/cli@2.6.4
 *   node scripts/cli-release.mjs opencode --previous   opencode-ai@1.19.5
 *
 * `--previous` is the generation the target replaces and still supports: the package it
 * `replaces` at its `alsoSupported` version.
 *
 * Read as text rather than imported: the file is TypeScript importing `.js` paths, which Node's
 * type stripping cannot run, and CI has not built the protocol package at this point.
 * cli-release-script.test.ts holds this parser to the real table.
 */

const [kind, flag] = process.argv.slice(2)
if (!kind || !/^\w+$/.test(kind) || (flag && flag !== '--previous')) {
  console.error('usage: node scripts/cli-release.mjs <cli> [--previous]')
  process.exit(2)
}

const source = readFileSync(fileURLToPath(new URL('../packages/protocol/src/cli-versions.ts', import.meta.url)), 'utf8')
const table = /export const PREFERRED_CLI_RELEASES[^=]*=\s*\{([\s\S]*?)\n\}/.exec(source)?.[1] ?? ''
const entry = new RegExp(`^\\s*${kind}: \\{([^\\n]*)\\},?$`, 'm').exec(table)?.[1]
const field = (name) => new RegExp(`${name}: '([^']+)'`).exec(entry ?? '')?.[1]
const firstOf = (name) => new RegExp(`${name}: \\['([^']+)'`).exec(entry ?? '')?.[1]

const spec = flag === '--previous'
  ? firstOf('replaces') && firstOf('alsoSupported') && `${firstOf('replaces')}@${firstOf('alsoSupported')}`
  : field('package') && field('version') && `${field('package')}@${field('version')}`
if (!spec) {
  console.error(`No ${flag === '--previous' ? 'previous generation' : 'release'} of "${kind}" in PREFERRED_CLI_RELEASES.`)
  process.exit(1)
}
console.log(spec)
