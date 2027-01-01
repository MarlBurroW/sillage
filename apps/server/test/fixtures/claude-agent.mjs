import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

// Exercise the installed SDK's wire format without credentials or model requests.
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const trace = (message) => appendFileSync(process.env.CLAUDE_FIXTURE_TRACE, `${JSON.stringify(message)}\n`)
// Chunks the real CLI writes to stderr before its result (card 277), cut as the test chooses.
for (const chunk of JSON.parse(process.env.CLAUDE_FIXTURE_STDERR ?? '[]')) process.stderr.write(chunk)
trace({ type: 'launch', args: process.argv.slice(2), accountDialogDisabled: process.env.CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG, webSearchModel: process.env.CLAUDE_CODE_WEB_SEARCH_MODEL })
if (process.env.CLAUDE_FIXTURE_SLOW_EXIT) {
  trace({ type: 'pid', pid: process.pid })
  const drain = () => setTimeout(() => process.exit(0), 60)
  process.once('SIGTERM', drain)
  process.stdin.once('end', drain)
}
let startupSent = false
// Played for the runner contract: `then` once the open permission request is answered,
// `onInterrupt` once an interrupt is acknowledged (none: the CLI stays silent, as when nothing
// was running; `{delay, events}` ends the turn that long after the acknowledgement, as a CLI
// unwinding a command does), `later: {delay, events}` after a pause, and `exit` ends the process
// mid-turn with that code.
let afterPermission = null
let onInterrupt = null
const exit = (code) => process.stdout.write('', () => process.exit(code))
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  trace(message)
  if (message.type === 'control_request') {
    const invalid = message.request.subtype === 'apply_flag_settings' &&
      message.request.settings?.outputStyle === 'fixture-reject'
    // The CLI refuses ids that are not shell tasks of the session; any other id has written two lines.
    if (message.request.subtype === 'get_task_output') {
      send({ type: 'control_response', response: message.request.task_id === 'not-a-shell'
        ? { subtype: 'error', request_id: message.request_id, error: 'Not a shell task' }
        : { subtype: 'success', request_id: message.request_id,
            response: { output: 'tick 1\ntick 2\n', total_bytes: 9000, truncated: true } } })
      continue
    }
    // Like 2.1.346: progress first, then the answer; history pairs come back as `{question, response}`.
    if (message.request.subtype === 'side_question') {
      send({ type: 'system', subtype: 'control_request_progress', request_id: message.request_id, status: 'started', uuid: 'progress', session_id: 'session' })
      send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id,
        response: { response: `answer to ${message.request.question} after ${(message.request.history ?? []).length}`, synthetic: false } } })
      continue
    }
    // Like 2.1.332: initialize says whether launch servers were taken, set_permission_mode names
    // the mode in effect. Both stay absent unless a test asks, as with older CLIs.
    const extra = {}
    if (message.request.subtype === 'initialize' && process.env.CLAUDE_FIXTURE_MCP_APPLIED) {
      extra.mcp_servers_applied = process.env.CLAUDE_FIXTURE_MCP_APPLIED === 'true'
    }
    // Like 2.1.327+: settings sent at initialize are confirmed, or the SDK ends the session.
    if (message.request.subtype === 'initialize' && message.request.settings) extra.settings_applied = true
    if (message.request.subtype === 'set_permission_mode' && process.env.CLAUDE_FIXTURE_EFFECTIVE_MODE) {
      extra.mode = process.env.CLAUDE_FIXTURE_EFFECTIVE_MODE
    }
    // The CLI always counts the context after a result; without totals the runner would journal a
    // usage.updated the event schema refuses, which the runner contract checks.
    if (message.request.subtype === 'get_context_usage') {
      Object.assign(extra, { totalTokens: 1000, maxTokens: 200000, percentage: 0.5, isAutoCompactEnabled: false })
    }
    send({ type: 'control_response', response: invalid
      ? { subtype: 'error', request_id: message.request_id, error: 'Invalid flag settings' }
      : { subtype: 'success', request_id: message.request_id,
          response: { commands: [], models: [], agents: [], mcpServers: [], added: [], removed: [], errors: {}, ...extra } } })
    if (message.request.subtype === 'interrupt' && onInterrupt) {
      const { delay = 0, events } = Array.isArray(onInterrupt) ? { events: onInterrupt } : onInterrupt
      const play = () => { for (const event of events) send(event) }
      if (delay > 0) setTimeout(play, delay)
      else play()
      onInterrupt = null
    }
    if (message.request.subtype === 'mcp_status' && !startupSent) {
      startupSent = true
      for (const event of JSON.parse(process.env.CLAUDE_FIXTURE_IDLE_EVENTS ?? '[]')) send(event)
    }
  } else if (message.type === 'control_response' && afterPermission && message.response?.request_id === 'native-permission') {
    for (const event of afterPermission) send(event)
    afterPermission = null
  } else if (message.type === 'user') {
    const scenario = JSON.parse(message.message.content.find((block) => block.type === 'text').text)
    if (scenario.onInterrupt) onInterrupt = scenario.onInterrupt
    if (scenario.events) {
      for (const event of scenario.events) send(event)
      if (scenario.later) setTimeout(() => { for (const event of scenario.later.events) send(event) }, scenario.later.delay ?? 0)
      // With `then`, the permission is asked first: the process dies with it still waiting.
      if (scenario.exit !== undefined && !scenario.then) exit(scenario.exit)
      if (!scenario.then) continue
    }
    afterPermission = scenario.then ?? null
    send({ type: 'control_request', request_id: 'native-permission', request: {
      subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: scenario.toolUseId ?? 'tool', input: { command: 'mkdir example' },
      permission_suggestions: scenario.suggestions,
      suppress_always_allow_rule: scenario.suppressAlwaysAllowRule,
      decision_reason: scenario.decisionReason,
      title: 'Create example directory',
    } })
    if (scenario.exit !== undefined && scenario.then) exit(scenario.exit)
  }
}
