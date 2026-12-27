import { Plug, PlugZap, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useMcpServers } from '../../lib/mcp'
import { usePhoneLayout } from '../../lib/viewport'
import { ProjectSection } from '../phone/ProjectSection'
import { Button, Card, CardBody, CardHeader, EmptyState } from '../ui'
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
  const all = useMcpServers().data?.servers ?? []
  const servers = all.filter((server) => server.projectId === projectId)
  const globals = all.filter((server) => server.projectId === null).length
  const [adding, setAdding] = useState(false)
  const rows = servers.length > 0 ? (
    <SettingsGroup>
      {servers.map((server) => <McpServerRow key={server.id} server={server} canEdit={isOwner} />)}
    </SettingsGroup>
  ) : null
  const dialog = adding ? <CreateMcpServerDialog projectId={projectId} onClose={() => setAdding(false)} /> : null

  if (usePhoneLayout()) return <>
    <ProjectSection title={t('project.mcp.title')} hint={t('project.mcp.description')}
      add={isOwner ? { label: t('mcp.create.open'), onClick: () => setAdding(true) } : null}
      empty={rows ? null : { icon: <Plug size={22} />, title: t('project.mcp.empty.title'), description: t(isOwner ? 'project.mcp.empty.description' : 'project.mcp.empty.member') }}
      shared={{ label: t('project.mcp.globals.link'), count: globals, to: '/settings/mcp' }}>
      {rows}
    </ProjectSection>
    {dialog}
  </>
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title={t('project.mcp.title')}
          description={t('project.mcp.description')}
          icon={<PlugZap size={16} />}
        />
        <CardBody className="flex flex-col gap-3">
          {globals > 0 ? (
            <p className="text-sm text-ink-faint">
              {t('project.mcp.globals', { count: globals })}{' '}
              <Link to="/settings/mcp" className="text-accent hover:underline">
                {t('project.mcp.globals.link')}
              </Link>
            </p>
          ) : null}
          {/* Below the header rather than beside it: on phones the title would wrap around the button. */}
          {isOwner ? (
            <div className="flex justify-end">
              <Button size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)}>{t('mcp.create.open')}</Button>
            </div>
          ) : null}
          {servers.length === 0 ? (
            <EmptyState
              icon={<Plug size={22} />}
              title={t('project.mcp.empty.title')}
              description={t(isOwner ? 'project.mcp.empty.description' : 'project.mcp.empty.member')}
            />
          ) : null}
        </CardBody>
      </Card>

      {rows}

      {dialog}
    </div>
  )
}
