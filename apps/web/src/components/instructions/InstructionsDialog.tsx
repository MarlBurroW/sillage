import { MEMORY_INDEX_FILE } from '@sillage/protocol'
import { Brain, History, Lock, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useGlobalInstructions, usePersonalInstructions } from '../../lib/instructions'
import { useMemoryBrowser, useProjectMemory } from '../../lib/memory'
import { usePhoneLayout } from '../../lib/viewport'
import { PhoneMemory } from '../phone/PhoneMemory'
import { ProjectText } from '../project/ProjectInstructionsTab'
import { Button, GroupHead, IconButton, NoMatch, PageNotice, PageState, StripSearch } from '../ui'
import * as Sheet from '../ui/Sheet'
import { GlobalText, PersonalText } from './DeskInstructions'
import { GlobalInstructions, PersonalInstructions, ProjectInstructions, type Drafts } from './Instructions'
import { InstructionsSummary } from './InstructionsPlace'
import { LAYER_ICONS, LayerCard, LayerCards, MEMORY_ICON, linesLabel, type InstructionsLayer } from './layers'
import { AddNote, MemoryChanges, MemoryNotes } from './MemoryNotes'

interface WindowProps {
  projectId: string | null
  tab: InstructionsLayer
  onTab: (tab: InstructionsLayer) => void
  drafts: Drafts
  /** Something typed is not saved. */
  writing: boolean
}

/**
 * What an agent is told, without leaving its conversation. The project comes first, being the context
 * one checks while working; a personal discussion has its memory in that place.
 */
export function InstructionsDialog({ open, onOpenChange, projectId }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string | null
}) {
  const [tab, setTab] = useState<InstructionsLayer>('project')
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      {open ? <Shown projectId={projectId} tab={tab} onTab={setTab} /> : null}
    </Sheet.Root>
  )
}

/**
 * One draft for each tab, and for each file of the project: going to read another loses nothing of
 * what is being written, nor does a window made narrow. They end with it, closed.
 */
function Shown(props: Omit<WindowProps, 'drafts' | 'writing'>) {
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(() => new Map())
  const drafts: Drafts = {
    get: (key) => texts.get(key),
    set: (key, text) => setTexts((all) => new Map(all).set(key, text)),
    delete: (key) => setTexts((all) => all.has(key) ? new Map([...all].filter(([other]) => other !== key)) : all),
  }
  const Window = usePhoneLayout() ? PhoneWindow : DeskWindow
  return <Window {...props} drafts={drafts} writing={texts.size > 0} />
}

function useTitle(projectId: string | null) {
  const t = useTranslate()
  return {
    title: t(projectId ? 'instructions.dialog.title' : 'discussions.context'),
    hint: <>{t(projectId ? 'instructions.dialog.description' : 'discussions.memory.description')}<br /><br />{t('instructions.dialog.timing')}</>,
  }
}

const LAYERS: InstructionsLayer[] = ['project', 'personal', 'global']
const HEIGHT = 'min-h-[max(12rem,min(24rem,calc(100dvh-24rem)))]'

/** A tab each, drawn as in the settings. */
function DeskWindow({ projectId, tab, onTab, drafts, writing }: WindowProps) {
  const t = useTranslate()
  const locked = useGlobalInstructions().data?.canEdit === false
  return (
    <Sheet.Content width="parts" dirty={writing} aria-describedby={undefined}>
      <Sheet.Header {...useTitle(projectId)} tab={tab} onTab={onTab}
        tabs={LAYERS.map((value) => ({ value, label: t(value === 'project' && !projectId ? 'memory.title' : `instructions.tab.${value}`) }))} />
      <Sheet.Body key={tab} className="flex flex-col gap-4">
        {tab === 'personal' ? <PersonalText drafts={drafts} className={HEIGHT} />
          : tab === 'global' ? <>
            {locked ? <PageNotice box tone="info" icon={<Lock size={16} className="text-ink-faint" />}>{t('instructions.global.readonly')}</PageNotice> : null}
            <GlobalText drafts={drafts} className={HEIGHT} />
          </>
            : projectId ? <ProjectText projectId={projectId} drafts={drafts} className={HEIGHT} /> : <DiscussionMemory />}
      </Sheet.Body>
    </Sheet.Content>
  )
}

