import type { ProjectDto, ProjectVisibility } from '@sillage/protocol'
import { Folder, FolderSearch, Folders, Globe, History, Image, ImagePlus, Lock, Plus, Save, Trash2, Type, Unlink2, Users } from 'lucide-react'
import { useContext, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiRequestError } from '../../lib/api'
import { ask } from '../../lib/ask'
import { useActions } from '../../lib/actions'
import { useCards } from '../../lib/cards'
import { useAllConversations } from '../../lib/conversations'
import { giveFocus, lastGestureWasKey } from '../../lib/focus-ring'
import { formatCount } from '../../lib/format'
import { locale, translate, useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import type { ProjectDraftState } from '../../lib/project-draft'
import { useAttachProjectFolder, useDetachProjectFolder, useProjectFolders } from '../../lib/project-folders'
import { useDeleteProject, useRemoveProjectImage, useSetProjectImage, useUpdateProject } from '../../lib/projects'
import { useSchedules } from '../../lib/schedules'
import { usePhoneLayout } from '../../lib/viewport'
import { CopyButton } from '../chat/CopyButton'
import { DirectoryPicker } from '../DirectoryPicker'
import { ShowOnDiskButton } from '../NativeFiles'
import { ProjectAvatar } from '../ProjectAvatar'
import { ProjectMark } from '../ProjectMark'
import { ProjectFolderSettings } from '../ProjectFolders'
import { SettingsForm } from '../settings/SettingsKit'
import {
  Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, CopyKey, CutText, Field, FieldContext, FieldRow, IconButton, InfoHint, Input, ListCard, ListCards, ListGroup, ListRow, PageNotice, RowBelow, RowCause,
  SaveSay, Select, Switch, inputClass, cx, useSaveState, type SelectOption,
} from '../ui'
import { useStandDown } from '../ui/stand-down'
import { TooltipButton } from '../ui/Tooltip'

/**
 * Recomputed on every render rather than frozen at module load; otherwise changing language
 * would leave these two options in the old one.
 */
function visibilityOptions(size: number, shared: ReactNode): SelectOption<ProjectVisibility>[] {
  return [
    {
      value: 'private',
      label: translate('project.visibility.private'),
      icon: <Lock size={size} />,
      hint: translate('project.visibility.private.hint'),
    },
    {
      value: 'shared',
      label: translate('project.visibility.shared'),
      icon: shared,
      hint: translate('project.visibility.shared.hint'),
    },
  ]
}

/** What a project is: its name, its folders, who sees it, its image, and its removal. */
export function ProjectGeneral({ project, form, hasConversations, nameField }: {
  project: ProjectDto
  form: ProjectDraftState
  hasConversations: boolean
  /** For « Rename », in the project's menu. */
  nameField: Ref<HTMLInputElement>
}) {
  const phone = usePhoneLayout()
  if (!project.isOwner) return phone ? <PhoneShared project={project} /> : <Shared project={project} />
  if (phone) return <PhoneSettings project={project} form={form} hasConversations={hasConversations} />
  return (
    <ListCards>
      <Settings project={project} form={form} hasConversations={hasConversations} nameField={nameField} />
      <ProjectImage project={project} />
      <RemoveProject project={project} />
    </ListCards>
  )
}

/** Saved at once, whatever the rest of the form holds: a switch is no field to save. */
function useCheckpoints(project: ProjectDto) {
  const update = useUpdateProject()
  return {
    update,
    set: (checked: boolean) => update.mutate({ id: project.id, turnCheckpoints: checked }),
    error: update.error instanceof ApiRequestError ? update.error.message : null,
  }
}

function useProjectImage(project: ProjectDto) {
  const input = useRef<HTMLInputElement>(null)
  const setImage = useSetProjectImage()
  const removeImage = useRemoveProjectImage()
  const failure = setImage.error ?? removeImage.error
  return {
    setting: setImage.isPending,
    removing: removeImage.isPending,
    error: failure instanceof ApiRequestError ? failure.message : null,
    choose: () => input.current?.click(),
    remove: () => {
      setImage.reset()
      removeImage.mutate(project.id)
    },
    picker: (
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Clear so choosing the same file twice triggers another upload.
          event.target.value = ''
          if (!file) return
          removeImage.reset()
          setImage.mutate({ id: project.id, file })
        }}
      />
    ),
  }
}


