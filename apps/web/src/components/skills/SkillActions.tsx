import { CirclePause, CirclePlay, Copy, Download, FolderInput, Pencil, Power, RefreshCw, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { skillNameSchema, type LibrarySkillDto } from '@sillage/protocol'
import { refusalOf } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { exportUrl, useDeleteLibrarySkill, useDuplicateLibrarySkill, useUpdateLibrarySkill } from '../../lib/skill-library'
import { usePhoneLayout } from '../../lib/viewport'
import { ProjectSelector } from '../ProjectSelector'
import { ConfirmDialog, PageNotice, type ContextMenuItem, type MenuItem, type MenuSeparator } from '../ui'
import type { SkillDestination, useSkillPermissions } from './permissions'
import { NameField, SkillDialog, useNameMissing } from './SkillDialog'
import { UpdateDialog } from './UpdateDialog'

/** Where a skill of this scope is listed. */
export const skillHome = (skill: Pick<LibrarySkillDto, 'scope' | 'projectId'>): string =>
  skill.scope === 'global' ? '/settings/skills' : `/p/${skill.projectId}?section=skills`

/**
 * What one does with a whole skill, from its line or its page: switch it off, update, export,
 * duplicate, move, delete. The menu entries are drawn by whichever menu asks, the windows stand
 * beside it so that they outlive it.
 */
export function useSkillActions(skill: LibrarySkillDto, permissions: ReturnType<typeof useSkillPermissions>, { dirty = false, onDeleted }: {
  /** Something typed is not saved: it would not follow a move. */
  dirty?: boolean
  onDeleted?: () => void
} = {}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateLibrarySkill()
  const remove = useDeleteLibrarySkill()
  const [dialog, setDialog] = useState<'duplicate' | 'move' | 'delete' | 'update' | null>(null)
  const canWrite = permissions.canWrite(skill.scope, skill.projectId)
  const elsewhere = permissions.destinations.filter(
    (destination) => destination.scope !== skill.scope || destination.projectId !== skill.projectId,
  )
  const toggle = () => update.mutate({ id: skill.id, enabled: !skill.enabled })
  const close = () => { remove.reset(); setDialog(null) }

  const items = (Item: typeof MenuItem | typeof ContextMenuItem, Separator: typeof MenuSeparator, { row = false, onOpen }: { row?: boolean; onOpen?: () => void } = {}): ReactNode => <>
    {onOpen ? <Item icon={<Pencil size={14} />} onSelect={onOpen}>{t(canWrite ? 'skills.desk.edit' : 'skills.desk.open')}</Item> : null}
    {row && skill.updateAvailable ? <Item icon={<RefreshCw size={14} />} onSelect={() => setDialog('update')}>{t('skills.update.review')}</Item> : null}
    {canWrite && !row ? (
      <Item icon={phone ? <Power size={15} /> : skill.enabled ? <CirclePause size={14} /> : <CirclePlay size={14} />} onSelect={toggle}>
        {t(skill.enabled ? 'skills.action.disable' : 'skills.action.enable')}
      </Item>
    ) : null}
    <Item icon={<Download size={phone ? 15 : 14} />} onSelect={() => { window.location.href = exportUrl(skill.id) }}>
      {t('skills.action.export')}
    </Item>
    <Item icon={<Copy size={phone ? 15 : 14} />} disabled={permissions.destinations.length === 0} onSelect={() => setDialog('duplicate')}>
      {t('skills.action.duplicate')}
    </Item>
    {canWrite ? (
      <>
        <Item icon={<FolderInput size={phone ? 15 : 14} />} disabled={elsewhere.length === 0 || dirty} onSelect={() => setDialog('move')}>
          {t('skills.action.move')}
        </Item>
        <Separator />
        <Item icon={<Trash2 size={phone ? 15 : 14} />} tone="critical" onSelect={() => setDialog('delete')}>
          {t('skills.action.delete')}
        </Item>
      </>
    ) : null}
  </>

  const dialogs = <>
    {phone || dialog === 'duplicate' ? <CopyDialog open={dialog === 'duplicate'} onClose={close} skill={skill} destinations={permissions.destinations} /> : null}
    {phone || dialog === 'move' ? <MoveDialog open={dialog === 'move'} onClose={close} skill={skill} destinations={elsewhere} /> : null}
    {phone || dialog === 'update' ? <UpdateDialog open={dialog === 'update'} onClose={close} skill={skill} canWrite={canWrite} /> : null}
    <ConfirmDialog
      open={dialog === 'delete'}
      onOpenChange={(open) => { if (!open) close() }}
      title={t('skills.delete.title', { name: skill.name })}
      confirmLabel={t('skills.delete.confirm')}
      tone="critical"
      busy={remove.isPending}
      onConfirm={() => remove.mutate(skill.id, { onSuccess: () => { close(); onDeleted?.() } })}
    >
      {t('skills.delete.body')}
      {remove.error && !phone ? <PageNotice box tone="critical">{remove.error.message}</PageNotice> : null}
    </ConfirmDialog>
  </>

  return { canWrite, items, dialogs, toggle, review: () => setDialog('update'), remove: () => setDialog('delete'), switching: update }
}

function CopyDialog({
  open,
  onClose,
  skill,
  destinations,
}: {
  open: boolean
  onClose: () => void
  skill: LibrarySkillDto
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
      width="question"
      submitLabel={duplicate.isPending ? t('skills.duplicate.pending') : t('skills.duplicate.submit')}
      busy={duplicate.isPending}
      missing={useNameMissing(name)}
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
      <DestinationField destinations={destinations} value={target} onChange={setTarget} />
      <Refused error={refusalOf(duplicate.error)} />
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
  skill: LibrarySkillDto
  destinations: SkillDestination[]
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateLibrarySkill()
  const [target, setTarget] = useState(destinations[0]?.value ?? '')
  const destination = destinations.find((entry) => entry.value === target)

  return (
    <SkillDialog
      open={open}
      onClose={() => { update.reset(); onClose() }}
      title={t('skills.move.title', { name: skill.name })}
      width="question"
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
      {phone ? <p className="text-sm text-ink-faint">{t('skills.move.description')}</p> : null}
      <DestinationField destinations={destinations} value={target} onChange={setTarget} />
      <Refused error={refusalOf(update.error)} />
    </SkillDialog>
  )
}

/** Where a skill goes: all projects, or one of those the person owns. */
export function DestinationField({ destinations, value, onChange, disabled }: {
  destinations: SkillDestination[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const t = useTranslate()
  return <ProjectSelector label={t('skills.field.destination')} hint={t('skills.move.description')} value={value} onChange={onChange} options={destinations} disabled={disabled} />
}

/** Why the window could not do it, inside it. */
export function Refused({ error }: { error: string | null }) {
  if (!error) return null
  return <PageNotice box tone="critical">{error}</PageNotice>
}
