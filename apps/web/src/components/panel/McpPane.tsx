import { PanelEmptyState } from './PanelEmptyState'
import { CircleAlert, KeyRound, Loader, PlugZap, RefreshCw } from 'lucide-react'
import type { AgentKind, McpServerStatus } from '@sillage/protocol'
import { useConversation } from '../../lib/conversations'
import { serversForProject, useMcpOAuth, useMcpServers, usesOAuth } from '../../lib/mcp'
import { useMcpReconnect } from '../../lib/mcp-reconnect'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { MCP_STATE_ICONS, MCP_STATE_LABELS, MCP_STATE_TONES } from '../mcp-server-state'
import { PanelPage } from '../phone/PanelPage'
import { Badge, Button, CutText, EmptyState, IconButton, StateTile, Tag, Tooltip } from '../ui'
import { ToolLine } from './ToolLine'

/**
 * CLI-reported MCP servers, not inferred configured ones: only this surface can reveal startup
 * failures otherwise indistinguishable from models choosing not to use tools. Include
 * CLI-configured servers marked by origin so users understand undeclared inventory.
 */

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
  const phone = usePhoneLayout()
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-line' })
  const { reconnect, pending, errorFor } = useMcpReconnect(conversationId, agent)
  const oauth = useMcpOAuth()
  const { data: conversation } = useConversation(conversationId)
  const registry = serversForProject(useMcpServers().data?.servers ?? [], conversation?.projectId ?? null)
  /** The registry entry behind a row the account can fix by signing in. */
  const signInTarget = (status: McpServerStatus) => status.state === 'needs-auth' && !status.external
    ? registry.find((server) => server.name === status.name && usesOAuth(server)) ?? null
    : null

  if (!phone) {
    return (
      <PanelPage title={t('panel.tab.mcp')}>
        {servers.length === 0 ? <StateTile icon={<PlugZap size={22} />} title={t('panel.mcp.empty.title')} text={t('panel.mcp.empty.description')} /> : (
          <div ref={list} className="tool-scroll tool-list">
            {servers.map((server) => {
              const refused = errorFor(server.name)
              const trying = pending(server.name)
              const warned = server.state === 'connected' && Boolean(server.toolsError)
              const state = trying ? t('panel.mcp.reconnecting') : t(MCP_STATE_LABELS[server.state])
              // The reason matters more than « En échec », which its icon says already.
              const reason = trying ? null : refused ?? server.error ?? (server.toolsError ? t('panel.mcp.toolsError', { error: server.toolsError }) : null)
              const target = signInTarget(server)
              return (
                <ToolLine key={server.name} data-mcp-server={server.name}
                  icon={<span className={warned ? 'text-caution' : MCP_STATE_TONES[server.state]}>{trying ? <Loader size={16} className="motion-safe:animate-spin" /> : warned ? <CircleAlert size={16} /> : MCP_STATE_ICONS[server.state]}</span>}
                  name={<><span className="truncate">{server.name}</span>{server.external ? <Tag>{t('panel.mcp.external')}</Tag> : null}</>}
                  detail={<>
                    <span>{state}</span>
                    {reason ? <CutText className={server.state === 'failed' || refused ? 'text-critical' : 'text-caution'} text={reason} /> : null}
                    {server.tools.length > 0 ? <Tooltip label={<span className="block max-w-80">{server.tools.join(', ')}</span>}><span className="tabular-nums">{t(server.tools.length > 1 ? 'panel.mcp.tools.many' : 'panel.mcp.tools.one', { count: server.tools.length })}</span></Tooltip> : null}
                  </>}
                  // One way out per line: the button that leads there says it.
                  ends={target ? <Button size="low" variant="secondary" busy={oauth.waitingFor === target.id} aria-label={t('composer.mcp.signIn', { name: target.name })} onClick={() => oauth.signIn(target.id)}>{t('panel.mcp.signIn')}</Button>
                    : reconnect && (server.state === 'failed' || trying) ? <Button size="low" variant="secondary" busy={trying} aria-label={`${t('panel.mcp.reconnect')} : ${server.name}`} onClick={() => reconnect(server.name)}>{t('panel.mcp.reconnect')}</Button> : null} />
              )
            })}
          </div>
        )}
      </PanelPage>
    )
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
        const trying = pending(server.name)
        const discoveryWarning = server.state === 'connected' && !!server.toolsError
        const detail =
          trying
            ? t('panel.mcp.reconnecting')
            : errorFor(server.name) ?? server.error ?? t(MCP_STATE_LABELS[server.state])
        return (
          <div
            key={server.name}
            className="flex items-center gap-2 rounded-md border border-line bg-surface-high px-2 py-1.5 phone:min-h-14 phone:rounded-[14px] phone:gap-3 phone:px-3.5"
          >
            {/* Discovery warnings override a connected server's otherwise healthy tone. */}
            <span className={`shrink-0 ${discoveryWarning ? 'text-caution' : MCP_STATE_TONES[server.state]}`}>
              {trying ? <Loader size={13} /> : discoveryWarning ? <CircleAlert size={13} /> : MCP_STATE_ICONS[server.state]}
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

            {reconnect && server.state === 'failed' ? (
              <IconButton
                label={t('panel.mcp.reconnect')}
                size="sm"
                className="-my-1 -mr-1"
                disabled={trying}
                onClick={() => reconnect(server.name)}
              >
                <RefreshCw size={13} className={trying ? 'animate-spin' : undefined} />
              </IconButton>
            ) : null}
          </div>
        )
      })}
    </div>
    </PanelPage>
  )
}
