import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { ADVISOR_TOOL, CANONICAL_TOOLS } from '@sillage/protocol'
import type { ThreadItem } from '@sillage/codex-bindings/v2'
import { describeAntigravityTool, KIND_NAMES as ANTIGRAVITY_KINDS, NAMES as ANTIGRAVITY_TOOLS } from '../src/agents/antigravity/tools.js'
import { assistantPart } from '../src/agents/claude/translate.js'
import { completedItem, startedItem } from '../src/agents/codex/item-events.js'
import { describeCopilotTool } from '../src/agents/copilot/tools.js'
import { BUILTIN as GROK_TOOLS, describeTool as grokTool } from '../src/agents/grok/tools.js'
import { BUILTIN as OPENCODE_TOOLS, describeTool as opencodeTool } from '../src/agents/opencode/tools.js'
import { BUILTIN as OPENCODE2_TOOLS, describeTool as opencode2Tool } from '../src/agents/opencode/v2/tools.js'

/**
 * Card 310: `CANONICAL_TOOLS` called itself normative while adapters journaled `ApplyPatch`, `LS`,
 * `Skill`, `ToolSearch` or `ViewImage`, none of them listed, and the web keyed its views on them.
 * A journaled name is canonical, the advisor, an MCP call, or the CLI's own name passed through:
 * an adapter that translates a tool never lands outside the list.
 */

const canonical: ReadonlySet<string> = new Set(CANONICAL_TOOLS)

/** For names an adapter chose: only the list will do. */
function assertCanonical(adapter: string, native: string, name: string): void {
  assert.ok(canonical.has(name), `${adapter} journals ${native} as ${name}, missing from CANONICAL_TOOLS`)
}

/** For any journaled name: the list, the advisor, an MCP `server/tool`, or the CLI's own name. */
function assertJournalName(adapter: string, native: string, name: string): void {
  const allowed = canonical.has(name) || name === ADVISOR_TOOL || /^[^/]+\/./.test(name) || name === native
  assert.ok(allowed, `${adapter} journals ${native} as ${name}: neither canonical, an MCP call, nor the CLI's own name`)
}

const copilotNative = (name: string) => ({ name, mcpServer: null, mcpTool: null })

test('every translation table maps its native tools to canonical names', () => {
  for (const native of Object.keys(GROK_TOOLS)) assertCanonical('Grok', native, grokTool(native, {}).name)
  for (const native of Object.keys(OPENCODE_TOOLS)) assertCanonical('OpenCode', native, opencodeTool(native, {}, []).name)
  for (const native of Object.keys(OPENCODE2_TOOLS)) assertCanonical('OpenCode 2', native, opencode2Tool(native, {}, []).name)
  // Antigravity names its tool in the ACP title, as recorded: `Running view_file`, `Run view_file?`.
  for (const native of Object.keys(ANTIGRAVITY_TOOLS)) {
    for (const title of [native, `Running ${native}`, `Run ${native}?`]) {
      assertCanonical('Antigravity', title, describeAntigravityTool({ title, rawInput: {} }).name)
    }
  }
  for (const kind of Object.keys(ANTIGRAVITY_KINDS)) {
    assertCanonical('Antigravity', kind, describeAntigravityTool({ title: 'npm test', kind, rawInput: {} }).name)
  }
})

