import { TriangleAlert } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, type ConversationDto } from '@sillage/protocol'
import { useContinueInProject } from '../../lib/discussions'
import { homeRelativePath } from '../../lib/home-path'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { useNewFolderProject, useParentFolder, useProjectChoices } from '../../lib/new-project'
import type { CreateProjectInput } from '../../lib/projects'
import { useProjectsDirSuggestion } from '../../lib/projects-dir'
import { useFileSearch, useTreeLevel } from '../../lib/tree'
import { usePhoneLayout } from '../../lib/viewport'
import { NewFolderForm } from '../phone/NewFolderForm'
import { NewProjectFolders } from '../ProjectFolders'
import { FolderKey, InlineField, LinksKey, ProjectChoiceKeys } from '../start/project-parts'
import { Button, CheckBox, Field, FieldLabel, PageNotice, TextArea } from '../ui'
import * as Sheet from '../ui/Sheet'

/** The explicit brief is the only conversation content crossing into the project. */
export function CreateProjectDialog({ source, onOpenChange }: { source: ConversationDto; onOpenChange: (open: boolean) => void }) {
  const Window = usePhoneLayout() ? PhoneWindow : DeskWindow
  const continuation = useContinuation(source, () => onOpenChange(false))
  return <Sheet.Root open onOpenChange={onOpenChange}><Window continuation={continuation} /></Sheet.Root>
}

/** What goes over with the project: the summary, the files chosen, and maybe a first message. */
function useContinuation(source: ConversationDto, done: () => void) {
  const t = useTranslate()
  const navigate = useNavigate()
  const create = useContinueInProject(source.id)
  const [brief, setBrief] = useState('')
  const [start, setStart] = useState(false)
  const [prompt, setPrompt] = useState(() => t('conversation.continuation.prompt'))
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const { data: root } = useTreeLevel(source.id, '', true)
  const { data: search } = useFileSearch(source.id, query)
  const entries = query.trim().length >= 2 ? search?.entries : root?.entries
  return {
    brief, setBrief, start, setStart, prompt, setPrompt, query, setQuery, selected,
    select: (file: string, on: boolean) => setSelected((current) => on ? [...current, file] : current.filter((entry) => entry !== file)),
    files: [...new Set([...selected, ...(entries ?? []).filter((entry) => !entry.isDirectory).map((entry) => entry.path)])],
    pending: create.isPending,
    error: create.error?.message,
    create: (project: CreateProjectInput) => create.mutate({ project, brief, files: selected, ...(start ? { prompt } : {}) }, {
      onSuccess: (session) => {
        done()
        navigate(conversationPath(session))
      },
    }),
  }
}
type Continuation = ReturnType<typeof useContinuation>

function PhoneWindow({ continuation: { brief, setBrief, start, setStart, prompt, setPrompt, query, setQuery, selected, select, files, pending, error, create } }: { continuation: Continuation }) {
  const t = useTranslate()
  return (
    <Sheet.Content width="36rem" size="full" busy={pending}>
      <Sheet.Header title={t('discussions.project.create')} />
      <Sheet.Body className="flex flex-col gap-4">
        <Sheet.Description className="text-sm text-ink-soft">{t('discussions.project.description')}</Sheet.Description>
        <NewFolderForm pending={pending} error={error} onCreate={create}>
          <label className="flex flex-col gap-2 text-sm">{t('discussions.project.brief')}<textarea className="min-h-32 rounded-md border border-line bg-canvas p-3" value={brief} onChange={(event) => setBrief(event.target.value)} required maxLength={40000} placeholder={t('discussions.project.briefHint')} /></label>
          <Field type="search" label={t('discussions.project.files')} optional={t('common.optional')} hint={t('discussions.project.filesHint')} value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="max-h-48 overflow-y-auto">{files.map((file) => <label key={file} className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(file)} onChange={(event) => select(file, event.target.checked)} /><span className="break-all font-mono text-xs">{file}</span></label>)}</div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={start} onChange={(event) => setStart(event.target.checked)} />{t('discussions.project.start')}</label>
          {start ? <label className="flex flex-col gap-2 text-sm">{t('discussions.project.prompt')}<textarea className="min-h-20 rounded-md border border-line bg-canvas p-3" value={prompt} onChange={(event) => setPrompt(event.target.value)} required maxLength={40000} /></label> : null}
        </NewFolderForm>
      </Sheet.Body>
    </Sheet.Content>
  )
}

