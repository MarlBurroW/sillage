import { BackLink } from '../components/BackLink'
import { ProjectSelector } from '../components/ProjectSelector'
import { SkillLoading } from '../components/skills/SkillLoading'
import {
  BookOpen,
  Copy,
  Download,
  Ellipsis,
  FolderInput,
  MoreHorizontal,
  Power,
  Save,
  ScrollText,
  Trash2,
  TriangleAlert,
  Undo2,
} from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { PageLoading, PageNotFound } from '../components/PageLoading'
import { BarRow } from '../components/phone/PhoneScreen'
import {
  skillDescriptionSchema,
  skillNameSchema,
  type LibrarySkillDetailDto,
  type SkillCompatNote,
} from '@sillage/protocol'
import { CodeEditor } from '../components/panel/CodeEditor'
import { useSkillPermissions, type SkillDestination } from '../components/skills/permissions'
import { DescriptionField, NameField, SkillDialog } from '../components/skills/SkillDialog'
import { SkillFiles } from '../components/skills/SkillFiles'
import { SkillBadges } from '../components/skills/SkillList'
import { UpdateDialog } from '../components/skills/UpdateDialog'
import { useEditorRevision } from '../components/skills/use-editor-revision'
import {
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Screen,
  ScreenButton,
  ScreenHeader,
  ScrollArea,
  TabStrip,
} from '../components/ui'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { usePhoneLayout } from '../lib/viewport'
import {
  exportUrl,
  useDeleteLibrarySkill,
  useDuplicateLibrarySkill,
  useLibrarySkill,
  useUpdateLibrarySkill,
} from '../lib/skill-library'
import { shortCommit } from '../lib/skill-sources'

const errorOf = (error: unknown): string | null => (error instanceof ApiRequestError ? error.message : null)

/**
 * Full-width library skill: instructions and supporting files need more room than the settings
 * column.
 *
 * Readable by everyone who can see the scope, editable by those who can write: administrators
 * globally, project owners within projects.
 */
export function SkillEditorPage() {
  const t = useTranslate()
  const { skillId = '' } = useParams()
  const { data: skill, isLoading, error } = useLibrarySkill(skillId)
  const permissions = useSkillPermissions()
  const phone = usePhoneLayout()

  if (phone && isLoading) return <PageLoading label={t('skills.editor.loading')} />
  if (phone && !skill) return <PageNotFound title={t('skills.editor.notFound')} back={{ to: '/settings/skills', label: t('skills.editor.backGlobal') }} />
  if (isLoading) return <SkillLoading label={t('skills.editor.loading')} rows={3} />
  if (error || !skill) {
    return (
      <EmptyState
        icon={<BookOpen size={22} />}
        title={t('skills.editor.notFound')}
        action={<Link to="/settings/skills" className="text-sm text-accent hover:underline">{t('skills.editor.backGlobal')}</Link>}
      />
    )
  }
  // Remount for each skill: drafts must not carry over to the next.
  return <SkillEditor key={skill.id} skill={skill} permissions={permissions} />
}

interface Draft {
  name: string
  description: string
  body: string
}

