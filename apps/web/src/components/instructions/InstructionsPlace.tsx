import type { InstructionsMode } from '@sillage/protocol'
import { FileCode, FileText } from 'lucide-react'
import { useState } from 'react'
import { useTranslate, type MessageKey, type MessageParams } from '../../lib/i18n'
import {
  useGlobalInstructions,
  useInstructionsPlace,
  usePersonalInstructions,
  useProjectInstructions,
  useUpdateProjectInstructions,
  type InstructionsPlace,
} from '../../lib/instructions'
import { LAYER_ICONS, LayerCard, LayerCards, instructionsSettingsPath, linesLabel, type InstructionsLayer } from './layers'
import { Logo } from '../Logo'
import { ChoiceList, ConfirmDialog, IconButton, type Choice } from '../ui'

/**
 * Where instructions live, recognisable before reading: the Sillage mark for database rows, a code
 * file for the repository's own file. Same shape everywhere it appears, so the mode is learnt once.
 */
function InstructionsPlaceIcon({ mode, size = 14, className }: { mode: InstructionsMode; size?: number; className?: string }) {
  return mode === 'sillage' ? <Logo size={size} className={className} /> : <FileCode size={size} className={className} />
}

/** Icon for a project's current place; the plain document while it loads, as before modes showed. */
export function ProjectInstructionsIcon({ projectId, size = 14, className }: { projectId: string; size?: number; className?: string }) {
  const place = useInstructionsPlace(projectId)
  return place ? <InstructionsPlaceIcon mode={place.mode} size={size} className={className} /> : <FileText size={size} className={className} />
}

/** The name of a button that shows that icon alone: it says in words what the icon does. */
export function useInstructionsName(projectId: string | undefined): string {
  const t = useTranslate()
  const place = useInstructionsPlace(projectId)
  return place ? t('conversation.instructions.place', { place: instructionsPlaceLabel(t, place) }) : t('conversation.instructions')
}

/** Toolbar button showing, before any click, where an added instruction would go. */
export function InstructionsButton({ projectId, onOpen }: { projectId: string; onOpen: () => void }) {
  return (
    <IconButton label={useInstructionsName(projectId)} onClick={onOpen}>
      <ProjectInstructionsIcon projectId={projectId} size={18} />
    </IconButton>
  )
}

/** Names the repository file: the mode is only clear once one knows which file the agents read. */
function instructionsPlaceLabel(t: (key: MessageKey, params?: MessageParams) => string, place: InstructionsPlace) {
  return place.mode === 'sillage' ? t('instructions.place.sillage') : t('instructions.place.repo', { file: place.file })
}

/**
 * Every layer an agent receives on this project, as cards in the order it reads them. In the dialog
 * the cards pick the layer edited below; on the project page, where the editor is the project's,
 * the other cards lead to their settings.
 */
export function InstructionsSummary({ projectId, selected, onSelect }: {
  projectId: string
  selected: InstructionsLayer
  /** Absent where only the project layer is edited: the other cards then link to their settings. */
  onSelect?: (layer: InstructionsLayer) => void
}) {
  const t = useTranslate()
  const { data: project } = useProjectInstructions(projectId)
  const { data: personal } = usePersonalInstructions()
  const { data: global } = useGlobalInstructions()
  const place = useInstructionsPlace(projectId)
  const [changing, setChanging] = useState(false)
  const choose = (layer: InstructionsLayer) => (onSelect ? () => onSelect(layer) : undefined)
  const elsewhere = (layer: 'personal' | 'global') => (onSelect ? undefined : instructionsSettingsPath(layer))

  return (
    <>
      <LayerCards label={t('instructions.section.title')}>
        <LayerCard icon={LAYER_ICONS.global} label={t('instructions.tab.global')} status={linesLabel(t, global?.content)}
          selected={selected === 'global'} onSelect={choose('global')} to={elsewhere('global')}
          locked={global && !global.canEdit ? t('instructions.place.adminOnly') : undefined} />
        <LayerCard icon={LAYER_ICONS.personal} label={t('instructions.tab.personal')} status={linesLabel(t, personal?.content)}
          selected={selected === 'personal'} onSelect={choose('personal')} to={elsewhere('personal')} />
        {/* Where the project keeps them is its state: the place's icon, then Sillage or the file's name. */}
        <LayerCard icon={LAYER_ICONS.project} label={t('instructions.tab.project')} selected={selected === 'project'} onSelect={choose('project')}
          status={place ? <><InstructionsPlaceIcon mode={place.mode} size={12} className="shrink-0" /><span className="truncate">{place.mode === 'sillage' ? t('instructions.place.sillage.short') : place.file}</span></> : null}
          aside={project?.canEdit ? <button type="button" onClick={() => setChanging(true)} className="text-xs text-accent hover:underline">{t('instructions.place.change')}</button> : null} />
      </LayerCards>
      {project ? <ModeDialog projectId={projectId} open={changing} onOpenChange={setChanging} mode={project.mode} /> : null}
    </>
  )
}

/** Changing the place changes what agents receive: a dialog explains both before applying. */
function ModeDialog({ projectId, open, onOpenChange, mode }: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: InstructionsMode
}) {
  const t = useTranslate()
  const update = useUpdateProjectInstructions(projectId)
  const [chosen, setChosen] = useState<InstructionsMode | null>(null)
  const value = chosen ?? mode
  const options: Choice<InstructionsMode>[] = [
    { value: 'sillage', label: t('instructions.mode.sillage'), hint: t('instructions.mode.sillage.hint'), icon: <InstructionsPlaceIcon mode="sillage" /> },
    { value: 'repo', label: t('instructions.mode.repo'), hint: t('instructions.mode.repo.hint'), icon: <InstructionsPlaceIcon mode="repo" /> },
  ]
  const close = (next: boolean) => { onOpenChange(next); if (!next) setChosen(null) }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={close}
      title={t('instructions.place.changeTitle')}
      confirmLabel={t('instructions.place.apply')}
      confirmDisabled={value === mode}
      busy={update.isPending}
      onConfirm={() => update.mutate({ mode: value }, { onSuccess: () => close(false) })}
    >
      <ChoiceList label={t('instructions.mode')} value={value} options={options} onChange={setChosen} wrapHints />
      <p className="text-xs text-ink-faint">{t('instructions.dialog.timing')}</p>
    </ConfirmDialog>
  )
}