test('Copilot journals the tools it translates under canonical names, named or inferred', () => {
  // Every name its switch translates, as `assistant.message.toolRequests` gives them.
  for (const native of ['bash', 'view', 'create', 'edit', 'apply_patch', 'grep', 'glob', 'web_fetch', 'task', 'skill']) {
    assertCanonical('Copilot', native, describeCopilotTool({ kind: 'other', title: 'Working', rawInput: {} }, copilotNative(native)).name)
  }
  // Frames replayed by `session/load` come unnamed (copilot-agent.mjs): their shape says the tool.
  const replayed = [
    { title: 'ls', kind: 'execute', rawInput: { command: 'ls', description: 'List files' } },
    { title: 'Read the note', kind: 'other', rawInput: { name: 'scout', description: 'Read the note', agent_type: 'explore', mode: 'sync', prompt: 'Read it.' } },
    { title: 'Viewing /p/note.txt', kind: 'read', rawInput: { path: '/p/note.txt' } },
    { title: 'Creating /p/new.txt', kind: 'edit', rawInput: { path: '/p/new.txt', file_text: 'x' } },
    { title: 'Editing /p/a.txt', kind: 'edit', rawInput: { path: '/p/a.txt', old_str: 'a', new_str: 'b' } },
    { title: 'apply_patch', kind: 'edit', rawInput: '*** Begin Patch\n*** Update File: /p/a.txt\n@@\n-a\n+b\n*** End Patch\n' },
    { title: "Searching for 'bye'", kind: 'read', rawInput: { pattern: 'bye', paths: '/p', output_mode: 'content' } },
    { title: 'Finding files matching *.txt', kind: 'read', rawInput: { pattern: '*.txt', paths: '/p' } },
    { title: 'Fetching https://example.com', kind: 'fetch', rawInput: { url: 'https://example.com' } },
    { title: 'Loading a skill', kind: 'other', rawInput: { skill: 'pdf' } },
  ]
  for (const frame of replayed) assertCanonical('Copilot', frame.title, describeCopilotTool(frame).name)
})

test('Codex names each kind of item canonically, and refinements stay canonical', () => {
  const items = [
    { type: 'commandExecution', id: 'shell', command: 'ls', cwd: '/p', status: 'completed', aggregatedOutput: '' },
    { type: 'fileChange', id: 'edit', status: 'completed', changes: [] },
    { type: 'webSearch', id: 'search', query: 'codex', action: { type: 'search', query: 'codex' }, results: null },
    { type: 'webSearch', id: 'page', query: '', action: { type: 'openPage', url: 'https://example.com' }, results: null },
    { type: 'imageView', id: 'view', path: '/p/missing.png' },
    { type: 'imageGeneration', id: 'image', status: 'failed', revisedPrompt: 'a cat', failure: 'blocked', savedPath: null },
    { type: 'sleep', id: 'sleep', durationMs: 1000 },
  ] as unknown as ThreadItem[]
  for (const item of items) {
    const names = journaledNames([...startedItem(item, null), ...completedItem(item, '/p', 1, null)])
    assert.ok(names.length > 0, `${item.type} journals a call`)
    for (const name of names) assertCanonical('Codex', item.type, name)
  }
})

test('Claude Code’s names the web reads are listed; other names are the advisor, MCP calls or the CLI’s own', () => {
  // Claude Code's names pass through untouched, so a pass-through check alone could never fail:
  // the ones the web keys its views and summaries on must be in the list.
  const claude = (native: string) => {
    const part = assistantPart({ type: 'tool_use', id: 'call', name: native, input: {} })
    return part?.kind === 'tool' ? part.name : ''
  }
  for (const native of ['Read', 'NotebookEdit', 'Skill', 'ToolSearch', 'TaskCreate', 'TaskGet', 'TaskUpdate', 'TaskStop', 'TaskOutput', 'Workflow', 'ReadMcpResource', 'ReadMcpResourceDir', 'ExitPlanMode']) {
    assertCanonical('Claude Code', native, claude(native))
  }
  for (const native of ['AskUserQuestion', 'mcp__sillage__read_card']) assertJournalName('Claude Code', native, claude(native))
  const advisor = assistantPart({ type: 'server_tool_use', id: 'advice', name: 'advisor', input: {} })
  assert.equal(advisor?.kind === 'advisor_call' ? advisor.name : null, ADVISOR_TOOL)

  // Every other adapter journals MCP calls as `server/tool`.
  const mcp = [
    ['Grok', grokTool('use_tool', { tool_name: 'sillage__read_card', tool_input: {} }).name],
    ['OpenCode', opencodeTool('sillage_read_card', {}, ['sillage']).name],
    ['OpenCode 2', opencode2Tool('sillage_read_card', {}, ['sillage']).name],
    ['Antigravity', describeAntigravityTool({ title: 'sillage_read_card', rawInput: {}, _meta: { mcp: { server: 'sillage', tool: 'read_card' } } }).name],
    ['Copilot', describeCopilotTool({ kind: 'other', title: 'sillage-read_card', rawInput: {} }, { name: 'sillage-read_card', mcpServer: 'sillage', mcpTool: 'read_card' }).name],
    ['Codex', journaledNames(startedItem({ type: 'mcpToolCall', id: 'mcp', server: 'sillage', tool: 'read_card', arguments: {} } as unknown as ThreadItem, null))[0]],
  ] as const
  for (const [adapter, name] of mcp) assert.equal(name, 'sillage/read_card', adapter)

  // Tools without an equivalent keep the name the CLI gave them.
  assertJournalName('Grok', 'run_notebook', grokTool('run_notebook', {}).name)
  assertJournalName('OpenCode', 'lsp_diagnostics', opencodeTool('lsp_diagnostics', {}, ['sillage']).name)
  assertJournalName('OpenCode 2', 'lsp_diagnostics', opencode2Tool('lsp_diagnostics', {}, ['sillage']).name)
  assertJournalName('Antigravity', 'browser_subagent', describeAntigravityTool({ title: 'Running browser_subagent', rawInput: {} }).name)
  for (const native of ['sql', 'read_bash', 'ask_user']) {
    assertJournalName('Copilot', native, describeCopilotTool({ kind: 'other', title: 'Working', rawInput: {} }, copilotNative(native)).name)
  }
  // Codex's dynamic tools keep their own name, namespaced or not, and are marked native.
  for (const namespace of ['functions', null]) {
    const item = { type: 'dynamicToolCall', id: 'dynamic', namespace, tool: 'exec', arguments: {} } as unknown as ThreadItem
    assertJournalName('Codex', 'exec', journaledNames(startedItem(item, null))[0]!)
  }
})

