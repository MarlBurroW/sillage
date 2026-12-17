import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardianAssessmentEvent, type AutoReviewDenial } from '../src/agents/codex/guardian-denial.js'

const denial = (action: AutoReviewDenial['action']): AutoReviewDenial => ({
  threadId: 't', turnId: 'u', reviewId: 'r', targetItemId: null, decisionSource: 'agent',
  riskLevel: 'high', userAuthorization: 'unknown', rationale: null, startedAtMs: 1, action,
})
const actionOf = (action: AutoReviewDenial['action']) => (guardianAssessmentEvent(denial(action)) as { action: unknown }).action

// Every shape below was accepted by `thread/approveGuardianDeniedAction` on codex-cli 0.178.0.
test('action keys and enum values go to snake_case, paths and commands stay as they are', () => {
  assert.deepEqual(actionOf({ type: 'execve', source: 'unifiedExec', program: '/bin/rm', argv: ['rm', '-rf', '/x'], cwd: '/w' }),
    { type: 'execve', source: 'unified_exec', program: '/bin/rm', argv: ['rm', '-rf', '/x'], cwd: '/w' })
  assert.deepEqual(actionOf({ type: 'networkAccess', target: 'example.com:22', host: 'example.com', protocol: 'socks5Tcp', port: 22 }),
    { type: 'network_access', target: 'example.com:22', host: 'example.com', protocol: 'socks5_tcp', port: 22 })
  assert.deepEqual(actionOf({ type: 'mcpToolCall', server: 's', toolName: 'doIt', connectorId: null, connectorName: null, toolTitle: null }),
    { type: 'mcp_tool_call', server: 's', tool_name: 'doIt', connector_id: null, connector_name: null, tool_title: null })
})

test('stdin to a process names its folder as a file URI', () => {
  assert.deepEqual(actionOf({ type: 'writeStdin', approvalId: 'a', processId: 'p', stdin: 'y\n', cwd: '/w/a b' }),
    { type: 'write_stdin', approval_id: 'a', process_id: 'p', stdin: 'y\n', cwd: 'file:///w/a%20b' })
})

test('file permissions keep either the canonical entries or the legacy roots, never both', () => {
  const entries = [{ path: { type: 'glob_pattern' as const, pattern: '**/*.log' }, access: 'read' as const }]
  assert.deepEqual(actionOf({ type: 'requestPermissions', reason: 'r', permissions: { network: { enabled: true },
    fileSystem: { read: null, write: ['/w/out'], globScanMaxDepth: 2, entries } } }),
  { type: 'request_permissions', reason: 'r', permissions: { network: { enabled: true },
    file_system: { entries: [{ path: { type: 'glob_pattern', pattern: '**/*.log' }, access: 'read' }], glob_scan_max_depth: 2 } } })
  assert.deepEqual(actionOf({ type: 'requestPermissions', reason: null, permissions: { network: null,
    fileSystem: { read: null, write: ['/w/out'], entries: [] } } }),
  { type: 'request_permissions', reason: null, permissions: { network: null, file_system: { read: null, write: ['/w/out'] } } })
})
