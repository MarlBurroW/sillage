import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { onShutdownRequest } from '../src/instance/shutdown.js'
import { restartService } from '../src/restart.js'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const STOP_METHODS = new Set(['stop', 'closeAll', 'shutdown', 'close'])
/** Services `createServices` builds but hands to the HTTP app, which registers them in its own registry (`buildApp`, `app.lifecycle`). */
const STOPPED_BY_HTTP = new Set(['news'])

/** Names of `class` members that take no argument and stop something. */
function stopMethods(file: string, className: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const found: string[] = []
  source.forEachChild((node) => {
    if (!ts.isClassDeclaration(node) || node.name?.text !== className) return
    for (const member of node.members) {
      if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name) && STOP_METHODS.has(member.name.text) && member.parameters.length === 0) found.push(member.name.text)
    }
  })
  return found
}

// card:314. The shutdown listed its steps by hand and missed three sign-in services, storage's
// restart watcher and the price timer. Any service the composition root constructs from a class
// that can be stopped must appear where the daemon's lifecycle is registered (card:328), which
// `stopServices` stops in reverse, so the next one cannot be forgotten silently.
test('the shutdown stops every stoppable service the composition root builds', () => {
  const file = join(src, 'composition.ts')
  const root = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const imports = new Map<string, string>()
  const built: { name: string; className: string }[] = []
  let shutdown: ts.Node | null = null
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('./')) {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) imports.set(element.name.text, join(src, node.moduleSpecifier.text.replace(/\.js$/, '.ts')))
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'registerDaemonLifecycle') shutdown = node
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isNewExpression(node.initializer) && ts.isIdentifier(node.initializer.expression)) {
        built.push({ name: node.name.text, className: node.initializer.expression.text })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(root)
  assert.ok(shutdown, 'composition.ts declares `function registerDaemonLifecycle`')
  const mentioned = new Set<string>()
  const collect = (node: ts.Node) => {
    if (ts.isIdentifier(node)) mentioned.add(node.text)
    ts.forEachChild(node, collect)
  }
  collect(shutdown)

  const stoppable = built.filter(({ className }) => {
    const path = imports.get(className)
    return path !== undefined && existsSync(path) && stopMethods(path, className).length > 0
  })
  // The scan itself must keep finding the known ones, or a refactor of the root could empty it.
  assert.ok(stoppable.length >= 15, `found only ${stoppable.map((s) => s.name).join(', ')}`)
  const missing = stoppable.filter(({ name }) => !mentioned.has(name) && !STOPPED_BY_HTTP.has(name)).map(({ name, className }) => `${name} (${className})`)
  assert.deepEqual(missing, [], 'register these in registerDaemonLifecycle (composition.ts)')
})

test('a restart without systemd stops the daemon in order and exits with 1', async (t) => {
  const exit = t.mock.method(process, 'exit', (() => undefined) as never)
  const requests: [string, number][] = []
  onShutdownRequest(async (reason, code) => { requests.push([reason, code]) })
  t.after(() => onShutdownRequest(null))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // Docker, Helm and bare hosts; launchd.
  for (const mode of ['exit', 'signal'] as const) {
    assert.equal(restartService(() => {}, mode), true)
    t.mock.timers.tick(500)
  }
  await Promise.resolve()
  assert.deepEqual(requests, [['restart', 1], ['restart', 1]])
  assert.equal(exit.mock.callCount(), 0, 'process.exit skipped the whole shutdown')
})

test('a scratch server never restarts production, nor stops itself', (t) => {
  const requests: string[] = []
  onShutdownRequest(async (reason) => { requests.push(reason) })
  t.after(() => onShutdownRequest(null))
  const logged: string[] = []
  assert.equal(restartService((line) => logged.push(line), 'refuse'), false)
  assert.deepEqual(requests, [])
  assert.match(logged[0] ?? '', /restart skipped/)
})
