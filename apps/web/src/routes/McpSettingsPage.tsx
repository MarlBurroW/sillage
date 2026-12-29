import { Lock, Plug, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Banner, Button, EmptyState, ListCard, PageNotice, PageState } from '../components/ui'
import { HeaderAction, SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'
import { CreateMcpServerDialog, McpServerRow } from '../components/mcp/McpServerRow'
import { useAwaitedCount } from '../lib/awaited-count'
import { useTranslate } from '../lib/i18n'
import { useMcpServers } from '../lib/mcp'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Global MCP servers, written by administrators. A project's servers are managed on its own page
 * by its owner, like skills: the settings hold only what concerns every project.
 */
export function McpSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const phone = usePhoneLayout()
  const query = useMcpServers()
  const { data } = query
  const servers = (data?.servers ?? []).filter((server) => server.projectId === null)
  const count = useAwaitedCount('mcp', data && servers.length)
  const [adding, setAdding] = useState(false)

  if (!phone) return (
    <>
      <SettingsHeader title={t('mcp.section.title')} description={t('mcp.section.description')} count={count}
        hint={<>
          <p>{t('mcp.banner')}</p>
          <p className="mt-2">{t('mcp.activation')}</p>
          <p className="mt-2">{t('mcp.ownServer')} <Link to="/settings/api" className="font-medium text-(--sg-accent-text) hover:underline">{t('mcp.ownServer.link')}</Link></p>
        </>}
        notice={me && !isAdmin ? <PageNotice tone="info" icon={<Lock size={16} className="text-ink-faint" />}>{t('mcp.readonly')}</PageNotice> : undefined}
        primary={isAdmin && servers.length > 0 ? { icon: <Plus size={16} />, label: t('mcp.create.title'), onSelect: () => setAdding(true) } : null} />
      <PageState query={query} tall failed={t('mcp.loadError')} icon={<Plug size={22} />}
        empty={servers.length === 0 && {
          title: t('mcp.empty.title'), text: t(isAdmin ? 'mcp.empty.description' : 'mcp.empty.member'),
          action: isAdmin ? <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)}>{t('mcp.create.title')}</Button> : null,
        }}>
        <ListCard aria-label={t('mcp.existing.title')}>{servers.map((server) => <McpServerRow key={server.id} server={server} canEdit={isAdmin} />)}</ListCard>
      </PageState>
      {adding ? <CreateMcpServerDialog projectId={null} onClose={() => setAdding(false)} /> : null}
    </>
  )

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
