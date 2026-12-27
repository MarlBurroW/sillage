import { Plug, Plus } from 'lucide-react'
import { useState } from 'react'
import { Banner, EmptyState } from '../components/ui'
import { HeaderAction, SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'
import { CreateMcpServerDialog, McpServerRow } from '../components/mcp/McpServerRow'
import { useTranslate } from '../lib/i18n'
import { useMcpServers } from '../lib/mcp'
import { useCurrentUser } from '../lib/session'

/**
 * Global MCP servers, written by administrators. A project's servers are managed on its own page
 * by its owner, like skills: the settings hold only what concerns every project.
 */
export function McpSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data } = useMcpServers()
  const servers = (data?.servers ?? []).filter((server) => server.projectId === null)
  const [adding, setAdding] = useState(false)

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('mcp.section.title')}
        description={t('mcp.section.description')}
        /*
         * How servers reach the CLIs; why a global server is not simply on everywhere, unlike a
         * global skill, and where the project ones went; and the other meaning of MCP, the server
         * Sillage exposes under “API and MCP”, so nobody searches here for external connections.
         */
        hint={<>
          <p>{t('mcp.banner')}</p>
          <p className="mt-2">{t('mcp.activation')}</p>
          <p className="mt-2">{t('mcp.ownServer')} <strong>{t('mcp.ownServer.link')}</strong></p>
        </>}
        action={isAdmin ? <HeaderAction icon={<Plus size={15} />} label={t('mcp.create.open')} onClick={() => setAdding(true)} /> : null}
      />

      {isAdmin ? null : <Banner>{t('mcp.readonly')}</Banner>}

      {servers.length === 0 ? (
        <EmptyState icon={<Plug size={22} />} title={t('mcp.empty.title')} description={t('mcp.empty.description')} />
      ) : (
        <SettingsGroup title={t('mcp.existing.title')} count={servers.length}>
          {servers.map((server) => <McpServerRow key={server.id} server={server} canEdit={isAdmin} />)}
        </SettingsGroup>
      )}

      {adding ? <CreateMcpServerDialog projectId={null} onClose={() => setAdding(false)} /> : null}
    </div>
  )
}
