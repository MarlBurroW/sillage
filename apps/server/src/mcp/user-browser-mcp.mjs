/**
 * Browser tools of the user's own browser, for one conversation. A thin stdio MCP server: each
 * call goes to the daemon (`user-browser/tools.ts`), which drives the tab through the Sillage
 * extension. Outside the module graph, like `sillage-mcp.mjs`: the path prefix below must match
 * `USER_BROWSER_AGENT_PREFIX` in `packages/protocol/src/user-browser.ts`.
 *
 * Environment: SILLAGE_USER_BROWSER_URL (daemon base URL), SILLAGE_USER_BROWSER_CONVERSATION,
 * SILLAGE_USER_BROWSER_TOKEN (the conversation's token).
 */
import { readFileSync, statSync } from 'node:fs'
import { basename, extname, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const AGENT_PREFIX = '/api/user-browser/agent/'
const BASE = process.env.SILLAGE_USER_BROWSER_URL ?? ''
const CONVERSATION = process.env.SILLAGE_USER_BROWSER_CONVERSATION ?? ''
const TOKEN = process.env.SILLAGE_USER_BROWSER_TOKEN ?? ''
/** Inline uploads travel in one request; past this the user should share the file another way. */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

const INSTRUCTIONS = [
  'These tools act in the user\'s own browser, signed in to their real accounts.',
  'Work in tabs you open (hidden in their window, so they keep theirs); take one of the user\'s tabs only when they point you to it, and release it when done.',
  'With several browsers linked (named like "MacBook" or "PC"), browser_tabs list shows each; pass `browser` to new or take to pick one, otherwise the one the user turned on last is used.',
  'Read pages with browser_snapshot and pass its references as `target`. Ask the user before anything irreversible: sending, paying, deleting, publishing.',
].join(' ')

const target = { type: 'string', description: 'Exact element reference from the page snapshot, such as e12.' }
const element = { type: 'string', description: 'Human-readable description of the element, shown to the user.' }

const TOOLS = [
  {
    name: 'browser_navigate',
    description: 'Load a URL in your current tab of the user\'s browser; with no tab yet, opens a hidden one in their window. Returns the page snapshot.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'The URL to load.' } }, required: ['url'] },
  },
  {
    name: 'browser_navigate_back',
    description: 'Go back to the previous page in your current tab.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_snapshot',
    description: 'Read the current page as an accessibility snapshot. Elements carry references ([ref=e5]) to pass as `target` to the other tools. Prefer it to screenshots.',
    inputSchema: { type: 'object', properties: { depth: { type: 'number', description: 'Limit the depth of the tree, to survey a large page first.' } } },
  },
  {
    name: 'browser_click',
    description: 'Click an element. Returns the page snapshot after the click.',
    inputSchema: {
      type: 'object',
      properties: { element, target, doubleClick: { type: 'boolean', description: 'Double click.' }, button: { type: 'string', enum: ['left', 'right', 'middle'] } },
      required: ['target'],
    },
  },
  {
    name: 'browser_type',
    description: 'Replace the text of an editable element (input, textarea, rich editor).',
    inputSchema: {
      type: 'object',
      properties: { element, target, text: { type: 'string', description: 'Text to enter.' }, submit: { type: 'boolean', description: 'Press Enter afterwards; returns the new snapshot.' } },
      required: ['target', 'text'],
    },
  },
  {
    name: 'browser_select_option',
    description: 'Select options of a <select> by value or label.',
    inputSchema: { type: 'object', properties: { element, target, values: { type: 'array', items: { type: 'string' } } }, required: ['target', 'values'] },
  },
  {
    name: 'browser_hover',
    description: 'Hover an element, to reveal menus or tooltips.',
    inputSchema: { type: 'object', properties: { element, target }, required: ['target'] },
  },
  {
    name: 'browser_press_key',
    description: 'Press a key on the focused element: Enter, Tab, Escape, ArrowDown, a, Shift+Tab, Control+a…',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  },
  {
    name: 'browser_wait_for',
    description: 'Wait for a text to appear or disappear (30 s at most), or for a number of seconds.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, textGone: { type: 'string' }, time: { type: 'number', description: 'Seconds.' } } },
  },
  {
    name: 'browser_evaluate',
    description: 'Run a JavaScript function in the page, `() => …` or `(element) => …` with a target, and get its result. This disturbs the user: it goes through Chrome\'s debugger, so Chrome shows its debugging banner in every window of their browser until about a minute after your last call, and every page they have open changes height as the banner comes and goes (a video they are watching can jump to another one). Read pages with browser_snapshot, which gives their text, tables and links; use this tool only for what a snapshot cannot give.',
    inputSchema: { type: 'object', properties: { function: { type: 'string' }, element, target }, required: ['function'] },
  },
  {
    name: 'browser_take_screenshot',
    description: 'Image of the current tab, only while it is on the user\'s screen; read hidden tabs with browser_snapshot.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_file_upload',
    description: 'Put files from your workspace into a file input.',
    inputSchema: { type: 'object', properties: { element, target, paths: { type: 'array', items: { type: 'string' }, description: 'File paths, relative to your working directory or absolute.' } }, required: ['target', 'paths'] },
  },
  {
    name: 'browser_tabs',
    description: 'Your tabs in the user\'s browser and theirs: list them, open a new hidden one, select one of yours, take one of the user\'s (by tabId from the list), close one you opened, or release one you took.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'new', 'select', 'take', 'close', 'release'] },
        index: { type: 'number', description: 'Index in your tabs, for select, close and release (default: current).' },
        tabId: { type: 'number', description: 'The user\'s tab to take, from list.' },
        url: { type: 'string', description: 'URL for new.' },
        browser: { type: 'string', description: 'Name of the user\'s browser for new and take, as list shows it (default: the one they turned on last).' },
      },
      required: ['action'],
    },
  },
]

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json', '.zip': 'application/zip' }