function SkillEditor({
  skill,
  permissions,
}: {
  skill: LibrarySkillDetailDto
  permissions: ReturnType<typeof useSkillPermissions>
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const update = useUpdateLibrarySkill()
  const remove = useDeleteLibrarySkill()
  const canWrite = permissions.canWrite(skill.scope, skill.projectId)
  /** Only touched fields: unmodified fields follow the saved record. */
  const [draft, setDraft] = useState<Partial<Draft>>({})
  const editor = useEditorRevision(skill.body, draft.body !== undefined)
  const [dialog, setDialog] = useState<'duplicate' | 'move' | 'delete' | 'update' | null>(null)
  const phone = usePhoneLayout()
  // On a phone the instructions have the screen to themselves, and the rest another.
  const [part, setPart] = useState<'about' | 'body'>('about')
  const above = usePhoneBack({ to: skill.scope === 'global' ? '/settings/skills' : `/p/${skill.projectId}?section=skills` })
  const waiting = useWaitingElsewhere()

  const current: Draft = {
    name: draft.name ?? skill.name,
    description: draft.description ?? skill.description,
    body: draft.body ?? skill.body,
  }
  const changes: Partial<Draft> = {
    ...(current.name !== skill.name ? { name: current.name } : {}),
    ...(current.description.trim() !== skill.description ? { description: current.description.trim() } : {}),
    ...(current.body !== skill.body ? { body: current.body } : {}),
  }
  const dirty = Object.keys(changes).length > 0
  const valid = skillNameSchema.safeParse(current.name).success && skillDescriptionSchema.safeParse(current.description).success

  const save = () => {
    if (!canWrite || !dirty || !valid || update.isPending) return
    update.mutate({ id: skill.id, ...changes }, { onSuccess: () => setDraft({}) })
  }

  /** Discard drafts; restart the editor, which reads text only at mount. */
  const discard = () => {
    setDraft({})
    editor.reset()
  }

  const back = skill.scope === 'global' ? '/settings/skills' : `/p/${skill.projectId}`
  const backLabel =
    skill.scope === 'global'
      ? t('skills.editor.backGlobal')
      : t('skills.editor.backProject', { name: permissions.projectName(skill.projectId) ?? '' })
  const elsewhere = permissions.destinations.filter(
    (destination) => destination.scope !== skill.scope || destination.projectId !== skill.projectId,
  )

  const origin = skill.origin ? (
    <p className="font-mono text-xs text-ink-faint">
      {t('skills.editor.origin', {
        source: skill.origin.sourceName ?? t('skills.editor.origin.removed'),
        path: skill.origin.path || '/',
        commit: shortCommit(skill.origin.commit),
      })}
    </p>
  ) : null
  const actions = <>
    {canWrite ? (
      <MenuItem icon={<Power size={15} />} onSelect={() => update.mutate({ id: skill.id, enabled: !skill.enabled })}>
        {t(skill.enabled ? 'skills.action.disable' : 'skills.action.enable')}
      </MenuItem>
    ) : null}
    <MenuItem icon={<Download size={15} />} onSelect={() => { window.location.href = exportUrl(skill.id) }}>
      {t('skills.action.export')}
    </MenuItem>
    <MenuItem icon={<Copy size={15} />} disabled={permissions.destinations.length === 0} onSelect={() => setDialog('duplicate')}>
      {t('skills.action.duplicate')}
    </MenuItem>
    {canWrite ? (
      <>
        <MenuItem icon={<FolderInput size={15} />} disabled={elsewhere.length === 0 || dirty} onSelect={() => setDialog('move')}>
          {t('skills.action.move')}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Trash2 size={15} />} tone="critical" onSelect={() => setDialog('delete')}>
          {t('skills.action.delete')}
        </MenuItem>
      </>
    ) : null}
  </>
  const about = <>
    {skill.updateAvailable ? (
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-accent/40 bg-accent-wash px-3 py-2 text-sm">
        <span className="min-w-0 flex-1">{t('skills.update.available', { source: skill.origin?.sourceName ?? '' })}</span>
        <Button size="sm" variant="secondary" onClick={() => setDialog('update')}>
          {t('skills.update.review')}
        </Button>
      </div>
    ) : null}
    {skill.problem ? <Banner>{t(`skills.problem.${skill.problem}.detail`)}</Banner> : null}
    {!skill.enabled ? <Banner tone="info">{t('skills.editor.disabled')}</Banner> : null}
    {!canWrite ? <Banner tone="info">{t('skills.editor.readonly')}</Banner> : null}
    {update.isSuccess && !dirty ? <p role="status" className="text-sm text-positive">{t('settings.saved')}</p> : null}
    {errorOf(update.error) ? <Banner>{errorOf(update.error)}</Banner> : null}
    <Card>
      <CardHeader title={t('skills.editor.identity')} description={t('skills.editor.identity.description')} icon={<BookOpen size={16} />} />
      <CardBody className="flex flex-col gap-4">
        <NameField value={current.name} disabled={!canWrite} onChange={(name) => setDraft({ ...draft, name })} />
        <DescriptionField
          label={t('skills.field.description')}
          hint={t('skills.field.description.hint')}
          value={current.description}
          disabled={!canWrite}
          onChange={(description) => setDraft({ ...draft, description })}
        />
      </CardBody>
    </Card>
  </>
  const instructions = (
    <CodeEditor
      key={editor.revision}
      initial={skill.body}
      path="SKILL.md"
      onChange={(body) => {
        editor.track(body)
        setDraft((previous) => ({ ...previous, body }))
      }}
      onSave={save}
      sessionKey={`skill:${skill.id}:SKILL.md`}
      revision={editor.revision}
      onPosition={() => {}}
      readOnly={!canWrite}
    />
  )
  const more = <>
    {skill.compat.length > 0 ? <CompatCard notes={skill.compat} /> : null}

    <SkillFiles skill={skill} canWrite={canWrite} />
  </>
  const dialogs = <>
    <CopyDialog
      open={dialog === 'duplicate'}
      onClose={() => setDialog(null)}
      skill={skill}
      destinations={permissions.destinations}
    />
    <MoveDialog
      open={dialog === 'move'}
      onClose={() => setDialog(null)}
      skill={skill}
      destinations={elsewhere}
    />
    <UpdateDialog open={dialog === 'update'} onClose={() => setDialog(null)} skill={skill} canWrite={canWrite} />
    <ConfirmDialog
      open={dialog === 'delete'}
      onOpenChange={(open) => { if (!open) setDialog(null) }}
      title={t('skills.delete.title', { name: skill.name })}
      confirmLabel={t('skills.delete.confirm')}
      tone="critical"
      busy={remove.isPending}
      onConfirm={() => remove.mutate(skill.id, { onSuccess: () => navigate(back) })}
    >
      {t('skills.delete.body')}
    </ConfirmDialog>
  </>

  if (phone) return (
    <Screen>
      <ScreenHeader flow lined={part === 'body'} title={skill.name} detail={<span className="truncate">{t('skills.editor.invocation', { name: skill.name })}</span>} back={above} waiting={waiting}
        actions={<>
          {canWrite ? <ScreenButton label={t('skills.editor.save')} aria-busy={update.isPending || undefined} disabled={!dirty || !valid || update.isPending} onClick={save} className={dirty && valid ? 'text-accent' : undefined}><Save /></ScreenButton> : null}
          <Menu trigger={<ScreenButton label={t('skills.editor.actions')} disabled={update.isPending}><Ellipsis /></ScreenButton>}>
            {dirty ? <MenuItem icon={<Undo2 size={15} />} onSelect={discard}>{t('skills.editor.discard')}</MenuItem> : null}
            {actions}
          </Menu>
        </>}>
        <BarRow>
          <TabStrip look="segments" fill label={skill.name} value={part} onChange={setPart} items={[{ value: 'about', label: t('skills.editor.identity') }, { value: 'body', label: t('skills.editor.body') }]} />
        </BarRow>
      </ScreenHeader>
      {/* Both stay mounted: what is typed in one survives a look at the other. */}
      <ScrollArea hidden={part !== 'about'} contentClassName="flex flex-col gap-4 px-3 pt-3 pb-4">
        <div className="flex flex-wrap items-center gap-2 px-3.5"><SkillBadges skill={skill} showScope />{origin}</div>
        {about}
        {more}
      </ScrollArea>
      <div hidden={part !== 'body'} className="min-h-0 flex-1">{instructions}</div>
      {dialogs}
    </Screen>
  )
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-8">
      <BackLink to={back} label={backLabel}>{backLabel}</BackLink>

      {/*
       * Minimum title width wraps buttons on touch screens instead of squeezing invocation text
       * into a three-word-wide column.
       */}
      <header className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-64 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-semibold tracking-tight">{skill.name}</h1>
            <SkillBadges skill={skill} showScope />
          </div>
          <p className="text-sm text-ink-faint">
            {t('skills.editor.invocation', { name: skill.name })}
          </p>
          {origin}
        </div>
        <div className="flex items-center gap-2">
          {canWrite ? (
            <>
              {dirty ? (
                <Button variant="ghost" size="sm" onClick={discard}>
                  {t('skills.editor.discard')}
                </Button>
              ) : null}
              <Button size="sm" icon={<Save size={15} />} busy={update.isPending} disabled={!dirty || !valid} onClick={save}>
                {update.isPending ? t('skills.editor.saving') : t('skills.editor.save')}
              </Button>
            </>
          ) : null}
          <Menu trigger={<IconButton disabled={update.isPending} label={t('skills.editor.actions')}><MoreHorizontal size={18} /></IconButton>}>
            {actions}
          </Menu>
        </div>
      </header>

      {about}

      <Card>
        <CardHeader title={t('skills.editor.body')} description={t('skills.editor.body.description')} icon={<ScrollText size={16} />} />
        <div className="h-[28rem] border-t border-line">{instructions}</div>
      </Card>

      {more}

      {dialogs}
    </div>
  )
}

