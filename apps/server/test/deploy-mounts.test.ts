import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { builtinAgentSchema } from '@sillage/protocol'
import { CLI_HOME_DIRS } from '../src/agents/cli-homes.js'

// A CLI whose sign-in directory is not on a volume works until the first image update or pod
// move, then asks to sign in again and has lost the sessions it could resume. Nothing else
// notices: the image builds and the chart renders either way.
const root = fileURLToPath(new URL('../../../', import.meta.url))
const read = (path: string) => readFileSync(root + path, 'utf8')
const HOME = '/home/node/'

/** Directories the image's `RUN mkdir -p` creates under HOME, continuation lines included. */
function imageDirs(): Set<string> {
  const dockerfile = read('Dockerfile').replaceAll('\\\n', ' ')
  const mkdir = dockerfile.split('\n').filter((line) => /^RUN mkdir -p /.test(line))
  return new Set(mkdir.flatMap((line) => line.split(/\s+/)).filter((word) => word.startsWith(HOME)))
}

/** Container paths the compose example mounts (`- host:container`). */
function composeDirs(): Set<string> {
  const mounts = read('deploy/docker-compose.example.yml').matchAll(/^\s*- [^:\s]+:(\/home\/node\/\S+?)(?::ro)?\s*$/gm)
  return new Set([...mounts].map((match) => match[1]!))
}

/** `mountPath`s of the Helm deployment. */
function helmDirs(): Set<string> {
  const mounts = read('deploy/helm/sillage/templates/deployment.yaml').matchAll(/mountPath:\s*(\/home\/node\/\S+)/g)
  return new Set([...mounts].map((match) => match[1]!))
}

test('every CLI has a sign-in directory declared', () => {
  assert.deepEqual(Object.keys(CLI_HOME_DIRS).sort(), [...builtinAgentSchema.options].sort())
})

for (const [where, dirs] of [['the image', imageDirs], ['the compose example', composeDirs], ['the Helm chart', helmDirs]] as const) {
  test(`${where} keeps every CLI's sign-in directory`, () => {
    const found = dirs()
    const missing = Object.entries(CLI_HOME_DIRS).filter(([, dir]) => !found.has(HOME + dir)).map(([cli, dir]) => `${cli} (~/${dir})`)
    assert.deepEqual(missing, [], `${where} is missing: ${missing.join(', ')}`)
  })
}