/** The memory of the personal discussions, as on its own page. */
function DiscussionMemory() {
  const t = useTranslate()
  const memory = useProjectMemory(null)
  const { files, query, search } = useMemoryBrowser(memory.data?.files)
  const [over, setOver] = useState<'add' | 'changes' | null>(null)
  const count = memory.data?.files.length
  return (
    <section aria-label={t('project.memory.notes')} className="desk-group">
      <GroupHead title={t('project.memory.notes')} count={count || undefined} hint={t('memory.personal.hint')} action={<>
        <StripSearch label={t('memory.search')} value={query} onChange={search} disabled={count === 0} />
        <IconButton size="sm" label={t('discussions.memory.history')} onClick={() => setOver('changes')}><History size={16} /></IconButton>
        <IconButton size="sm" label={t('discussions.memory.add')} onClick={() => setOver('add')}><Plus size={16} /></IconButton>
      </>} />
      <PageState query={memory} rows={3} tall failed={t('memory.loadError')} icon={<Brain size={22} />}
        empty={count === 0 && { title: t('memory.empty.title'), text: t('memory.empty.hint'), action: <Button size="sm" icon={<Plus size={16} />} onClick={() => setOver('add')}>{t('discussions.memory.add')}</Button> }}>
        {({ canEdit }) => files.length ? <MemoryNotes projectId={null} files={files} canEdit={canEdit} /> : <NoMatch text={query} onClear={() => search('')} />}
      </PageState>
      <AddNote projectId={null} open={over === 'add'} onOpenChange={(open) => setOver(open ? 'add' : null)} />
      <MemoryChanges open={over === 'changes'} onOpenChange={(open) => setOver(open ? 'changes' : null)} />
    </section>
  )
}

function PhoneWindow({ projectId, tab, onTab, drafts }: WindowProps) {
  return (
    <Sheet.Content width="parts" size="full">
      <Sheet.Header {...useTitle(projectId)} />
      <Sheet.Body className="flex flex-col gap-3">
        {projectId ? <InstructionsSummary projectId={projectId} selected={tab} onSelect={onTab} /> : <DiscussionLayers selected={tab} onSelect={onTab} />}

        {tab === 'project' ? projectId ? <ProjectInstructions projectId={projectId} drafts={drafts} /> : <PhoneMemory projectId={null} /> : tab === 'personal' ? <PersonalInstructions drafts={drafts} /> : <GlobalInstructions drafts={drafts} />}
      </Sheet.Body>
    </Sheet.Content>
  )
}

/**
 * A personal discussion's layers: the instructions every conversation of the account receives,
 * then its memory, which stands where a project's instructions would.
 */
function DiscussionLayers({ selected, onSelect }: { selected: InstructionsLayer; onSelect: (layer: InstructionsLayer) => void }) {
  const t = useTranslate()
  const { data: global } = useGlobalInstructions()
  const { data: personal } = usePersonalInstructions()
  const { data: memory } = useProjectMemory(null)
  const notes = memory?.files.filter((file) => file.file !== MEMORY_INDEX_FILE).length ?? 0
  return (
    <LayerCards label={t('discussions.context')}>
      <LayerCard icon={LAYER_ICONS.global} label={t('instructions.tab.global')} status={linesLabel(t, global?.content)}
        selected={selected === 'global'} onSelect={() => onSelect('global')} locked={global && !global.canEdit ? t('instructions.place.adminOnly') : undefined} />
      <LayerCard icon={LAYER_ICONS.personal} label={t('instructions.tab.personal')} status={linesLabel(t, personal?.content)}
        selected={selected === 'personal'} onSelect={() => onSelect('personal')} />
      <LayerCard icon={MEMORY_ICON} label={t('discussions.memory')} selected={selected === 'project'} onSelect={() => onSelect('project')}
        status={notes === 0 ? t('instructions.layer.empty') : t(notes > 1 ? 'discussions.memory.count.other' : 'discussions.memory.count.one', { count: notes })} />
    </LayerCards>
  )
}
