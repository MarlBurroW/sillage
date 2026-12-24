import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { builtinAgentSchema } from '@sillage/protocol'

/**
 * Differences between CLIs belong in data that typecheck holds complete: a capability
 * (`AGENT_CAPABILITIES`, adjusted by the adapter to the installed release), a descriptor
 * (`config-descriptors.ts`, `ACCOUNT_SOURCES`) or a `Record<BuiltinAgent, …>` table. A literal
 * comparison of agent names compiles whatever CLI is added next, which then silently takes the
 * other branch (card 330). The adapters (`apps/server/src/agents/`) name their own CLI by design;
 * everywhere else, each comparison left is listed in the allowlist with its reason, so a new one
 * shows up in review instead of in a bug report. Asking whether an agent is one an administrator
 * added is the same trap from the other side: a table read with `builtinRow` and a neutral answer
 * holds for them without a branch, so those left are listed too.
 *
 * `LIST_AGENT_NAME_COMPARISONS=1` prints every comparison found, with its line.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const ALLOWLIST = fileURLToPath(new URL('./agent-name-comparisons.allowlist.json', import.meta.url))
const ALLOWLIST_PATH = relative(ROOT, ALLOWLIST).split(sep).join('/')
const KINDS: ReadonlySet<string> = new Set(builtinAgentSchema.options)
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
const MEMBERSHIP = new Set(['includes', 'has', 'indexOf', 'lastIndexOf'])
/** Where naming the CLI is the point: each adapter and runner is one CLI's own code. */
const EXCLUDED_DIRS = new Set(['apps/server/src/agents'])
/** Where telling an added agent apart is the point too: what defines one, and the service that keeps them. */
const ADDED_AGENT_DIRS = ['packages/protocol/src/', 'apps/server/src/acp-agents/']
const ADDED_AGENT_TESTS = new Set(['isAcpAgent', 'isAcpConfig'])
const ADDED_AGENT_PREFIX = 'acp-'

interface Comparison {
  line: number
  /** The comparison's source text with its whitespace collapsed: what the allowlist names. */
  text: string
}

interface AllowedComparison {
  comparison: string
  /** Occurrences in the file; 1 when omitted. */
  count?: number
  reason: string
}

interface Allowlist {
  about: string
  files: Record<string, AllowedComparison[]>
}

/**
 * Every literal agent-name comparison in a source file: `===`/`!==`, `case`, and membership in a
 * hand-written list. With `added`, also every test for an added agent: the two predicates, and the
 * prefix of their keys written out.
 */
function agentNameComparisons(fileName: string, text: string, added = true): Comparison[] {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.[mc]?ts$/.test(fileName) ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind)
  const isKind = (node: ts.Node | undefined): boolean =>
    node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && KINDS.has(node.text)
  const unwrap = (node: ts.Node): ts.Node =>
    ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) || ts.isTypeAssertionExpression(node) ? unwrap(node.expression) : node
  const isKindList = (node: ts.Node): boolean => {
    const inner = unwrap(node)
    if (ts.isArrayLiteralExpression(inner)) return inner.elements.length > 0 && inner.elements.every(isKind)
    return ts.isNewExpression(inner) && inner.expression.getText(source) === 'Set' && inner.arguments?.length === 1 && isKindList(inner.arguments[0]!)
  }
  // Lists of names bound to a constant, so `SOME_AGENTS.includes(agent)` counts like the literal.
  const lists = new Set<string>()
  const bind = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isKindList(node.initializer)) lists.add(node.name.text)
    ts.forEachChild(node, bind)
  }
  bind(source)

  const found: Comparison[] = []
  const record = (node: ts.Node, text: string) =>
    found.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, text: text.replace(/\s+/g, ' ') })
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && isEquality(node.operatorToken.kind) && (isKind(node.left) || isKind(node.right))) {
      record(node, node.getText(source))
    } else if (ts.isCaseClause(node) && isKind(node.expression)) {
      const subject = (node.parent.parent as ts.SwitchStatement).expression.getText(source)
      record(node.expression, `switch (${subject}) case ${node.expression.getText(source)}`)
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && MEMBERSHIP.has(node.expression.name.text)) {
      const list = node.expression.expression
      if (isKindList(list) || (ts.isIdentifier(list) && lists.has(list.text))) record(node, node.getText(source))
    } else if (added && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ADDED_AGENT_TESTS.has(node.expression.text)) {
      record(node, node.getText(source))
    } else if (added && (ts.isStringLiteral(node) || ts.isTemplateHead(node)) && node.text === ADDED_AGENT_PREFIX) {
      record(node, node.parent.getText(source))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function isEquality(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    kind === ts.SyntaxKind.EqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsToken
}

/** Source files of every app and package, repository-relative with `/`, tests and builds aside. */
function sourceFiles(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' || EXCLUDED_DIRS.has(path) ? [] : walk(path)
      return SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts') && !/\.test\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : []
    })
  return ['apps', 'packages'].flatMap((group) =>
    readdirSync(join(ROOT, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => {
        const src = `${group}/${entry.name}/src`
        try {
          return walk(src)
        } catch {
          return []
        }
      }))
}

