import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * A Claude CLI for checks that let a turn run: scheduled runs, benchmarks. It speaks enough of the
 * SDK's stream-json for turns that end well, and answers « OK ». Asked for an index.html, it writes
 * that page around the last word in capitals it was given, as the benchmark's prompt asks.
 *
 * Asked for something FLAGGED, its model refuses and Opus 5 takes the session over, as on 2.1.355.
 *
 *   const cli = await fakeClaude(data)
 *   await writeFile(config, cli.config)        // the other CLIs are off
 *   const env = { ...process.env, ...cli.env } // for the server under test
 *
 * Without it such a check finds the machine's own CLI, and spends real turns on its owner's
 * account. `env` moves HOME too: whatever the server starts then finds no sign-in at all.
 */
const FAKE = `#!${process.execPath}
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.358 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'api-key' })); process.exit(0) }
const model = 'claude-opus-5-6'
let current = model
const models = [{ value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.6', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] }]
const at = args.findIndex((arg) => arg === '--resume' || arg === '--session-id')
const session = at === -1 ? randomUUID() : args[at + 1]
const usage = { input_tokens: 1200, output_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
const base = () => ({ parent_tool_use_id: null, session_id: session, uuid: randomUUID() })
const say = (...content) => send({ type: 'assistant', ...base(), message: { id: 'msg_' + randomUUID(), model: current, role: 'assistant', content, usage } })
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    const { subtype } = message.request
    if (subtype === 'set_model') current = /^claude-/.test(message.request.model ?? '') ? message.request.model : model
    // What initialize carries is confirmed, or the SDK ends the session.
    const extra = subtype === 'initialize' ? { settings_applied: true, mcp_servers_applied: true }
      : subtype === 'get_context_usage' ? { totalTokens: 1240, maxTokens: 200000, percentage: 0.6 } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { commands: [], models, agents: [], mcpServers: [], added: [], removed: [], errors: {}, ...extra } } })
  } else if (message.type === 'user') {
    const content = message.message.content
    const asked = typeof content === 'string' ? content : content.map((block) => block.text ?? block.source?.data ?? '').join('\\n')
    const started = Date.now()
    send({ type: 'system', subtype: 'init', uuid: randomUUID(), session_id: session, permissionMode: 'default', cwd: process.cwd(), tools: ['Write'], model: current, mcp_servers: [], slash_commands: [] })
    if (asked.includes('FLAGGED') && current === model) {
      current = 'claude-opus-5'
      send({ type: 'system', subtype: 'model_refusal_fallback', uuid: randomUUID(), session_id: session, trigger: 'refusal', direction: 'retry', scope: 'session', original_model: model, fallback_model: current, request_id: null, api_refusal_category: 'bio', content: 'Switched to Opus 5.' })
    }
    // Long enough for a check to see the run under way.
    await delay(2500)
    let answer = 'OK'
    if (asked.includes('index.html')) {
      answer = 'HIBOU'
      const file_path = join(process.cwd(), 'index.html'), text = '<h1>' + answer + '</h1>', id = 'toolu_' + randomUUID()
      say({ type: 'tool_use', id, name: 'Write', input: { file_path, content: text } })
      writeFileSync(file_path, text)
      send({ type: 'user', ...base(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'File created', is_error: false }] } })
    }
    say({ type: 'text', text: answer })
    send({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: session, uuid: randomUUID(), total_cost_usd: 0, num_turns: 1, duration_ms: Date.now() - started, usage })
  }
}
`

export async function fakeClaude(folder) {
  const binary = join(folder, 'fake-claude')
  const home = join(folder, 'home')
  await mkdir(home, { recursive: true })
  await writeFile(binary, FAKE)
  await chmod(binary, 0o755)
  return {
    config: `[agents.claude]\nbinary = ${JSON.stringify(binary)}\n`
      + ['codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''),
    env: {
      HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_CACHE_HOME: join(home, '.cache'), XDG_STATE_HOME: join(home, '.local/state'),
      CLAUDE_CONFIG_DIR: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined, ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined, SILLAGE_INSTALL_DIR: undefined, SILLAGE_UPDATE_CHANNEL: undefined,
    },
  }
}
