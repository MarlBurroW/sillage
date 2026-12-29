import { Globe, Plug } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useMcpServers } from '../../lib/mcp'
import { usePhoneLayout } from '../../lib/viewport'
import { ProjectSection } from '../phone/ProjectSection'
import { OwnThings } from '../project/OwnThings'
import { SettingsGroup } from '../settings/SettingsKit'
import { CreateMcpServerDialog, McpServerRow } from './McpServerRow'

/**
 * Servers scoped to one project, managed where the project is configured, by its owner like the
 * rest of the page. Global servers stay in the settings: they concern every project, and listing
 * them here would suggest they can be edited per project; only their count is recalled, as for
 * skills. The same rows and windows serve both pages; only the scope differs.
 */
export function ProjectMcpServers({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const t = useTranslate()
  const query = useMcpServers()
  const all = query.data?.servers ?? []
  const servers = all.filter((server) => server.projectId === projectId)
  const globals = all.filter((server) => server.projectId === null).length
  const [adding, setAdding] = useState(false)
  const dialog = adding ? <CreateMcpServerDialog projectId={projectId} onClose={() => setAdding(false)} /> : null

  if (usePhoneLayout()) return <>
    <ProjectSection title={t('project.mcp.title')} hint={t('project.mcp.description')}
      add={isOwner ? { label: t('mcp.create.open'), onClick: () => setAdding(true) } : null}
      empty={servers.length > 0 ? null : { icon: <Plug size={22} />, title: t('project.mcp.empty.title'), description: t(isOwner ? 'project.mcp.empty.description' : 'project.mcp.empty.member') }}
      shared={{ label: t('project.mcp.globals.link'), count: globals, to: '/settings/mcp' }}>
      <SettingsGroup>{servers.map((server) => <McpServerRow key={server.id} server={server} canEdit={isOwner} />)}</SettingsGroup>
    </ProjectSection>
    {dialog}
  </>
  return <>
    <OwnThings query={query} title={t('project.mcp.group')} hint={t('project.mcp.description')} icon={<Plug />} failed={t('project.mcp.loadError')}
      add={isOwner ? { label: t('mcp.create.title'), onClick: () => setAdding(true) } : null}
      empty={servers.length === 0 && { title: t('project.mcp.empty.title'), text: t(isOwner ? 'project.mcp.empty.description' : 'project.mcp.empty.member') }}
      elsewhere={{
        icon: <Globe size={16} />, title: t('project.mcp.globals.link'), to: '/settings/mcp', action: t('project.elsewhere.open'),
        detail: t(globals === 0 ? 'project.mcp.globals.none' : globals > 1 ? 'project.mcp.globals.other' : 'project.mcp.globals.one', { count: globals }),
      }}>
      {() => servers.map((server) => <McpServerRow key={server.id} server={server} canEdit={isOwner} />)}
    </OwnThings>
    {dialog}
  </>
}
