import { FileArchive, FilePlus2, FolderInput, HardDrive, Library, Plus } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { skillDescriptionSchema, skillNameSchema, type LibrarySkillScope } from '@sillage/protocol'
import { ApiRequestError, refusalOf } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { useCreateLibrarySkill, useImportLibrarySkill } from '../../lib/skill-library'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, Button, IconButton, Menu, MenuItem, MenuSeparator, PageNotice, ScreenButton } from '../ui'
import { CatalogDialog } from './CatalogDialog'
import { LocalSkillsDialog } from './LocalSkillsDialog'
import { useSkillPermissions } from './permissions'
import { DestinationField } from './SkillActions'
import { DescriptionField, NameField, SkillDialog, useNameMissing } from './SkillDialog'

/** Import data recoverable by choosing another name after name rejection. */
const RENAMEABLE = new Set(['skill_name_taken', 'skill_name_invalid', 'skill_directory_exists'])

/**
 * Every way to add skills: write one, find one in a catalogue, take one of the machine, import an
 * archive or a folder. The button stands in the bar of the library's page and over the list of a project.
 */
export function AddSkillMenu({ scope, projectId, onDiscover }: { scope: LibrarySkillScope; projectId: string | null; /** A phone has no room for the tabs beside the button: its menu leads to one. */ onDiscover?: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const importSkill = useImportLibrarySkill()
  const phone = usePhoneLayout()
  const Trigger = scope === 'global' ? ScreenButton : IconButton
  const archiveInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const [creating, setCreating] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const [cataloging, setCataloging] = useState(false)
  /** Retain files after name rejection for retry with another name. */
  const [renaming, setRenaming] = useState<File[] | null>(null)
  const [name, setName] = useState('')
  const refused = importSkill.isError && renaming === null
  const missing = useNameMissing(name)

  const runImport = (files: File[], rename?: string) => {
    importSkill.mutate(
      { target: { scope, projectId, name: rename }, files },
      {
        onSuccess: (skill) => {
          setRenaming(null)
          navigate(`/skills/${skill.id}`)
        },
        onError: (error) => {
          if (error instanceof ApiRequestError && RENAMEABLE.has(error.code)) setRenaming(files)
        },
      },
    )
  }

  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])]
    event.target.value = ''
    if (files.length > 0) runImport(files)
  }
  const inputs = <>
    <input ref={archiveInput} type="file" accept=".zip,.skill" hidden onChange={picked} />
    {/* React lacks webkitdirectory typing, so set the attribute manually. */}
    <input ref={folderInput} type="file" hidden onChange={picked} {...{ webkitdirectory: '' }} />
  </>
  const windows = <>
    {phone || creating ? <NewSkillDialog open={creating} onClose={() => setCreating(false)} scope={scope} projectId={projectId} /> : null}
    <LocalSkillsDialog open={browsing} onClose={() => setBrowsing(false)} scope={scope} projectId={projectId} />
    {cataloging ? <CatalogDialog open onClose={() => setCataloging(false)} scope={scope} projectId={projectId} /> : null}

    <SkillDialog
      open={renaming !== null}
      onClose={() => { setRenaming(null); importSkill.reset() }}
      title={t('skills.import.rename.title')}
      submitLabel={t('skills.import.rename.submit')}
      busy={importSkill.isPending}
      missing={missing}
      canSubmit={skillNameSchema.safeParse(name).success}
      onSubmit={() => renaming && runImport(renaming, name)}
    >
      {refusalOf(importSkill.error) ? <PageNotice box>{refusalOf(importSkill.error)}</PageNotice> : null}
      <NameField value={name} onChange={setName} />
    </SkillDialog>
  </>

  // The fields first: what holds the button lines its last child up with the rows.
  if (!phone) return <>
    {inputs}
    <Menu trigger={scope === 'global'
      ? <Button size="sm" icon={<Plus size={16} />} busy={importSkill.isPending}>{t('skills.add.action')}</Button>
      : <Button size="low" variant="ghost" icon={<Plus size={14} />} busy={importSkill.isPending}>{t('skills.add.action')}</Button>}>
      <MenuItem icon={<FilePlus2 size={14} />} onSelect={() => setCreating(true)}>{t('skills.add.new')}</MenuItem>
      <MenuItem icon={<Library size={14} />} onSelect={() => setCataloging(true)}>{t('skills.add.catalog')}</MenuItem>
      <MenuItem icon={<HardDrive size={14} />} onSelect={() => setBrowsing(true)}>{t('skills.add.local')}</MenuItem>
      <MenuSeparator />
      <MenuItem icon={<FileArchive size={14} />} onSelect={() => archiveInput.current?.click()}>{t('skills.add.archive')}</MenuItem>
      <MenuItem icon={<FolderInput size={14} />} onSelect={() => folderInput.current?.click()}>{t('skills.add.folder')}</MenuItem>
    </Menu>
    {windows}
    {/* The files were chosen in a window of the system: nothing on the page is left to say it under. */}
    <SkillDialog open={refused} width="question" hideCancel title={t('skills.desk.importRefused')} submitLabel={t('common.close')} busy={false}
      onClose={() => importSkill.reset()} onSubmit={() => importSkill.reset()}>
      <p>{refusalOf(importSkill.error) ?? importSkill.error?.message}</p>
    </SkillDialog>
  </>

  return (
    <div className="flex flex-col items-end gap-2">
      <Menu
        trigger={
          // The global library's stands in the bar, a project's beside the heading of its list.
          <Trigger label={t('skills.add.action')} aria-busy={importSkill.isPending || undefined} disabled={importSkill.isPending}><Plus size={scope === 'global' ? undefined : 15} /></Trigger>
        }
      >
        {onDiscover ? <MenuItem icon={<Library size={15} />} onSelect={onDiscover}>
          {t('skills.tabs.discover')}
        </MenuItem> : null}
        <MenuItem icon={<FilePlus2 size={15} />} onSelect={() => setCreating(true)}>
          {t('skills.add.new')}
        </MenuItem>
        <MenuItem icon={<FileArchive size={15} />} onSelect={() => archiveInput.current?.click()}>
          {t('skills.add.archive')}
        </MenuItem>
        <MenuItem icon={<FolderInput size={15} />} onSelect={() => folderInput.current?.click()}>
          {t('skills.add.folder')}
        </MenuItem>
        {!onDiscover ? <MenuItem icon={<Library size={15} />} onSelect={() => setCataloging(true)}>
          {t('skills.add.catalog')}
        </MenuItem> : null}
        <MenuItem icon={<HardDrive size={15} />} onSelect={() => setBrowsing(true)}>
          {t('skills.add.local')}
        </MenuItem>
      </Menu>

      {inputs}

      {refused ? <div className={scope === 'global' ? 'absolute inset-x-3 top-full' : undefined}><Banner>{refusalOf(importSkill.error)}</Banner></div> : null}

      {windows}
    </div>
  )
}

