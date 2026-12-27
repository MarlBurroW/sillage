import { PanelEmptyState } from './PanelEmptyState'
import { CircleAlert, CircleCheck, KeyRound, Loader, Plug, PlugZap, RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AgentKind, McpServerState, McpServerStatus } from '@sillage/protocol'
import { useAgentCapabilities } from '../../lib/agents'
import { reconnectMcpServer, useConversation } from '../../lib/conversations'
import { serversForProject, useMcpOAuth, useMcpServers, usesOAuth } from '../../lib/mcp'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { PanelPage } from '../phone/PanelPage'
import { Badge, EmptyState, IconButton } from '../ui'

/**
 * CLI-reported MCP servers, not inferred configured ones: only this surface can reveal startup
 * failures otherwise indistinguishable from models choosing not to use tools. Include
 * CLI-configured servers marked by origin so users understand undeclared inventory.
 */

const STATE_ICONS: Record<McpServerState, ReactNode> = {
  pending: <Loader size={13} />,
  configured: <Plug size={13} />,
  connected: <CircleCheck size={13} />,
  failed: <CircleAlert size={13} />,
  'needs-auth': <KeyRound size={13} />,
  disabled: <Plug size={13} />,
}

const STATE_LABELS: Record<McpServerState, MessageKey> = {
  pending: 'panel.mcp.state.pending',
  configured: 'panel.mcp.state.configured',
  connected: 'panel.mcp.state.connected',
  failed: 'panel.mcp.state.failed',
  'needs-auth': 'panel.mcp.state.needsAuth',
  disabled: 'panel.mcp.state.disabled',
}

/** Discovery warnings override a connected server's otherwise healthy tone. */
const STATE_TONES: Record<McpServerState, string> = {
  pending: 'text-ink-faint',
  configured: 'text-ink-faint',
  connected: 'text-accent',
  failed: 'text-critical',
  'needs-auth': 'text-caution',
  disabled: 'text-ink-faint',
}

export function McpPane({
  servers,
  conversationId,
  agent,
}: {
  servers: McpServerStatus[]
  conversationId?: string
  agent?: AgentKind
}) {
  const t = useTranslate()
  // Per-server attempt state; the outcome itself arrives through `mcp.updated`, which rewrites the
  // row, so only the pending attempt and a rejected request need local memory.
  const [attempts, setAttempts] = useState<Record<string, 'pending' | string>>({})
  // Only a runner that can retry one server mid-session gets a button; the others need a restart.
  const reconnectable = useAgentCapabilities(agent).mcpReconnect
  const canReconnect = conversationId !== undefined && reconnectable
  const oauth = useMcpOAuth()
  const { data: conversation } = useConversation(conversationId)
  const registry = serversForProject(useMcpServers().data?.servers ?? [], conversation?.projectId ?? null)
  /** The registry entry behind a row the account can fix by signing in. */
  const signInTarget = (status: McpServerStatus) => status.state === 'needs-auth' && !status.external
    ? registry.find((server) => server.name === status.name && usesOAuth(server)) ?? null
    : null

  const reconnect = (name: string) => {
    if (!conversationId) return
    setAttempts((prev) => ({ ...prev, [name]: 'pending' }))
    reconnectMcpServer(conversationId, name)
      .then(() => setAttempts(({ [name]: _done, ...rest }) => rest))
      .catch((err: unknown) => {
        setAttempts((prev) => ({ ...prev, [name]: err instanceof Error ? err.message : String(err) }))
      })
  }

  if (servers.length === 0) {
    return (
      <PanelPage title={t('panel.tab.mcp')}>
        <PanelEmptyState>
          <EmptyState
            icon={<PlugZap size={22} />}
            title={t('panel.mcp.empty.title')}
            description={t('panel.mcp.empty.description')}
          />
        </PanelEmptyState>
      </PanelPage>
    )
  }

  return (
    <PanelPage title={t('panel.tab.mcp')}>
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 phone:gap-2 phone:p-3">
      {servers.map((server) => {
        const attempt = attempts[server.name]
        const discoveryWarning = server.state === 'connected' && !!server.toolsError
        const detail =
          attempt === 'pending'
            ? t('panel.mcp.reconnecting')
            : attempt ?? server.error ?? t(STATE_LABELS[server.state])
        return (
          <div
            key={server.name}
            className="flex items-center gap-2 rounded-md border border-line bg-surface-high px-2 py-1.5 phone:min-h-14 phone:rounded-[14px] phone:gap-3 phone:px-3.5"
          >
            <span className={`shrink-0 ${discoveryWarning ? 'text-caution' : STATE_TONES[server.state]}`}>
              {attempt === 'pending' ? <Loader size={13} /> : discoveryWarning ? <CircleAlert size={13} /> : STATE_ICONS[server.state]}
            </span>

            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-ink phone:type-16">{server.name}</span>
              <span className="block truncate text-[0.6875rem] text-ink-faint phone:type-13" title={detail}>
                {/* Errors replace status: the reason matters more than Failed already conveyed by icons. */}
                {detail}
              </span>
              {server.toolsError ? (
                <span className="block wrap-anywhere text-[0.6875rem] text-caution">
                  {t('panel.mcp.toolsError', { error: server.toolsError })}
                </span>
              ) : null}
            </span>

            {server.external ? (
              <Badge>{t('panel.mcp.external')}</Badge>
            ) : null}

            {server.tools.length > 0 ? (
              <span className="shrink-0 text-[0.6875rem] tabular-nums text-ink-faint">
                {t(server.tools.length > 1 ? 'panel.mcp.tools.many' : 'panel.mcp.tools.one', {
                  count: server.tools.length,
                })}
              </span>
            ) : null}

            {(() => {
              const target = signInTarget(server)
              return target ? (
                <IconButton
                  label={t('composer.mcp.signIn', { name: target.name })}
                  size="sm"
                  className="-my-1 -mr-1"
                  disabled={oauth.waitingFor === target.id}
                  onClick={() => oauth.signIn(target.id)}
                >
                  <KeyRound size={13} />
                </IconButton>
              ) : null
            })()}

            {canReconnect && server.state === 'failed' ? (
              <IconButton
                label={t('panel.mcp.reconnect')}
                size="sm"
                className="-my-1 -mr-1"
                disabled={attempt === 'pending'}
                onClick={() => reconnect(server.name)}
              >
                <RefreshCw size={13} className={attempt === 'pending' ? 'animate-spin' : undefined} />
              </IconButton>
            ) : null}
          </div>
        )
      })}
    </div>
    </PanelPage>
  )
}