/** Comparisons by file, then by text, each with the lines where it appears. */
function inventory(): Map<string, Map<string, number[]>> {
  const mention = new RegExp(`['"\`](${[...KINDS].join('|')})['"\`]|\\b(${[...ADDED_AGENT_TESTS].join('|')})\\(|['"\`]${ADDED_AGENT_PREFIX}`)
  const byFile = new Map<string, Map<string, number[]>>()
  for (const file of sourceFiles()) {
    const text = readFileSync(join(ROOT, file), 'utf8')
    if (!mention.test(text)) continue
    for (const { line, text: comparison } of agentNameComparisons(file, text, !ADDED_AGENT_DIRS.some((dir) => file.startsWith(dir)))) {
      const entries = byFile.get(file) ?? new Map<string, number[]>()
      entries.set(comparison, [...(entries.get(comparison) ?? []), line])
      byFile.set(file, entries)
    }
  }
  return byFile
}

const ADVICE = [
  'Read the difference from data instead: a capability (`AGENT_CAPABILITIES` through `installedCapabilities`',
  'on the server, `useAgentCapabilities` on the web), a descriptor (`config-descriptors.ts`, `ACCOUNT_SOURCES`)',
  'or a `Record<BuiltinAgent, …>` table, so the next CLI has to fill in its entry. If naming the CLI is really the',
  `point (a feature only it has, or narrowing a configuration to read its own fields), add the comparison to`,
  `${ALLOWLIST_PATH} with the reason.`,
].join('\n')

test('the scanner finds every form of agent-name comparison and nothing else', () => {
  const found = agentNameComparisons('sample.ts', [
    "if (config.agent === 'claude') run()",
    "const other = 'grok' !== agent",
    'const loose = agent == `codex`',
    "switch (kind) { case 'opencode': break; case 'unknown': break }",
    "const ACP = ['grok', 'copilot'] as const",
    "const FAMILY = new Set<AgentKind>(['antigravity'])",
    'ACP.includes(agent); FAMILY.has(agent);',
    "['claude', 'codex'].indexOf(agent)",
    "if (isAcpAgent(agent) || isAcpConfig(config)) run()",
    "agent.startsWith('acp-')",
    'const key = `acp-${slug}`',
    // Not comparisons: a name as data, a type, another string, two variables, a mixed list.
    "const row = { agent: 'claude' }; type Claude = 'claude'",
    "const close = agent === 'claudette' || agent === other",
    "['claude', 'shell'].includes(agent)",
    "import { isAcpAgent } from '@sillage/protocol'; const file = 'acp-agents.ts'",
  ].join('\n'))
  assert.deepEqual(found.map((entry) => entry.text), [
    "config.agent === 'claude'",
    "'grok' !== agent",
    'agent == `codex`',
    "switch (kind) case 'opencode'",
    'ACP.includes(agent)',
    'FAMILY.has(agent)',
    "['claude', 'codex'].indexOf(agent)",
    'isAcpAgent(agent)',
    'isAcpConfig(config)',
    "agent.startsWith('acp-')",
    '`acp-${slug}`',
  ])
  assert.deepEqual(found.map((entry) => entry.line), [1, 2, 3, 4, 7, 7, 8, 9, 9, 10, 11])
})

test('agent-name comparisons outside the adapters are the allowlisted ones', (t) => {
  const allowlist = JSON.parse(readFileSync(ALLOWLIST, 'utf8')) as Allowlist
  const found = inventory()
  if (process.env.LIST_AGENT_NAME_COMPARISONS) {
    for (const [file, entries] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
      for (const [comparison, lines] of entries) t.diagnostic(`${file}:${lines.join(',')}  ${comparison}`)
    }
  }

  const added: string[] = []
  const stale: string[] = []
  const malformed: string[] = []
  for (const [file, entries] of found) {
    const allowed = allowlist.files[file] ?? []
    for (const [comparison, lines] of entries) {
      const entry = allowed.find((candidate) => candidate.comparison === comparison)
      const count = entry ? entry.count ?? 1 : 0
      if (lines.length > count) added.push(`${file}:${lines.join(',')}  ${comparison}  (${lines.length} found, ${count} allowed)`)
    }
  }
  for (const [file, allowed] of Object.entries(allowlist.files)) {
    for (const entry of allowed) {
      const count = entry.count ?? 1
      if (!entry.reason?.trim() || !Number.isInteger(count) || count < 1) malformed.push(`${file}  ${entry.comparison}`)
      if (allowed.filter((other) => other.comparison === entry.comparison).length > 1) malformed.push(`${file}  ${entry.comparison} (listed twice)`)
      const lines = found.get(file)?.get(entry.comparison) ?? []
      if (lines.length < count) stale.push(`${file}  ${entry.comparison}  (${count} allowed, ${lines.length} found)`)
    }
  }

  // One report for all three, so a change that moves a comparison shows both ends at once.
  const problems = [
    added.length ? `New literal agent-name comparisons:\n${added.join('\n')}\n\n${ADVICE}` : null,
    stale.length ? `Allowlisted comparisons no longer in the code: lower their count or remove them from ${ALLOWLIST_PATH}.\n${stale.join('\n')}` : null,
    malformed.length ? `Each allowlist entry needs a reason, a positive count and a single entry per comparison:\n${malformed.join('\n')}` : null,
  ].filter((problem) => problem !== null)
  assert.equal(problems.length, 0, problems.join('\n\n'))
})
