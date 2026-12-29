import { MAX_INSTRUCTIONS_CHARS, MAX_REPO_INSTRUCTIONS_CHARS, type InstructionsMode, type ProjectInstructionsDto, type RepoInstructionFile } from '@sillage/protocol'
import { Eye, Pencil } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import {
  mergedForImport, placeOf, useGlobalInstructions, usePersonalInstructions, useProjectInstructions, useUpdateProjectInstructions, useWriteRepoInstructions,
} from '../../lib/instructions'
import { keptTexts } from '../../lib/kept-text'
import { usePhoneLayout } from '../../lib/viewport'
import { INSTRUCTIONS_HELP } from '../instructions/HowItWorks'
import { AuthorLine, draftOf, ProjectInstructions, type Drafts } from '../instructions/Instructions'
import { InstructionsCard } from '../instructions/InstructionsCard'
import { InstructionsPlaceIcon, InstructionsSummary, ProjectInstructionsIcon } from '../instructions/InstructionsPlace'
import { instructionsSettingsPath, LAYER_ICONS, linesLabel } from '../instructions/layers'
import { Button, Card, CardBody, CardHeader, ConfirmDialog, FieldRow, IconLink, ListCard, ListCards, ListRow, PageNotice, PageState, RowCause, Segmented, Select } from '../ui'

/**
 * What agents are told in a project: the three texts they receive, in the order they read them, then
 * the project's own to write. Drafts are kept above the page, by file: they are there again after a look elsewhere.
 */