const Path = ({ children }: { children: string }) => <CutText text={children} className="font-mono text-13">{children}</CutText>

function Settings({ project, form, hasConversations, nameField }: {
  project: ProjectDto
  form: ProjectDraftState
  hasConversations: boolean
  nameField: Ref<HTMLInputElement>
}) {
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')
  const checkpoints = useCheckpoints(project)
  const saved = useSaveState({ busy: checkpoints.update.isPending, failed: checkpoints.update.isError })
  const [picking, setPicking] = useState(false)
  const { draft, set, error } = form
  const failure = error ? <RowBelow><RowCause live tone="critical">{error}</RowCause></RowBelow> : null

  return <>
    <SettingsForm rows title={t('project.group.project')} dirty={form.dirty} busy={form.busy} invalid={form.invalid} onReset={form.reset} onSubmit={form.save}>
      <FieldRow icon={<Type size={16} />} label={t('project.settings.name')}>
        <Input ref={nameField} value={draft.name} autoCorrect="off" onChange={(event) => set({ name: event.target.value })} />
      </FieldRow>
      {form.pathChanged ? null : failure}
      <FieldRow icon={<Folder size={16} />} label={t('project.settings.workspacePath')} hint={t('project.settings.workspacePath.hint')}>
        <Input kind="code" className="font-mono pointer-fine:text-13!" value={draft.workspacePath} onChange={(event) => set({ workspacePath: event.target.value })}
          trailing={
            <span className="-mr-2 flex shrink-0 items-center">
              {/* What is on this computer: the folder it has, not one being typed. */}
              {form.pathChanged ? null : <ShowOnDiskButton path={project.workspacePath} />}
              <CopyKey text={draft.workspacePath} label={t('filetree.entry.copyPath')} />
              <IconButton type="button" size="sm" label={t('pathField.browse')} onClick={() => setPicking(true)}><FolderSearch size={16} /></IconButton>
            </span>
          } />
      </FieldRow>
      {form.pathChanged ? failure : null}
      {form.pathChanged && hasConversations ? <RowBelow><RowCause live>{t('project.settings.pathChanged.warning')}</RowCause></RowBelow> : null}
      <LinkedFolders projectId={project.id} workspacePath={project.workspacePath} />
      {sharedProjects ? (
        <FieldRow icon={draft.visibility === 'shared' ? <Users size={16} /> : <Lock size={16} />} label={t('project.settings.visibility')}>
          <Select value={draft.visibility} onChange={(visibility) => set({ visibility })} options={visibilityOptions(16, <Users size={16} />)} />
        </FieldRow>
      ) : null}
      <ListRow icon={<History size={16} />} title={t('project.settings.checkpoints')} hint={t('project.settings.checkpoints.hint')}
        trailing={<>
          <SaveSay state={saved.state} />
          <Switch checked={project.turnCheckpoints} label={t('project.settings.checkpoints')} disabled={checkpoints.update.isPending} onCheckedChange={checkpoints.set} />
        </>}
        below={checkpoints.error ? <RowCause live tone="critical">{checkpoints.error}</RowCause> : null} />
    </SettingsForm>
    {/* Out of the form: what is sent in the folder's window must not save the project. */}
    <DirectoryPicker open={picking} onOpenChange={setPicking} initialPath={draft.workspacePath} onConfirm={(workspacePath) => set({ workspacePath })} />
  </>
}

