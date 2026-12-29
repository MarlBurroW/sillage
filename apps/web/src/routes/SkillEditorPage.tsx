import { BookOpen, Ellipsis, Save, TriangleAlert, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type { LibrarySkillDetailDto, SkillCompatNote } from '@sillage/protocol'
import { isNotFound, PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import { CodeEditor } from '../components/panel/CodeEditor'
import { BarRow } from '../components/phone/PhoneScreen'
import { useSkillPermissions } from '../components/skills/permissions'
import { skillHome, useSkillActions } from '../components/skills/SkillActions'
import { DescriptionField, NameField } from '../components/skills/SkillDialog'
import { SkillFiles } from '../components/skills/SkillFiles'
import { SkillBadges } from '../components/skills/SkillList'
import { SkillPage } from '../components/skills/SkillPage'
import { useSkillEditor, type SkillEditor as SkillDraft } from '../components/skills/use-skill-editor'
import { Banner, Button, Card, CardBody, CardHeader, Menu, MenuItem, MenuSeparator, Screen, ScreenButton, ScreenHeader, ScrollArea, TabStrip } from '../components/ui'
import { refusalOf } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { useLibrarySkill } from '../lib/skill-library'
import { shortCommit } from '../lib/skill-sources'
import { usePhoneLayout } from '../lib/viewport'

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
  const { data: skill, isLoading, error, refetch } = useLibrarySkill(skillId)
  const permissions = useSkillPermissions()
  const phone = usePhoneLayout()

  if (isLoading) return <PageLoading label={t('skills.editor.loading')} />
  if (!skill) return !phone && error && !isNotFound(error) ? <PageLoadError retry={refetch} />
    : <PageNotFound title={t('skills.editor.notFound')} back={{ to: '/settings/skills', label: t('skills.editor.backGlobal') }} />
  // Remount for each skill: drafts must not carry over to the next.
  return <SkillEditor key={skill.id} skill={skill} permissions={permissions} />
}

function SkillEditor({ skill, permissions }: { skill: LibrarySkillDetailDto; permissions: ReturnType<typeof useSkillPermissions> }) {
  const editor = useSkillEditor(skill, permissions.canWrite(skill.scope, skill.projectId))
  const props = { skill, permissions, editor }
  return usePhoneLayout() ? <PhoneSkill {...props} /> : <SkillPage {...props} />
}

function PhoneSkill({ skill, permissions, editor: skillEditor }: {
  skill: LibrarySkillDetailDto
  permissions: ReturnType<typeof useSkillPermissions>
  editor: SkillDraft
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const home = skillHome(skill)
  const { current, draft, setDraft, editor, dirty, valid, save, discard, update } = skillEditor
  const actions = useSkillActions(skill, permissions, { dirty, onDeleted: () => navigate(skill.scope === 'global' ? home : `/p/${skill.projectId}`) })
  const { canWrite, switching } = actions
  const busy = update.isPending || switching.isPending
  const saved = update.isSuccess || switching.isSuccess
  const failure = refusalOf(update.error) ?? refusalOf(switching.error)
  // The instructions have the screen to themselves, and the rest another.
  const [part, setPart] = useState<'about' | 'body'>('about')
  const above = usePhoneBack({ to: home })
  const waiting = useWaitingElsewhere()

  const origin = skill.origin ? (
    <p className="font-mono text-xs text-ink-faint">
      {t('skills.editor.origin', {
        source: skill.origin.sourceName ?? t('skills.editor.origin.removed'),
        path: skill.origin.path || '/',
        commit: shortCommit(skill.origin.commit),
      })}
    </p>
  ) : null
  const about = <>
    {skill.updateAvailable ? (
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-accent/40 bg-accent-wash px-3 py-2 text-sm">
        <span className="min-w-0 flex-1">{t('skills.update.available', { source: skill.origin?.sourceName ?? '' })}</span>
        <Button size="sm" variant="secondary" onClick={actions.review}>
          {t('skills.update.review')}
        </Button>
      </div>
    ) : null}
    {skill.problem ? <Banner>{t(`skills.problem.${skill.problem}.detail`)}</Banner> : null}
    {!skill.enabled ? <Banner tone="info">{t('skills.editor.disabled')}</Banner> : null}
    {!canWrite ? <Banner tone="info">{t('skills.editor.readonly')}</Banner> : null}
    {saved && !dirty ? <p role="status" className="text-sm text-positive">{t('settings.saved')}</p> : null}
    {failure ? <Banner>{failure}</Banner> : null}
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
      initial={current.body}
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

    <SkillFiles skill={skill} canWrite={canWrite} editor={skillEditor} />
  </>

  return (
    <Screen>
      <ScreenHeader flow lined={part === 'body'} title={skill.name} detail={<span className="truncate">{t('skills.editor.invocation', { name: skill.name })}</span>} back={above} waiting={waiting}
        actions={<>
          {canWrite ? <ScreenButton label={t('skills.editor.save')} aria-busy={busy || undefined} disabled={!dirty || !valid || busy} onClick={save} className={dirty && valid ? 'text-accent' : undefined}><Save /></ScreenButton> : null}
          <Menu trigger={<ScreenButton label={t('skills.editor.actions')} disabled={busy}><Ellipsis /></ScreenButton>}>
            {dirty ? <MenuItem icon={<Undo2 size={15} />} onSelect={discard}>{t('skills.editor.discard')}</MenuItem> : null}
            {actions.items(MenuItem, MenuSeparator)}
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
      {actions.dialogs}
    </Screen>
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