/** Name, folder and summary in sight; what is right for most stands in one quiet line. */
function DeskWindow({ continuation }: { continuation: Continuation }) {
  const t = useTranslate()
  const id = useId()
  const { data: instance } = useInstance()
  const { brief, setBrief, start, setStart, prompt, setPrompt, query, setQuery, selected, select, files, pending, error } = continuation
  const [parentDir, setParentDir] = useParentFolder('new', useProjectsDirSuggestion())
  const choices = useProjectChoices('new')
  const folder = useNewFolderProject({ parentDir, choices, onCreate: continuation.create })
  const missing = !folder.name.trim() ? { text: t('start.new.lack.name'), field: 'project-name' }
    : !folder.parent ? { text: t('start.new.lack.parent') }
    : !folder.directory.trim() ? { text: t('start.new.lack.directory') }
    : !brief.trim() ? { text: t('start.new.lack.brief'), field: 'project-brief' }
    : start && !prompt.trim() ? { text: t('start.new.lack.prompt'), field: 'project-prompt' } : null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!missing && !pending) folder.submit()
  }
  return (
    <Sheet.Content width="parts" busy={pending}>
      <Sheet.Header title={t('discussions.project.create')} hint={t('discussions.project.description')} />
      <Sheet.Body>
        <form id={id} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <Field name="project-name" label={t('projects.create.name')} value={folder.name} onChange={(event) => folder.applyName(event.target.value)} placeholder={t('projects.create.name.placeholder')} autoCorrect="off" autoFocus />
            <div className="-mx-2 mt-1 flex items-center gap-1">
              <FolderKey label={t('projects.create.parentDir')} detail={t('start.new.parent.detail')} text={parentDir ? homeRelativePath(parentDir, instance?.homeDir) : t('start.new.lack.parent')} path={parentDir} mayCome onPick={setParentDir} />
              <span aria-hidden="true" className="start-slash">/</span>
              <InlineField label={t('projects.create.directory')} detail={t('start.new.directory.detail')} code value={folder.directory} onChange={folder.setDirectory} placeholder={t('start.new.directory')} />
            </div>
          </div>
          {folder.nested ? <PageNotice box icon={<TriangleAlert size={16} />}>{t(`projects.create.nested.${folder.nested}`, { parent: folder.parentName })}</PageNotice> : null}
          <div>
            <FieldLabel htmlFor={`${id}-brief`}>{t('discussions.project.brief')}</FieldLabel>
            <TextArea id={`${id}-brief`} name="project-brief" rows={5} maxLength={40000} value={brief} onChange={(event) => setBrief(event.target.value)} placeholder={t('discussions.project.briefHint')} />
          </div>
          <div>
            <Field type="search" label={t('discussions.project.files')} optional={t('common.optional')} explain={t('discussions.project.filesHint')} value={query} onChange={(event) => setQuery(event.target.value)} />
            {files.length ? (
              <div className="mt-2 max-h-40 overflow-y-auto">
                {files.map((file) => <CheckBox key={file} checked={selected.includes(file)} onChange={(on) => select(file, on)}><span className="break-all font-mono text-xs">{file}</span></CheckBox>)}
              </div>
            ) : null}
          </div>
          <div>
            <CheckBox checked={start} onChange={setStart}>{t('discussions.project.start')}</CheckBox>
            {start ? (
              <div className="mt-2">
                <FieldLabel htmlFor={`${id}-prompt`}>{t('discussions.project.prompt')}</FieldLabel>
                <TextArea id={`${id}-prompt`} name="project-prompt" rows={3} maxLength={40000} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
              </div>
            ) : null}
          </div>
          <div className="-mx-2 flex flex-wrap items-center gap-1">
            <ProjectChoiceKeys choices={choices} />
            <span className="flex-1" />
            <NewProjectFolders paths={choices.folderPaths} onChange={choices.setFolderPaths} initialPath={parentDir} trigger={<LinksKey count={choices.folderPaths.length} />} />
          </div>
          {error ? <PageNotice box tone="critical">{error}</PageNotice> : null}
        </form>
      </Sheet.Body>
      <Sheet.Footer missing={missing}>
        <Sheet.Close asChild><Button size="sm" variant="ghost">{t('common.cancel')}</Button></Sheet.Close>
        <Button type="submit" form={id} size="sm" disabled={missing !== null} busy={pending}>{t('projects.create.submit')}</Button>
      </Sheet.Footer>
    </Sheet.Content>
  )
}