export function ProjectInstructionsTab({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const drafts = keptTexts(`instructions:${projectId}`)
  if (usePhoneLayout()) return (
    <Card>
      <CardHeader title={t('instructions.project.title')} description={t('instructions.project.description')} icon={<ProjectInstructionsIcon projectId={projectId} size={16} />} />
      <CardBody className="flex flex-col gap-4"><InstructionsSummary projectId={projectId} selected="project" /><ProjectInstructions projectId={projectId} drafts={drafts} /></CardBody>
    </Card>
  )
  return <DeskInstructions projectId={projectId} drafts={drafts} />
}

function DeskInstructions({ projectId, drafts }: { projectId: string; drafts: Map<string, string> }) {
  const t = useTranslate()
  const global = useGlobalInstructions().data
  const personal = usePersonalInstructions().data
  const place = usePlace(projectId)
  const elsewhere = (layer: 'global' | 'personal', name: string, canEdit: boolean) => (
    <IconLink size="sm" to={instructionsSettingsPath(layer)} label={t(canEdit ? 'project.instructions.edit' : 'project.instructions.read', { layer: name })}>
      {canEdit ? <Pencil size={16} /> : <Eye size={16} />}
    </IconLink>
  )
  return (
    <ListCards>
      {/* The three layers. Those kept elsewhere say how much they hold and lead there; the project's own says where it lives. */}
      <ListCard title={t('project.receives')} hint={<><p>{t('instructions.project.description')}</p><ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4">{INSTRUCTIONS_HELP.map((key) => <li key={key}>{t(key)}</li>)}</ul></>}>
        <ListRow icon={<GlobalIcon size={16} />} title={t('instructions.tab.global')} value={global ? linesLabel(t, global.content) : null}
          trailing={elsewhere('global', t('instructions.tab.global'), global?.canEdit === true)} />
        <ListRow icon={<PersonalIcon size={16} />} title={t('instructions.tab.personal')} value={personal ? linesLabel(t, personal.content) : null}
          trailing={elsewhere('personal', t('instructions.tab.personal'), true)} />
        {place.line}
      </ListCard>
      {place.question}
      <OwnText projectId={projectId} drafts={drafts} className={HEIGHT} />
    </ListCards>
  )
}

/** The project's text alone, then where it lives: in the window of a conversation, whose other tabs hold the other layers. */
export function ProjectText({ projectId, drafts, className }: { projectId: string; drafts: Drafts; className: string }) {
  const t = useTranslate()
  const place = usePlace(projectId)
  return (
    <ListCards>
      <OwnText projectId={projectId} drafts={drafts} className={className} />
      <ListCard aria-label={t('instructions.tab.project')}>{place.line}</ListCard>
      {place.question}
    </ListCards>
  )
}

function OwnText({ projectId, ...rest }: Omit<EditorProps, 'data'>) {
  const t = useTranslate()
  return (
    <PageState query={useProjectInstructions(projectId)} rows={3} failed={t('project.instructions.loadError')}>
      {(data) => data.mode === 'sillage' ? <InSillage projectId={projectId} data={data} {...rest} /> : <InRepository projectId={projectId} data={data} {...rest} />}
    </PageState>
  )
}

const { global: GlobalIcon, personal: PersonalIcon, project: ProjectIcon } = LAYER_ICONS

/** Where the project's text lives: its line in a card, and what is asked before that changes. */
function usePlace(projectId: string): { line: ReactNode; question: ReactNode } {
  const t = useTranslate()
  const { data } = useProjectInstructions(projectId)
  const update = useUpdateProjectInstructions(projectId)
  const [asked, setAsked] = useState<InstructionsMode | null>(null)
  const place = data && placeOf(data)
  const inRepo = t('instructions.place.repo', { file: place?.file ?? 'AGENTS.md' })
  return {
    line: data && !data.canEdit ? (
      <ListRow icon={<ProjectIcon size={16} />} title={t('instructions.tab.project')} hint={t(`instructions.mode.${data.mode}.hint`)} value={data.mode === 'sillage' ? t('instructions.place.sillage.short') : inRepo} />
    ) : (
      <FieldRow icon={<ProjectIcon size={16} />} label={t('instructions.tab.project')} hint={t('instructions.dialog.timing')}>
        <Select<InstructionsMode> value={data?.mode ?? null} disabled={!data} onChange={(mode) => { if (mode !== data?.mode) { update.reset(); setAsked(mode) } }} options={[
          { value: 'sillage', label: t('instructions.place.sillage.short'), hint: t('instructions.mode.sillage.hint'), icon: <InstructionsPlaceIcon mode="sillage" /> },
          { value: 'repo', label: inRepo, hint: t('instructions.mode.repo.hint'), icon: <InstructionsPlaceIcon mode="repo" /> },
        ]} />
      </FieldRow>
    ),
    // It changes what agents receive: said before it does.
    question: (
      <ConfirmDialog open={asked !== null} onOpenChange={(open) => { if (!open) setAsked(null) }} title={t('instructions.place.changeTitle')} confirmLabel={t('instructions.place.apply')}
        busy={update.isPending} onConfirm={() => { if (asked) update.mutate({ mode: asked }, { onSuccess: () => setAsked(null) }) }}>
        <p><strong className="font-medium text-ink">{asked === 'sillage' ? t('instructions.place.sillage.short') : inRepo}</strong></p>
        <p>{asked ? t(`instructions.mode.${asked}.hint`) : null}</p>
        <p>{t('instructions.dialog.timing')}</p>
        {update.error ? <PageNotice box tone="critical">{update.error.message}</PageNotice> : null}
      </ConfirmDialog>
    ),
  }
}

interface EditorProps {
  projectId: string
  data: ProjectInstructionsDto
  drafts: Drafts
  className: string
}

/** The card ends above the fold of the smallest window it has room in, and grows with its text. */
const HEIGHT = 'min-h-[max(15rem,calc(100dvh-32.5rem))]'

function InSillage({ projectId, data, drafts, className }: EditorProps) {
  const t = useTranslate()
  const update = useUpdateProjectInstructions(projectId)
  const files = data.repoFiles.map((file) => file.path).join(', ')
  return (
    <InstructionsCard title={t('instructions.mode')} label={t('instructions.mode')} className={className}
      value={data.content} canEdit={data.canEdit} maxLength={MAX_INSTRUCTIONS_CHARS} placeholder={t('instructions.project.placeholder')}
      saving={update.isPending} error={update.error} onSave={(content) => update.mutate({ content })} {...draftOf(drafts, '')}
      by={<AuthorLine author={data.author} updatedAt={data.updatedAt} />}
      note={files ? <div className="border-b border-line px-[19px] py-3"><RowCause tone="info">{t('instructions.masked', { files })}</RowCause></div> : null} />
  )
}

/** The repository's own files, AGENTS.md unless there is another. Taking them into Sillage is offered here only: a project that works needs no push to change. */
function InRepository({ projectId, data, drafts, className }: EditorProps) {
  const t = useTranslate()
  const write = useWriteRepoInstructions(projectId)
  const update = useUpdateProjectInstructions(projectId)
  const [selected, setSelected] = useState<RepoInstructionFile | null>(null)
  const [migrating, setMigrating] = useState(false)
  const path = selected ?? placeOf(data).file
  const file = data.repoFiles.find((candidate) => candidate.path === path)
  const files = data.repoFiles.map((candidate) => candidate.path).join(', ')
  return <>
    <InstructionsCard key={path} title={t('instructions.mode')} hint={t('instructions.repo.hint')} label={t('project.instructions.text', { file: path })} className={className}
      value={file?.content ?? ''} canEdit={data.canEdit} maxLength={MAX_REPO_INSTRUCTIONS_CHARS} placeholder={t('instructions.project.placeholder')}
      saving={write.isPending} error={write.error} onSave={(content) => write.mutate({ path, content })} {...draftOf(drafts, path)}
      action={data.repoFiles.length > 1 ? <Segmented<RepoInstructionFile> low tabs label={t('project.instructions.file')} value={path} onChange={setSelected} options={data.repoFiles.map((candidate) => ({ value: candidate.path, label: candidate.path }))} /> : null}
      by={file ? data.repoFiles.length > 1 ? null : <span className="font-mono">{path}</span> : t('instructions.repo.create')}
      note={data.repoFiles.length > 0 && data.canEdit ? (
        <div className="border-b border-line px-[19px] py-3">
          <RowCause tone="info" action={<Button size="low" variant="secondary" onClick={() => { update.reset(); setMigrating(true) }}>{t('instructions.migrate.action')}</Button>}>{t('instructions.migrate.prompt', { files })}</RowCause>
        </div>
      ) : null} />
    <ConfirmDialog open={migrating} onOpenChange={setMigrating} title={t('instructions.migrate.title')} confirmLabel={t('instructions.migrate.confirm')} busy={update.isPending}
      onConfirm={() => update.mutate({ mode: 'sillage', content: mergedForImport(data.content, data.repoFiles) }, { onSuccess: () => setMigrating(false) })}>
      <p>{t('instructions.migrate.body', { files })}</p>
      <p>{t('instructions.migrate.body.keep')}</p>
      {update.error ? <PageNotice box tone="critical">{update.error.message}</PageNotice> : null}
    </ConfirmDialog>
  </>
}