function NewSkillDialog({
  open,
  onClose,
  scope,
  projectId,
}: {
  open: boolean
  onClose: () => void
  scope: LibrarySkillScope
  projectId: string | null
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const create = useCreateLibrarySkill()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const phone = usePhoneLayout()
  const missing = useNameMissing(name)
  // Larger screens ask where it goes, the page it was opened from being the first answer.
  const { destinations } = useSkillPermissions()
  const [target, setTarget] = useState(scope === 'global' ? 'global' : projectId ?? '')
  const into = destinations.find(({ value }) => value === target) ?? { scope, projectId }
  const valid = skillNameSchema.safeParse(name).success && skillDescriptionSchema.safeParse(description).success

  const close = () => {
    setName('')
    setDescription('')
    create.reset()
    onClose()
  }

  return (
    <SkillDialog
      open={open}
      onClose={close}
      title={t('skills.new.title')}
      submitLabel={create.isPending ? t('skills.new.pending') : t('skills.new.submit')}
      busy={create.isPending}
      canSubmit={valid}
      missing={missing ?? (!description.trim() && { text: t('skills.desk.needsDescription'), field: 'description' })}
      onSubmit={() =>
        create.mutate(
          { scope: into.scope, projectId: into.projectId, name, description: description.trim(), body: t('skills.new.template') },
          { onSuccess: (skill) => { close(); navigate(`/skills/${skill.id}`) } },
        )
      }
    >
      {phone ? <NameField value={name} onChange={setName} /> : (
        <div className="grid grid-cols-2 gap-4">
          <NameField value={name} onChange={setName} />
          <DestinationField destinations={destinations} value={target} onChange={setTarget} />
        </div>
      )}
      <DescriptionField
        label={t('skills.field.description')}
        hint={t('skills.field.description.hint')}
        value={description}
        onChange={setDescription}
      />
      {refusalOf(create.error) ? <PageNotice box tone="critical">{refusalOf(create.error)}</PageNotice> : null}
    </SkillDialog>
  )
}