/** The other folders its sessions reach, each on a line of its own under the one that adds them. */
function LinkedFolders({ projectId, workspacePath }: { projectId: string; workspacePath: string }) {
  const t = useTranslate()
  const folders = useProjectFolders(projectId)
  const attach = useAttachProjectFolder(projectId)
  const detach = useDetachProjectFolder(projectId)
  const [picking, setPicking] = useState(false)
  const link = useRef<HTMLButtonElement>(null)
  const list = folders.data ?? []
  const unlink = (folder: string) => {
    attach.reset()
    // Its line leaves with the key that was pressed: the way to link one is what the folders have for good.
    if (lastGestureWasKey()) giveFocus(link.current)
    detach.mutate(folder)
  }
  const busy = attach.isPending || detach.isPending
  const error = folders.error ?? attach.error ?? detach.error
  const count = !folders.data ? folders.isError ? '' : t('filetree.loading')
    : list.length === 0 ? t('project.folders.none') : t(list.length > 1 ? 'project.folders.count.other' : 'project.folders.count.one', { count: formatCount(list.length) })
  return <>
    <FieldRow icon={<Folders size={16} />} label={t('project.folders.title')} hint={t('project.folders.description')}>
      <LinkFolder ref={link} count={count} none={list.length === 0} disabled={!folders.data} busy={busy} onClick={() => setPicking(true)} />
    </FieldRow>
    {error ? (
      <RowBelow>
        <RowCause live tone="critical" action={folders.error ? <Button type="button" size="low" variant="secondary" busy={folders.isFetching} onClick={() => void folders.refetch()}>{t('editor.retry')}</Button> : undefined}>{error.message}</RowCause>
      </RowBelow>
    ) : null}
    {list.map(({ id: folder, path }) => (
      <ListRow key={folder} data-linked-folder={path} icon={<span className="block size-4" />} title={<Path>{path}</Path>}
        trailing={<>
          <ShowOnDiskButton path={path} />
          <IconButton type="button" size="sm" disabled={busy} label={t('project.folders.unlink', { path })} onClick={() => unlink(folder)}><Unlink2 size={16} /></IconButton>
        </>} />
    ))}
    {picking ? <DirectoryPicker open initialPath={list.at(-1)?.path ?? workspacePath} onOpenChange={setPicking}
      onConfirm={(path) => { detach.reset(); attach.mutate(path) }} /> : null}
  </>
}

/** Drawn as the fields around it: how many there are, and the way to one more. */
function LinkFolder({ count, none, busy, ...props }: { ref: Ref<HTMLButtonElement>; count: string; none: boolean; disabled: boolean; busy: boolean; onClick: () => void }) {
  const t = useTranslate()
  const row = useContext(FieldContext)
  const id = useId()
  return (
    <button {...useStandDown(props, busy)} type="button" id={row?.id} aria-label={t('project.folders.add')} aria-describedby={id} className={cx(inputClass, 'flex w-full items-center justify-between gap-2 text-left')}>
      <span id={id} className={none ? 'text-ink-faint' : undefined}>{count}</span>
      <Plus size={16} aria-hidden="true" className="text-ink-faint" />
    </button>
  )
}

/**
 * Project image: upload, replace or remove. Agents supply one when missing; this lets people choose
 * their own or correct the agent's choice.
 */
