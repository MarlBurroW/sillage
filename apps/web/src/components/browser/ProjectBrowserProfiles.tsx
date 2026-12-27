import { Globe, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useBrowserProfiles } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { ProjectSection } from '../phone/ProjectSection'
import { Button, Card, CardBody, CardHeader, EmptyState } from '../ui'
import { SettingsGroup } from '../settings/SettingsKit'
import { BrowserEngineNotice, BrowserProfileDialog, BrowserProfileRow } from './BrowserProfileRow'

/**
 * A project's browser profiles: accounts that belong to the project rather than to a person (a
 * test account, a team account). The owner creates them; members sign in and use them. Personal
 * profiles live in Settings › Sillage browsers and are recalled here.
 */
export function ProjectBrowserProfiles({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const t = useTranslate()
  const { data: profiles = [] } = useBrowserProfiles(projectId)
  const { data: personal = [] } = useBrowserProfiles(null)
  const [adding, setAdding] = useState(false)
  const rows = profiles.length > 0 ? (
    <SettingsGroup>
      {profiles.map((profile) => <BrowserProfileRow key={profile.id} profile={profile} />)}
    </SettingsGroup>
  ) : null
  const dialog = adding ? <BrowserProfileDialog projectId={projectId} onClose={() => setAdding(false)} /> : null

  if (usePhoneLayout()) return <>
    <ProjectSection title={t('project.browsers.title')} hint={t('project.browsers.description')} notice={<BrowserEngineNotice />}
      add={isOwner ? { label: t('browserProfiles.add'), onClick: () => setAdding(true), data: { 'data-browser-profile-add': '' } } : null}
      empty={rows ? null : { icon: <Globe size={22} />, title: t('browserProfiles.empty'), description: t(isOwner ? 'project.browsers.empty.owner' : 'project.browsers.empty.member') }}
      shared={{ label: t('project.browsers.personal.link'), count: personal.length, to: '/settings/navigateurs-sillage' }}>
      {rows}
    </ProjectSection>
    {dialog}
  </>
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title={t('project.browsers.title')} description={t('project.browsers.description')} icon={<Globe size={16} />} />
        <CardBody className="flex flex-col gap-3">
          <BrowserEngineNotice />
          {personal.length > 0 ? (
            <p className="text-sm text-ink-faint">
              {t('project.browsers.personal', { count: personal.length })}{' '}
              <Link to="/settings/navigateurs-sillage" className="text-accent hover:underline">{t('project.browsers.personal.link')}</Link>
            </p>
          ) : null}
          {/* Below the header rather than beside it: on phones the title would wrap around the button. */}
          {isOwner ? (
            <div className="flex justify-end">
              <Button size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)} data-browser-profile-add>{t('browserProfiles.add')}</Button>
            </div>
          ) : null}
          {profiles.length === 0 ? (
            <EmptyState icon={<Globe size={22} />} title={t('browserProfiles.empty')} description={t(isOwner ? 'project.browsers.empty.owner' : 'project.browsers.empty.member')} />
          ) : null}
        </CardBody>
      </Card>

      {rows}

      {dialog}
    </div>
  )
}
