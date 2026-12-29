import { SkillLoading } from './SkillLoading'
import { BookOpen, Folder, Library } from 'lucide-react'
import { useState } from 'react'
import type { LibrarySkillDto, LocalSkillDto } from '@sillage/protocol'
import { Link } from 'react-router-dom'
import { useAwaitedCount } from '../../lib/awaited-count'
import { useTranslate } from '../../lib/i18n'
import { useLocalSkills, useSkillLibrary } from '../../lib/skill-library'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Card, CardBody, CardHeader, CutText, GroupHead, ListCard, ListRow, PageNotice, PageState, Segmented, StateTile, Tabs, Tag, buttonClass } from '../ui'
import { AddSkillMenu } from './AddSkillMenu'
import { SkillUpdates } from './SkillUpdates'
import { SkillDiscovery } from './SkillDiscovery'
import { SkillList, SkillRows, originLabel } from './SkillList'

/**
 * Project skills include owner-editable library entries and read-only repository skills. Show
 * repository entries because each serves only its CLI: claude skills are invisible to Codex and
 * agents skills to Claude. Importing through Add delivers them to both.
 */
export function ProjectSkills({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const [tab, setTab] = useState<SkillsTab>('installed')
  const library = useSkillLibrary(projectId)
  const local = useLocalSkills(projectId, true)
  const skills = library.data?.skills ?? []
  const own = skills.filter((skill) => skill.scope === 'project')
  const project: ProjectSkillsState = {
    projectId, isOwner, tab, setTab, library, local, own, globals: skills.length - own.length,
    repository: (local.data?.skills ?? []).filter((skill) => skill.origin.endsWith('-repo')),
  }
  return usePhoneLayout() ? <PhoneSkills {...project} /> : <DeskSkills {...project} />
}

type SkillsTab = 'installed' | 'discover' | 'updates' | 'repository'

interface ProjectSkillsState {
  projectId: string
  isOwner: boolean
  tab: SkillsTab
  setTab: (tab: SkillsTab) => void
  library: ReturnType<typeof useSkillLibrary>
  local: ReturnType<typeof useLocalSkills>
  own: LibrarySkillDto[]
  /** How many of everybody's library reach this project too. */
  globals: number
  repository: LocalSkillDto[]
}

function DeskSkills({ projectId, isOwner, tab, setTab, library, local, own, globals, repository }: ProjectSkillsState) {
  const t = useTranslate()
  const counts = {
    installed: useAwaitedCount(`skills.${projectId}`, library.data && own.length),
    updates: useAwaitedCount(`skills.updates.${projectId}`, library.data && own.filter((skill) => skill.updateAvailable).length, true),
    repository: useAwaitedCount(`skills.repository.${projectId}`, local.data && repository.length, true),
  }
  return (
    <section aria-label={t('skills.project.title')} className="desk-group">
      <GroupHead
        views={<Segmented low tabs label={t('skills.project.title')} value={tab} onChange={setTab} options={[
          { value: 'installed', label: t('skills.tabs.installed'), count: counts.installed },
          { value: 'discover', label: t('skills.tabs.discover') },
          { value: 'updates', label: t('skills.tabs.updates'), count: counts.updates },
          { value: 'repository', label: t('skills.tabs.repository'), count: counts.repository },
        ]} />}
        hint={t(tab === 'repository' ? 'skills.project.repo.hint' : 'skills.project.description')}
        hintLabel={t(tab === 'repository' ? 'skills.tabs.repository' : 'skills.project.title')}
        action={isOwner ? <AddSkillMenu scope="project" projectId={projectId} /> : null}
      />
      {library.data && !library.data.enabled ? <PageNotice box className="mb-4">{t('skills.instanceDisabled')}</PageNotice> : null}
      {tab === 'installed' ? (
        <PageState query={library} tall rows={3} icon={<BookOpen size={22} />} failed={t('skills.desk.libraryFailed')}>
          <ListCard aria-label={t('skills.tabs.installed')}>
            <SkillRows skills={own} />
            <ListRow icon={<Library size={16} />} title={t('skills.project.globals.link')}
              detail={globals === 0 ? t('skills.desk.globals.none') : t(globals > 1 ? 'skills.desk.globals.other' : 'skills.desk.globals.one', { count: globals })}
              trailing={<Link to="/settings/skills" className={buttonClass({ size: 'sm', variant: 'secondary' })}>{t('skills.desk.open')}</Link>} />
          </ListCard>
        </PageState>
      ) : tab === 'discover' ? <SkillDiscovery scope="project" projectId={projectId} />
        : tab === 'updates' ? (
          <PageState query={library} tall rows={3} icon={<BookOpen size={22} />} failed={t('skills.desk.libraryFailed')}><SkillUpdates skills={own} showEmpty /></PageState>
        ) : (
          <PageState query={local} tall rows={3} icon={<Folder size={22} />} failed={t('skills.desk.localFailed')}>
            {repository.length === 0 ? <ListCard content="bare"><StateTile icon={<Folder size={22} />} title={t('skills.desk.repository.none')} text={t('skills.desk.repository.noneText')} /></ListCard> : <ListCard oneStop aria-label={t('skills.project.repo.title')}>
              {repository.map((skill) => (
                <ListRow key={skill.path} icon={<BookOpen size={16} />} title={<span className="truncate font-mono text-13">{skill.name}</span>}
                  tag={<Tag>{originLabel(skill.origin)}</Tag>} detail={<CutText text={skill.description || t('skills.description.empty')} />} />
              ))}
            </ListCard>}
          </PageState>
        )}
    </section>
  )
}

function PhoneSkills({ projectId, isOwner, tab, setTab, library, local: found, own, globals, repository }: ProjectSkillsState) {
  const t = useTranslate()
  const { data, isLoading, error } = library
  const { isLoading: localLoading, error: localError } = found
  return (
    <Card>
      <CardHeader
        title={t('skills.project.title')}
        description={t('skills.project.description')}
        icon={<BookOpen size={16} />}
        actions={isOwner ? <AddSkillMenu scope="project" projectId={projectId} onDiscover={() => setTab('discover')} /> : null}
      />
      <CardBody className="flex flex-col gap-4">
        {data && !data.enabled ? <Banner tone="caution">{t('skills.instanceDisabled')}</Banner> : null}
        <Tabs label={t('skills.project.title')} pinned={false} value={tab} onChange={setTab} tabs={[
          { value: 'installed', label: t('skills.tabs.installed') },
          { value: 'discover', label: t('skills.tabs.discover') },
          { value: 'updates', label: t('skills.tabs.updates') },
          { value: 'repository', label: t('skills.tabs.repository') },
        ]}>
          {tab === 'installed' ? isLoading ? <SkillLoading label={t('skills.loading.library')} rows={3} /> : error ? <Banner>{error.message}</Banner> : <div className="flex flex-col gap-4">
            <p className="text-xs text-ink-faint">
              {t('skills.project.globals', { count: globals })}{' '}
              <Link to="/settings/skills" className="text-accent hover:underline">
                {t('skills.project.globals.link')}
              </Link>
            </p>
            {own.length > 0 ? <SkillList skills={own} /> : (
              <p className="text-sm text-ink-faint">{t('skills.project.empty')}</p>
            )}
          </div> : null}
        {tab === 'discover' ? <SkillDiscovery scope="project" projectId={projectId} /> : null}
        {tab === 'updates' ? isLoading ? <SkillLoading label={t('skills.loading.library')} rows={3} /> : error ? <Banner>{error.message}</Banner> : <SkillUpdates skills={own} showEmpty /> : null}
        {tab === 'repository' ? localLoading ? <SkillLoading label={t('skills.local.loading')} rows={3} /> : localError ? <Banner>{localError.message}</Banner> : (
          <section className="flex flex-col gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink-soft">{t('skills.project.repo.title')}</h3>
              <p className="text-xs text-ink-faint">{t('skills.project.repo.hint')}</p>
            </div>
            {repository.length === 0 ? <p className="py-4 text-sm text-ink-faint">{t('skills.repository.empty')}</p> : null}
            <ul className="flex flex-col gap-1.5">
              {repository.map((skill) => (
                <li key={skill.path} className="flex flex-wrap items-center gap-2 rounded-md bg-sunken px-3 py-2">
                  <span className="font-mono text-sm">{skill.name}</span>
                  <Badge>{originLabel(skill.origin)}</Badge>
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-faint">{skill.description}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        </Tabs>
      </CardBody>
    </Card>
  )
}