/** How this skill behaves differently between the two CLIs. */
function CompatCard({ notes }: { notes: SkillCompatNote[] }) {
  const t = useTranslate()
  return (
    <Card>
      <CardHeader title={t('skills.compat.title')} description={t('skills.compat.description')} icon={<TriangleAlert size={16} />} />
      <CardBody className="flex flex-col gap-2">
        {notes.map((note) => (
          <Banner key={`${note.code}:${note.field ?? ''}`} tone={note.code === 'runs_scripts' ? 'caution' : 'info'}>
            {t(`skills.compat.${note.code}`, { field: note.field ?? '' })}
          </Banner>
        ))}
      </CardBody>
    </Card>
  )
}

function DestinationSelect({
  destinations,
  value,
  onChange,
}: {
  destinations: SkillDestination[]
  value: string
  onChange: (value: string) => void
}) {
  const t = useTranslate()
  return (
    <ProjectSelector
      label={t('skills.field.destination')}
      value={value}
      onChange={onChange}
      options={destinations}
    />
  )
}

function CopyDialog({
  open,
  onClose,
  skill,
  destinations,
}: {
  open: boolean
  onClose: () => void
  skill: LibrarySkillDetailDto
  destinations: SkillDestination[]
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const duplicate = useDuplicateLibrarySkill()
  const [name, setName] = useState(`${skill.name}-copy`.slice(0, 64))
  const [target, setTarget] = useState(destinations[0]?.value ?? '')
  const destination = destinations.find((entry) => entry.value === target)

  return (
    <SkillDialog
      open={open}
      onClose={() => { duplicate.reset(); onClose() }}
      title={t('skills.duplicate.title', { name: skill.name })}
      submitLabel={duplicate.isPending ? t('skills.duplicate.pending') : t('skills.duplicate.submit')}
      busy={duplicate.isPending}
      canSubmit={destination !== undefined && skillNameSchema.safeParse(name).success}
      onSubmit={() =>
        destination &&
        duplicate.mutate(
          { id: skill.id, name, scope: destination.scope, projectId: destination.projectId },
          { onSuccess: (created) => { onClose(); navigate(`/skills/${created.id}`) } },
        )
      }
    >
      <NameField value={name} onChange={setName} />
      <DestinationSelect destinations={destinations} value={target} onChange={setTarget} />
      {errorOf(duplicate.error) ? <Banner>{errorOf(duplicate.error)}</Banner> : null}
    </SkillDialog>
  )
}

/** Changing scope also changes visibility: all conversations or one project. */
function MoveDialog({
  open,
  onClose,
  skill,
  destinations,
}: {
  open: boolean
  onClose: () => void
  skill: LibrarySkillDetailDto
  destinations: SkillDestination[]
}) {
  const t = useTranslate()
  const update = useUpdateLibrarySkill()
  const [target, setTarget] = useState(destinations[0]?.value ?? '')
  const destination = destinations.find((entry) => entry.value === target)

  return (
    <SkillDialog
      open={open}
      onClose={() => { update.reset(); onClose() }}
      title={t('skills.move.title', { name: skill.name })}
      submitLabel={update.isPending ? t('skills.move.pending') : t('skills.move.submit')}
      busy={update.isPending}
      canSubmit={destination !== undefined}
      onSubmit={() =>
        destination &&
        update.mutate(
          { id: skill.id, scope: destination.scope, projectId: destination.projectId },
          { onSuccess: onClose },
        )
      }
    >
      <p className="text-sm text-ink-faint">{t('skills.move.description')}</p>
      <DestinationSelect destinations={destinations} value={target} onChange={setTarget} />
      {errorOf(update.error) ? <Banner>{errorOf(update.error)}</Banner> : null}
    </SkillDialog>
  )
}