const agents = fileURLToPath(new URL('../src/agents/', import.meta.url))

// Runners also write names of their own straight into events (Codex's approval reviewer, a
// sub-agent rebuilt from a notification, a refused read), out of reach of the tables above and of
// their types: every literal one must be canonical, every templated one a `server/tool` or namespace.
test('names the adapters write literally into tool events are canonical', async () => {
  const offenders: string[] = []
  let checked = 0
  for (const file of await sources(agents)) {
    const where = relative(agents, file).split('\\').join('/')
    for (const { line, name, templated } of literalEventNames(file, await readFile(file, 'utf8'))) {
      checked += 1
      const allowed = templated ? name.includes('/') : canonical.has(name)
      if (!allowed) offenders.push(`${where}:${line} journals ${templated ? `\`${name}\`` : name}`)
    }
  }
  assert.ok(checked > 0, 'the scan finds the names runners write')
  assert.deepEqual(offenders, [], 'a tool event names a tool outside CANONICAL_TOOLS')
})

async function sources(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return Promise.resolve(/\.(ts|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [])
  }))
  return nested.flat()
}

/**
 * `name` of every `{ type: 'tool.started' | 'tool.input_updated', name: … }` literal whose value
 * is written out: a string (through `satisfies`, parentheses and both branches of a condition) or
 * a template, kept with its placeholders as `…`. Names computed elsewhere are the runtime tests'.
 */
function literalEventNames(file: string, text: string): { line: number; name: string; templated: boolean }[] {
  const found: { line: number; name: string; templated: boolean }[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const property = (node: ts.ObjectLiteralExpression, key: string) => node.properties.find((entry): entry is ts.PropertyAssignment =>
    ts.isPropertyAssignment(entry) && (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) && entry.name.text === key)
  const names = (node: ts.Expression): { name: string; templated: boolean }[] => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [{ name: node.text, templated: false }]
    if (ts.isTemplateExpression(node)) return [{ name: node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join(''), templated: true }]
    if (ts.isSatisfiesExpression(node) || ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return names(node.expression)
    if (ts.isConditionalExpression(node)) return [...names(node.whenTrue), ...names(node.whenFalse)]
    return []
  }
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const type = property(node, 'type')?.initializer
      const name = property(node, 'name')?.initializer
      if (type && ts.isStringLiteral(type) && (type.text === 'tool.started' || type.text === 'tool.input_updated') && name) {
        const { line } = source.getLineAndCharacterOfPosition(name.getStart())
        for (const entry of names(name)) found.push({ line: line + 1, ...entry })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function journaledNames(events: ReturnType<typeof startedItem>): string[] {
  return events.flatMap((event) => (event.type === 'tool.started' || event.type === 'tool.input_updated') && event.name ? [event.name] : [])
}
