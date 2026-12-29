import { MAX_INSTRUCTIONS_CHARS, type ProjectDto } from '@sillage/protocol'
import { ChevronRight, Folder, Lock } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { placeOf, useGlobalInstructions, usePersonalInstructions, useProjectInstructions, useSaveGlobalInstructions, useSavePersonalInstructions } from '../../lib/instructions'
import { useProjects } from '../../lib/projects'
import { ProjectMark } from '../ProjectMark'
import { SettingsHeader } from '../settings/SettingsKit'
import { useSettingsTab } from '../settings/settings-tab'
import { ListCard, ListRow, PageNotice, PageState, Tabs } from '../ui'
import { INSTRUCTIONS_HELP } from './HowItWorks'
import { AuthorLine, draftOf, type Drafts } from './Instructions'
import { InstructionsCard } from './InstructionsCard'
import { linesLabel } from './layers'

const LAYERS = ['global', 'personal', 'projects'] as const

/** The card ends above the fold of the smallest window it has room in, and grows with its text. */
const HEIGHT = 'min-h-[max(15rem,calc(100dvh-16rem))]'

/** The three kinds of instructions on larger screens, a tab each: two texts to write, then where each project keeps its own. */
export function DeskInstructions({ drafts }: { drafts: Drafts }) {
  const t = useTranslate()
  const [layer, setLayer] = useSettingsTab(LAYERS)
  const locked = useGlobalInstructions().data?.canEdit === false && layer === 'global'
  return (
    <>
      <SettingsHeader title={t('instructions.section.title')} description={t('instructions.section.description')}
        hint={<ul className="flex list-disc flex-col gap-1.5 pl-4">{INSTRUCTIONS_HELP.map((key) => <li key={key}>{t(key)}</li>)}</ul>}
        notice={locked ? <PageNotice tone="info" icon={<Lock size={16} className="text-ink-faint" />}>{t('instructions.global.readonly')}</PageNotice> : undefined} />
      <Tabs label={t('instructions.section.title')} value={layer} onChange={setLayer} tabs={LAYERS.map((value) => ({ value, label: t(`instructions.tab.${value}`) }))}>
        {layer === 'global' ? <GlobalText drafts={drafts} /> : layer === 'personal' ? <PersonalText drafts={drafts} /> : <EachProject />}
      </Tabs>
    </>
  )
}

interface TextProps {
  drafts: Drafts
  /** Its least height, where it is not on the page of the settings. */
  className?: string
}

export function GlobalText({ drafts, className = HEIGHT }: TextProps) {
  const t = useTranslate()
  const query = useGlobalInstructions()
  const save = useSaveGlobalInstructions()
  return (
    <PageState query={query} rows={5} titled failed={t('instructions.loadError')}>
      {(data) => (
        <InstructionsCard title={t('instructions.card.global')} hint={<><p>{t('instructions.how.injected')}</p><p className="mt-2">{t('instructions.section.banner')}</p></>} label={t('instructions.card.global')} className={className}
          value={data.content} canEdit={data.canEdit} maxLength={MAX_INSTRUCTIONS_CHARS} placeholder={t('instructions.global.placeholder')}
          saving={save.isPending} error={save.error} onSave={(content) => save.mutate(content)} {...draftOf(drafts, 'global')}
          by={<AuthorLine author={data.author} updatedAt={data.updatedAt} />} />
      )}
    </PageState>
  )
}

export function PersonalText({ drafts, className = HEIGHT }: TextProps) {
  const t = useTranslate()
  const query = usePersonalInstructions()
  const save = useSavePersonalInstructions()
  return (
    <PageState query={query} rows={5} titled failed={t('instructions.loadError')}>
      {(data) => (
        <InstructionsCard title={t('instructions.card.personal')} hint={t('instructions.how.personal')} label={t('instructions.card.personal')} className={className}
          value={data.content} canEdit maxLength={MAX_INSTRUCTIONS_CHARS} placeholder={t('instructions.personal.placeholder')}
          saving={save.isPending} error={save.error} onSave={(content) => save.mutate(content)} {...draftOf(drafts, 'personal')}
          by={<AuthorLine author={data.author} updatedAt={data.updatedAt} />} />
      )}
    </PageState>
  )
}

function EachProject() {
  const t = useTranslate()
  const query = useProjects()
  return (
    <PageState query={query} rows={4} tall titled failed={t('instructions.projects.loadError')} icon={<Folder size={22} />}
      empty={query.data?.length === 0 && { title: t('instructions.projects.none'), text: t('instructions.projects.none.text') }}>
      {(projects) => (
        <ListCard title={t('instructions.card.projects')} count={projects.length} oneStop>
          {projects.map((project) => <ProjectRow key={project.id} project={project} />)}
        </ListCard>
      )}
    </PageState>
  )
}

/** Each project is asked for when its line comes in sight: the answer reads files of its folder, and an account may have hundreds. */
function ProjectRow({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const [seen, setSeen] = useState(false)
  const watch = useCallback((node: HTMLElement | null) => {
    if (!node) return
    const eye = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      setSeen(true)
      eye.disconnect()
    }, { rootMargin: '200px' })
    eye.observe(node)
    return () => eye.disconnect()
  }, [])
  const { data, error } = useProjectInstructions(seen ? project.id : undefined)
  const file = data && data.mode === 'repo' ? placeOf(data).file : null
  const text = data && (file ? data.repoFiles.find((candidate) => candidate.path === file)?.content : data.content)
  return (
    <ListRow ref={watch as never} icon={<ProjectMark project={project} size={20} />} title={project.name} to={`/p/${project.id}?section=instructions`}
      // Its line is there from the start, so that the list keeps its height when the answer comes.
      detail={data ? file ? t('instructions.projects.repo', { file }) : t('instructions.mode.sillage') : error ? error.message : '\u00a0'}
      value={data ? linesLabel(t, text ?? '') : null} trailing={<ChevronRight aria-hidden="true" size={16} className="text-ink-faint" />} />
  )
}
