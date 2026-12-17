#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

// A Claude CLI for the voice UI check: no credentials, no model. It answers in streamed
// sentences, asks for a permission when it hears « supprime », and records what it was told.
if (process.argv.includes('--version')) {
  console.log('2.1.337 (Claude Code)')
  process.exit(0)
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const trace = (message) => { if (process.env.CLAUDE_FIXTURE_TRACE) appendFileSync(process.env.CLAUDE_FIXTURE_TRACE, `${JSON.stringify(message)}\n`) }
const sessionId = '5f0e7c52-0000-4000-8000-00000000f1fa'
const usage = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
let turns = 0
let decided = null
let interrupted = false

async function say(text) {
  const id = `msg_${++turns}`
  const event = (body) => send({ type: 'stream_event', session_id: sessionId, parent_tool_use_id: null, uuid: crypto.randomUUID(), event: body })
  event({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], usage } })
  event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  for (const word of text.match(/\S+\s*/g)) {
    if (interrupted) break
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } })
    await delay(45)
  }
  event({ type: 'content_block_stop', index: 0 })
  send({ type: 'assistant', session_id: sessionId, parent_tool_use_id: null, uuid: crypto.randomUUID(),
    message: { id, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage } })
  event({ type: 'message_stop' })
}

async function answer(text) {
  interrupted = false
  send({ type: 'system', subtype: 'init', uuid: crypto.randomUUID(), session_id: sessionId, permissionMode: 'default', cwd: process.cwd(), tools: ['Bash'], model: 'claude-opus-5-5', mcp_servers: [], slash_commands: [], apiKeySource: 'none', output_style: 'default', skills: [], plugins: [] })
  if (/supprime/i.test(text)) {
    await say('Je peux vider le dossier des anciennes captures.')
    const decision = new Promise((resolve) => { decided = resolve })
    send({ type: 'control_request', request_id: `permission-${turns}`, request: {
      subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: `tool-${turns}`, input: { command: 'rm -r captures' }, title: 'Claude veut supprimer le dossier captures',
    } })
    await say(await decision ? "C'est fait, le dossier est vide." : "D'accord, je ne touche à rien.")
  } else {
    await say('Je regarde comment la page est construite.')
    await delay(Number(process.env.CLAUDE_FIXTURE_WORK_MS ?? 1500))
    await say("C'est en place : le bouton de partage est à droite du titre. Il copie le lien et affiche une confirmation. Les tests passent.\n\nTu veux que je l'ajoute aussi sur mobile ?")
  }
  send({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId, uuid: crypto.randomUUID(), total_cost_usd: 0, num_turns: 1, duration_ms: 1, duration_api_ms: 1, usage, modelUsage: {}, permission_denials: [] })
}

let work = Promise.resolve()
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  trace(message)
  if (message.type === 'control_request') {
    if (message.request.subtype === 'interrupt') interrupted = true
    // Like 2.1.327+: settings sent at initialize are confirmed, or the server ends the session.
    const settings = message.request.subtype === 'initialize' && message.request.settings ? { settings_applied: true } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id,
      response: { commands: [], models: [], agents: [], mcpServers: [], added: [], removed: [], errors: {}, mcp_servers_applied: true, ...settings } } })
  } else if (message.type === 'control_response') {
    decided?.(message.response?.response?.behavior === 'allow')
  } else if (message.type === 'user') {
    const { content } = message.message
    const text = typeof content === 'string' ? content : content.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
    work = work.then(() => answer(text))
  }
}
