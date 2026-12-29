import { CircleAlert, CircleCheck, KeyRound, Loader, Plug } from 'lucide-react'
import type { ReactNode } from 'react'
import type { McpServerState } from '@sillage/protocol'
import type { MessageKey } from '../lib/i18n'

/** An MCP server's state, drawn alike in the side panel and under the composer. */
export const MCP_STATE_ICONS: Record<McpServerState, ReactNode> = {
  pending: <Loader size={13} className="roomy:size-3.5" />,
  configured: <Plug size={13} className="roomy:size-3.5" />,
  connected: <CircleCheck size={13} className="roomy:size-3.5" />,
  failed: <CircleAlert size={13} className="roomy:size-3.5" />,
  'needs-auth': <KeyRound size={13} className="roomy:size-3.5" />,
  disabled: <Plug size={13} className="roomy:size-3.5" />,
}

export const MCP_STATE_LABELS: Record<McpServerState, MessageKey> = {
  pending: 'panel.mcp.state.pending',
  configured: 'panel.mcp.state.configured',
  connected: 'panel.mcp.state.connected',
  failed: 'panel.mcp.state.failed',
  'needs-auth': 'panel.mcp.state.needsAuth',
  disabled: 'panel.mcp.state.disabled',
}

export const MCP_STATE_TONES: Record<McpServerState, string> = {
  pending: 'text-ink-faint',
  configured: 'text-ink-faint',
  connected: 'text-accent',
  failed: 'text-critical',
  'needs-auth': 'text-caution',
  disabled: 'text-ink-faint',
}
