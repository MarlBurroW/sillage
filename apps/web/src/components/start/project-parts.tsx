import { FileText, Folder, Folders, Lock, Pencil, Users } from 'lucide-react'
import { useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import type { ProjectChoices, ProjectVisibility } from '../../lib/new-project'
import { DirectoryPicker } from '../windows'
import { Count, Tooltip, cx } from '../ui'
import { ChoiceTip, QuietChoice } from './QuietChoice'
import './start.css'

/** What follows from the first line, written where it will be: read as text, changed as a field. */
export function InlineField({ label, shown, detail, code = false, value, onChange, placeholder }: {
  label: string
  /** The words before it, when its place does not say what it is. */
  shown?: string
  detail: string
  code?: boolean
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <Tooltip label={<ChoiceTip label={label} detail={detail} />}>
      <label className="start-inline">
        {shown ? <span aria-hidden="true" className="text-ink-faint">{shown}</span> : null}
        <input {...fieldAttributes(code ? 'code' : 'prose')} type="text" autoComplete="off" aria-label={label} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={cx(code && 'font-mono')} />
        <Pencil size={12} aria-hidden="true" />
      </label>
    </Tooltip>
  )
}

/** A folder, which opens the window that finds another. */
export function FolderKey({ icon = <Folder size={14} />, label, detail, text, path, mayCome, onPick }: {
  icon?: ReactNode
  label: string
  detail: string
  text: string
  path: string
  /** Where projects go: Sillage makes it with the first of them. */
  mayCome?: boolean
  onPick: (path: string) => void
}) {
  const [open, setOpen] = useState(false)
  return <>
    <Tooltip label={<ChoiceTip label={label} detail={detail} />} disabled={open}>
      <button type="button" aria-haspopup="dialog" aria-label={text === label ? label : `${label}, ${text}`} onClick={() => setOpen(true)} className={cx('start-choice', text !== label && 'font-mono')}>
        {icon}
        <span className="truncate">{text}</span>
      </button>
    </Tooltip>
    <DirectoryPicker title={label} mayCome={mayCome} open={open} onOpenChange={setOpen} initialPath={path} onConfirm={onPick} />
  </>
}

/** The other folders of the project, at the end of the quiet row. */
export function LinksKey({ count, ...props }: { count: number } & Omit<ComponentPropsWithRef<'button'>, 'children'>) {
  const t = useTranslate()
  return (
    <Tooltip label={<ChoiceTip label={t('project.folders.title')} detail={t('start.new.links.detail')} />}>
      <button type="button" {...props} className="start-choice">
        <Folders size={14} aria-hidden="true" />
        <span className="truncate">{t('project.folders.title')}</span>
        {count ? <Count>{count}</Count> : null}
      </button>
    </Tooltip>
  )
}

type InstructionsModeChoice = ProjectChoices['instructionsMode']
const RULES: InstructionsModeChoice[] = ['auto', 'sillage', 'repo']
const VISIBILITIES: ProjectVisibility[] = ['private', 'shared']

/** What every new project is asked, as two keys: who sees it, and where its instructions live. */
export function ProjectChoiceKeys({ choices, instructions = true }: {
  choices: ProjectChoices
  /** A project that comes with its own has nothing to choose. */
  instructions?: boolean
}) {
  const t = useTranslate()
  const shared = useCapability('sharedProjects')
  const { visibility, instructionsMode } = choices
  const icon = (value: ProjectVisibility, size: number) => (value === 'private' ? <Lock size={size} /> : <Users size={size} />)
  return <>
    {shared ? (
      <QuietChoice data-start-visibility="" icon={icon(visibility, 14)} label={t('project.settings.visibility')} text={t(`project.visibility.${visibility}`)} value={visibility}
        options={VISIBILITIES.map((value) => ({ value, label: t(`project.visibility.${value}`), hint: t(`project.visibility.${value}.hint`), icon: icon(value, 16) }))}
        onPick={(next) => choices.setVisibility(next as ProjectVisibility)} />
    ) : null}
    {instructions ? (
      <QuietChoice data-start-rules="" icon={<FileText size={14} />} label={t('instructions.mode')} text={t(`start.new.rules.${instructionsMode}`)} value={instructionsMode}
        options={RULES.map((value) => ({ value, label: t(`instructions.mode.${value}`), about: t(`instructions.mode.${value}.hint`) }))}
        onPick={(next) => choices.setInstructionsMode(next as InstructionsModeChoice)} />
    ) : null}
  </>
}