/** Reads upload paths here, where the files are, and sends them inline. */
function filesFor(paths) {
  let total = 0
  return paths.map((path) => {
    const full = resolve(String(path))
    total += statSync(full).size
    if (total > MAX_UPLOAD_BYTES) throw new Error('Files too large for an inline upload (20 MB at most).')
    return { name: basename(full), mimeType: MIME[extname(full).toLowerCase()] ?? 'application/octet-stream', buffer: readFileSync(full).toString('base64') }
  })
}

async function call(name, args) {
  if (!BASE || !CONVERSATION || !TOKEN) return { content: [{ type: 'text', text: 'This server is missing its Sillage configuration.' }], isError: true }
  let payload = args ?? {}
  if (name === 'browser_file_upload') {
    try {
      payload = { ...payload, files: filesFor(Array.isArray(payload.paths) ? payload.paths : []) }
    } catch (err) {
      return { content: [{ type: 'text', text: `### Error\n${err.message}` }], isError: true }
    }
  }
  try {
    const response = await fetch(`${BASE}${AGENT_PREFIX}${encodeURIComponent(CONVERSATION)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ tool: name, args: payload }),
    })
    if (!response.ok) return { content: [{ type: 'text', text: `### Error\nSillage refused the call (HTTP ${response.status}).` }], isError: true }
    return await response.json()
  } catch (err) {
    return { content: [{ type: 'text', text: `### Error\nSillage is unreachable: ${err.message}` }], isError: true }
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
}

const lines = createInterface({ input: process.stdin })
lines.on('line', async (line) => {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    return
  }
  const { id, method, params } = request
  if (id === undefined) return
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sillage-user-browser', version: '1' }, instructions: INSTRUCTIONS } })
  } else if (method === 'tools/list') {
    send({ id, result: { tools: TOOLS } })
  } else if (method === 'tools/call') {
    send({ id, result: await call(params?.name, params?.arguments) })
  } else if (method === 'ping') {
    send({ id, result: {} })
  } else {
    send({ id, error: { code: -32601, message: `Unknown method ${method}` } })
  }
})