function ProjectImage({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const image = useProjectImage(project)
  return (
    <ListCard title={t('project.group.image')}>
      <ListRow icon={<Image size={16} />} title={t('project.image.title')} hint={t('project.image.description')}
        trailing={<>
          {image.picker}
          {project.image ? <Button variant="ghost" size="sm" busy={image.removing} onClick={image.remove}>{t('project.image.remove')}</Button> : null}
          <ProjectMark project={project} size={24} className="mr-2" />
          <Button variant="secondary" size="sm" busy={image.setting} onClick={image.choose}>{t(project.image ? 'project.image.replace' : 'project.image.choose')}</Button>
        </>}
        below={image.error ? <RowCause live tone="critical">{image.error}</RowCause>
          : project.image?.provisional ? <RowCause tone="info">{t('project.image.provisional')}</RowCause> : null} />
    </ListCard>
  )
}

/** Alone at the end: what goes with the project is counted before it goes. */
function RemoveProject({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const remove = useDeleteProject()
  const [asking, setAsking] = useState(false)
  return <>
    <ListCard aria-label={t('project.settings.remove.project')}>
      <ListRow icon={<Trash2 size={16} />} title={t('project.settings.remove.project')} detail={t('project.settings.remove.detail')}
        trailing={<Button variant="danger" size="sm" className="-mr-3" onClick={() => { remove.reset(); setAsking(true) }}>{t('project.settings.remove')}</Button>} />
    </ListCard>
    <ConfirmDialog open={asking} onOpenChange={setAsking} title={t('project.settings.remove.confirm', { name: project.name })} confirmLabel={t('project.settings.remove')}
      tone="critical" busy={remove.isPending} onConfirm={() => remove.mutate(project.id, { onSuccess: () => navigate('/') })}>
      <Losses projectId={project.id} />
      {remove.error ? <PageNotice box tone="critical">{remove.error.message}</PageNotice> : null}
    </ConfirmDialog>
  </>
}

function Losses({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const conversations = useAllConversations()
  const cards = useCards(projectId)
  const schedules = useSchedules()
  const actions = useActions()
  const lists = [
    ['conversations', conversations.data?.filter((entry) => entry.projectId === projectId).length],
    ['cards', cards.data?.length],
    ['schedules', schedules.data?.filter((entry) => entry.projectId === projectId).length],
    ['actions', actions.data?.filter((entry) => entry.projectId === projectId).length],
  ] as const
  // Not all known, or not readable: what kinds go, without figures that would be wrong.
  if (lists.some(([, count]) => count === undefined)) return <p>{t('project.settings.remove.confirm.body')}</p>
  const held = lists.flatMap(([kind, count]) => count ? [t(`project.remove.${kind}.${count > 1 ? 'other' : 'one'}`, { count: formatCount(count) })] : [])
  if (held.length === 0) return <p>{t('project.remove.nothing')}</p>
  return <p>{t('project.remove.goes', { what: new Intl.ListFormat(locale()).format(held) })}</p>
}

/** The same page for who does not own the project: what it is, in words. */
function Shared({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const folders = useProjectFolders(project.id)
  return (
    <ListCards>
      <PageNotice box tone="info" icon={<Users size={16} aria-hidden="true" className="text-ink-faint" />}>{t('project.shared.readonly', { name: project.ownerName })}</PageNotice>
      <ListCard title={t('project.group.project')}>
        <ListRow icon={<Type size={16} />} title={t('project.settings.name')} value={<CutText text={project.name}>{project.name}</CutText>} />
        <ListRow icon={<Folder size={16} />} title={t('project.settings.workspacePath')} hint={t('project.settings.workspacePath.hint')} value={<Path>{project.workspacePath}</Path>}
          trailing={<><ShowOnDiskButton path={project.workspacePath} /><CopyKey text={project.workspacePath} label={t('filetree.entry.copyPath')} /></>} />
        <ListRow icon={<Folders size={16} />} title={t('project.folders.title')} hint={t('project.folders.description')}
          value={folders.data?.length ? t(folders.data.length > 1 ? 'project.folders.count.other' : 'project.folders.count.one', { count: formatCount(folders.data.length) }) : folders.data ? t('project.folders.none') : null}
          below={folders.error ? <RowCause tone="critical">{folders.error.message}</RowCause> : null} />
        {folders.data?.map(({ id, path }) => <ListRow key={id} data-linked-folder={path} icon={<span className="block size-4" />} title={<Path>{path}</Path>} trailing={<ShowOnDiskButton path={path} />} />)}
      </ListCard>
    </ListCards>
  )
}

/* On a phone: the same settings, as the cards of its page. */

/** Where the project lives, whole: read on a phone rather than typed, so it wraps, and it can be copied. */
function PathLine({ path, children }: { path: string; children?: ReactNode }) {
  const t = useTranslate()
  return (
    <div className="flex min-h-11 items-center gap-1 rounded-xl bg-sunken py-2 pr-1 pl-3">
      <code className="type-13 min-w-0 flex-1 font-mono break-all text-ink">{path}</code>
      <ShowOnDiskButton path={path} />
      <CopyButton bare text={path} label={t('filetree.entry.copyPath')} />
      {children}
    </div>
  )
}

function PhoneShared({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  return (
    <Card><CardBody className="flex flex-col gap-3 text-sm text-ink-faint">
      <p>{t('project.shared.readonly', { name: project.ownerName })}</p>
      <PathLine path={project.workspacePath} />
      <ProjectFolderSettings projectId={project.id} workspacePath={project.workspacePath} isOwner={false} />
    </CardBody></Card>
  )
}

function PhoneSettings({ project, form, hasConversations }: { project: ProjectDto; form: ProjectDraftState; hasConversations: boolean }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const sharedProjects = useCapability('sharedProjects')
  const checkpoints = useCheckpoints(project)
  const deleteProject = useDeleteProject()
  const [picking, setPicking] = useState(false)
  const { draft, set } = form
  const error = form.error ?? checkpoints.error
  const remove = async () => {
    if (!await ask({ title: translate('project.settings.remove.confirm', { name: project.name }), body: translate('project.settings.remove.confirm.body'), confirmLabel: translate('project.settings.remove') })) return
    deleteProject.mutate(project.id, { onSuccess: () => navigate('/') })
  }
  return <>
    <Card><CardBody className="flex flex-col gap-4">
      <Field
        label={t('project.settings.name')}
        value={draft.name}
        onChange={(event) => set({ name: event.target.value })}
        autoCorrect="off"
      />
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center text-sm font-medium text-ink-soft">
          {t('project.settings.workspacePath')}
          <InfoHint label={t('project.settings.workspacePath')}>{t('project.settings.workspacePath.hint')}</InfoHint>
        </span>
        <PathLine path={draft.workspacePath}>
          <TooltipButton type="button" aria-label={t('pathField.browse')} onClick={() => setPicking(true)} className="hit flex h-9 w-10 items-center justify-center text-ink-faint"><FolderSearch aria-hidden size={18} /></TooltipButton>
        </PathLine>
        <DirectoryPicker open={picking} onOpenChange={setPicking} initialPath={draft.workspacePath} onConfirm={(workspacePath) => set({ workspacePath })} />
      </div>
      <ProjectFolderSettings projectId={project.id} workspacePath={project.workspacePath} isOwner />
      {form.pathChanged && hasConversations ? (
        <Banner tone="caution">{t('project.settings.pathChanged.warning')}</Banner>
      ) : null}
      {sharedProjects ? (
        <Select
          label={t('project.settings.visibility')}
          value={draft.visibility}
          onChange={(visibility) => set({ visibility })}
          options={visibilityOptions(15, <Globe size={15} />)}
        />
      ) : null}
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <p className="text-sm">{t('project.settings.checkpoints')}</p>
          <InfoHint label={t('common.about', { name: t('project.settings.checkpoints') })}>{t('project.settings.checkpoints.hint')}</InfoHint>
        </div>
        <Switch
          checked={project.turnCheckpoints}
          label={t('project.settings.checkpoints')}
          disabled={checkpoints.update.isPending}
          onCheckedChange={checkpoints.set}
        />
      </div>
      {error ? <Banner>{error}</Banner> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!form.dirty || form.invalid || form.busy} icon={<Save size={15} />} onClick={form.save}>
          {t('project.settings.save')}
        </Button>
        {form.dirty ? (
          <Button variant="ghost" onClick={form.reset}>
            {t('project.settings.cancel')}
          </Button>
        ) : null}
      </div>
    </CardBody></Card>
    <PhoneImage project={project} />
    {/* What it destroys is said where it is confirmed, not under the eyes of whoever came to rename. */}
    <ListGroup><ListRow critical icon={<Trash2 />} title={t('project.settings.remove.project')} onClick={() => void remove()} /></ListGroup>
  </>
}

function PhoneImage({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const image = useProjectImage(project)
  return (
    <Card>
      <CardHeader
        title={t('project.image.title')}
        description={t('project.image.description')}
        icon={<ImagePlus size={16} />}
      />
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <ProjectAvatar project={project} className="size-14" />
          {image.picker}
          <Button variant="secondary" size="sm" disabled={image.setting} onClick={image.choose}>
            {project.image ? t('project.image.replace') : t('project.image.choose')}
          </Button>
          {project.image ? (
            <Button variant="ghost" size="sm" disabled={image.removing} onClick={image.remove}>
              {t('project.image.remove')}
            </Button>
          ) : null}
        </div>
        {project.image?.provisional ? (
          <p className="text-xs text-ink-faint">{t('project.image.provisional')}</p>
        ) : null}
        {image.error ? <Banner>{image.error}</Banner> : null}
      </CardBody>
    </Card>
  )
}
