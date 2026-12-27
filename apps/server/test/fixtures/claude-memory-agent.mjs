import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// A Claude CLI for the session memory check: no credentials, no model. FILL-MEMORY starts a
// command that takes memory until something stops it, START-SERVER leaves a small server running, WORK-FOREVER never ends its
// turn, ASK-PERMISSION waits for a command to be allowed; anything else answers with its own PID, which says whether the CLI is still the same process.
if (process.argv.includes('--version')) {
  console.log('2.1.337 (Claude Code)')
  process.exit(0)
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const sessionId = '5f0e7c52-0000-4000-8000-00000000f1fb'
const usage = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const model = 'claude-opus-5-5'

/** Up to 4 GB, 64 MB at a time: far past the limit the check sets, never the machine's worth. */
const fill = () => new Promise((resolve) => {
  spawn(process.execPath, ['-e', 'const held = []; const more = () => { held.push(Buffer.alloc(64 * 1024 * 1024, 1)); if (held.length < 64) setTimeout(more, 20) }; more()'], { stdio: 'ignore' })
    .once('exit', (code, signal) => resolve(`The test ended: ${signal ?? code}.`))
})
const serve = () => new Promise((resolve) => {
  const child = spawn(process.execPath, ['-e', "require('node:http').createServer((_, response) => response.end('ok')).listen(0, '127.0.0.1', function () { console.log(this.address().port) })"], { stdio: ['ignore', 'pipe', 'ignore'], detached: true })
  child.unref()
  child.stdout.once('data', (port) => resolve(`Serving ${child.pid} ${String(port).trim()}`))
})

const forever = () => new Promise(() => {})
/** Requests the person has not answered yet, by id. */
const asked = new Map()
const permission = () => new Promise((resolve) => {
  const id = crypto.randomUUID()
  asked.set(id, () => resolve('Answered.'))
  send({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: `toolu_${id}`, input: { command: 'mkdir example' } } })
})

async function answer(prompt) {
  send({ type: 'system', subtype: 'init', uuid: crypto.randomUUID(), session_id: sessionId, permissionMode: 'default', cwd: process.cwd(), tools: ['Bash'], model, mcp_servers: [], slash_commands: [], apiKeySource: 'none', output_style: 'default', skills: [], plugins: [] })
  const text = prompt.includes('FILL-MEMORY') ? await fill() : prompt.includes('START-SERVER') ? await serve() : prompt.includes('WORK-FOREVER') ? await forever() : prompt.includes('ASK-PERMISSION') ? await permission() : `Still here ${process.pid}`
  send({ type: 'assistant', session_id: sessionId, parent_tool_use_id: null, uuid: crypto.randomUUID(),
    message: { id: `msg_${crypto.randomUUID()}`, type: 'message', role: 'assistant', model, content: [{ type: 'text', text }], usage } })
  send({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId, uuid: crypto.randomUUID(), total_cost_usd: 0, num_turns: 1, duration_ms: 1, duration_api_ms: 1, usage, modelUsage: {}, permission_denials: [] })
}

let work = Promise.resolve()
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    // Like 2.1.327+: settings sent at initialize are confirmed, or the server ends the session.
    const settings = message.request.subtype === 'initialize' && message.request.settings ? { settings_applied: true } : {}
    // Counted after each result; without totals the runner journals a usage event the schema refuses.
    const context = message.request.subtype === 'get_context_usage' ? { totalTokens: 1000, maxTokens: 200000, percentage: 0.5, isAutoCompactEnabled: false } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id,
      response: { commands: [], models: [], agents: [], mcpServers: [], added: [], removed: [], errors: {}, mcp_servers_applied: true, ...settings, ...context } } })
  } else if (message.type === 'control_response') {
    asked.get(message.response?.request_id)?.()
  } else if (message.type === 'user') {
    const { content } = message.message
    const text = typeof content === 'string' ? content : content.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
    work = work.then(() => answer(text))
  }
}
