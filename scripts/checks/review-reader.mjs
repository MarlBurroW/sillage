import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const server = join(import.meta.dirname, '../../apps/server/src/mcp/sillage-mcp.mjs')

/**
 * What a guided review's reader does, without a model: one call to its own MCP server, settled by
 * the running daemon. `env` is the daemon's, `data` its data directory.
 */
export function readerTool({ env, data, projectId }) {
  return async (writerId, name, args) => {
    const child = spawn(process.execPath, [server], {
      env: { ...env, SILLAGE_MCP_DB: join(data, 'sillage.db'), SILLAGE_MCP_PROJECT: projectId, SILLAGE_MCP_CONVERSATION: writerId, SILLAGE_MCP_REVIEW: '1' },
    })
    let out = ''
    let diagnostics = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { diagnostics += chunk })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`)
    for (let i = 0; i < 120 && !out.includes('\n'); i++) await delay(100)
    child.kill()
    assert.ok(out.includes('\n'), `Timed out waiting for ${name}: ${diagnostics}`)
    const { result, error } = JSON.parse(out)
    assert.ok(result && !result.isError, JSON.stringify(result ?? error))
    return result.content[0].text
  }
}
