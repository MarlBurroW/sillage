import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const RUNNER = 'platform/git-runner.ts'
/**
 * Calls that take `git` as a name without starting it. Anything else is treated as a launch, so a
 * new alias (`promisify(execFile)` under any name) is caught without being listed.
 */
const NOT_LAUNCHES = new Set(['resolveBinary'])

async function sources(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return Promise.resolve(/\.(ts|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [])
  }))
  return nested.flat()
}

/** Calls whose first argument is the literal `git`: `execFile('git', …)`, `spawn('git', …)`, a promisified `exec('git', …)`. */
function gitLaunches(file: string, text: string): string[] {
  const found: string[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const first = node.arguments[0]
      const callee = node.expression.getText()
      if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) && first.text === 'git' && !NOT_LAUNCHES.has(callee)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart())
        found.push(`${callee}('git', …) at line ${line + 1}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

// card:309. Eight private wrappers each chose their own environment: the worktree assessment ran
// `git status` without GIT_OPTIONAL_LOCKS every few seconds and broke agents' commits on
// index.lock. Every launch goes through the runner, which sets it for reads.
test('the server starts git only through platform/git-runner.ts', async () => {
  const offenders: string[] = []
  for (const file of await sources(src)) {
    const name = relative(src, file).split('\\').join('/')
    if (name === RUNNER) continue
    for (const launch of gitLaunches(file, await readFile(file, 'utf8'))) offenders.push(`${name}: ${launch}`)
  }
  assert.deepEqual(offenders, [], 'start git with runGit, spawnGit or runGitSync from platform/git-runner.ts')
})
