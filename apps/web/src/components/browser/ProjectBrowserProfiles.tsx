import { Globe, UserRound } from 'lucide-react'
import { useState } from 'react'
import { useBrowserProfiles } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { ProjectSection } from '../phone/ProjectSection'
import { OwnThings } from '../project/OwnThings'
import { SettingsGroup } from '../settings/SettingsKit'
import { BrowserEngineNotice, BrowserProfileDialog, BrowserProfileRow, useBrowserEngineAnswered } from './BrowserProfileRow'

/**
 * A project's browser profiles: accounts that belong to the project rather than to a person (a
 * test account, a team account). The owner creates them; members sign in and use them. Personal
 * profiles live in Settings › Sillage browsers and are recalled here.
 */
export function ProjectBrowserProfiles({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const t = useTranslate()
  const query = useBrowserProfiles(projectId)
  const { data: profiles = [] } = query
  const personal = useBrowserProfiles(null).data
  const answered = useBrowserEngineAnswered()
  const [adding, setAdding] = useState(false)
  const add = isOwner ? { label: t('browserProfiles.add'), onClick: () => setAdding(true), data: { 'data-browser-profile-add': '' } } : null
  const empty = { icon: <Globe size={22} />, title: t('browserProfiles.empty'), description: t(isOwner ? 'project.browsers.empty.owner' : 'project.browsers.empty.member') }
  const dialog = adding ? <BrowserProfileDialog projectId={projectId} onClose={() => setAdding(false)} /> : null

  if (usePhoneLayout()) return <>
    <ProjectSection title={t('project.browsers.title')} hint={t('project.browsers.description')} notice={<BrowserEngineNotice />}
      add={add} empty={profiles.length > 0 ? null : empty}
      shared={{ label: t('project.browsers.personal.link'), count: personal?.length ?? 0, to: '/settings/navigateurs-sillage' }}>
      <SettingsGroup>{profiles.map((profile) => <BrowserProfileRow key={profile.id} profile={profile} />)}</SettingsGroup>
    </ProjectSection>
    {dialog}
  </>
  return <>
    <OwnThings query={{ ...query, data: answered ? query.data : undefined }} title={t('project.browsers.group')} hint={t('project.browsers.description')} notice={<BrowserEngineNotice />} icon={<Globe size={20} />} failed={t('project.browsers.loadError')}
      add={add} empty={profiles.length === 0 && { title: empty.title, text: empty.description }}
      elsewhere={{
        icon: <UserRound size={16} />, title: t('browserProfiles.personal'), to: '/settings/navigateurs-sillage', action: t('project.elsewhere.manage'),
        detail: personal && t(personal.length === 0 ? 'project.browsers.personal.none' : personal.length > 1 ? 'project.browsers.personal.other' : 'project.browsers.personal.one', { count: personal.length }),
      }}>
      {(list) => list.map((profile) => <BrowserProfileRow key={profile.id} profile={profile} />)}
    </OwnThings>
    {dialog}
  </>
}
