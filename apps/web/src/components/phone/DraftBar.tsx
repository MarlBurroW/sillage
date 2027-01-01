import { ChevronDown, FolderTree, GitBranch, SquareKanban } from 'lucide-react'
import { useState, type ComponentPropsWithRef, type ReactElement, type ReactNode } from 'react'
import type { CardDto, TopicRefDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import type { AgentSettings } from '../chat/agent-settings'
import * as Sheet from '../ui/Sheet'
import { edgeFade } from '../../lib/edge-fade'
import { chipValue, MODEL_EFFORT_KEYS, valueLabel } from '../chat/ComposerSettings'
import { SettingOptions, SettingsPanel } from '../chat/SettingsPanel'
import { TopicMark } from '../TopicMark'

type Open = 'agent' | 'model' | 'mode' | 'worktree' | 'card' | 'topic'

export function useDraftSheets() {
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)
  const sheet = (which: Open) => ({ open: open === which, onOpenChange: (next: boolean) => setOpen(next ? which : null) })
  const pick = <T,>(apply: (value: T) => void) => (value: T) => { close(); apply(value) }
  return { close, sheet, pick, setOpen }
}

/** Keep each control and its portal in the same dialog, so closing with a keyboard
 * restores focus to the exact chip, including on narrow screens. */
function DraftOption({ sheets, which, trigger, title, children }: {
  sheets: ReturnType<typeof useDraftSheets>
  which: Exclude<Open, 'card'>
  trigger: ReactElement
  title?: string
  children: ReactNode
}) {
  return (
    <Sheet.Root {...sheets.sheet(which)}>
      <Sheet.Trigger asChild>{trigger}</Sheet.Trigger>
      <Sheet.Content dirty={which === 'worktree' || which === 'topic' ? undefined : false}
        aria-describedby={undefined} data-draft-sheet={which}>
        {title ? <>
          <Sheet.Header title={title} />
          <Sheet.Body className="px-4 pt-1">{children}</Sheet.Body>
        </> : children}
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** The model and mode use the same controls on every machine. The editor supplies the
 * choices and actions it can actually offer for a project. */
export function DraftBar({ sheets, settings, label, short, account, icon, warning, usable, folding,
  agentPicker, treePicker, tree, hasCards, card, topicPicker, topic, defaults }: {
  sheets: ReturnType<typeof useDraftSheets>
  settings: Pick<AgentSettings, 'groups' | 'summary' | 'mcpPanel'>
  label: string
  short?: string
  account?: string
  icon: ReactNode
  warning?: boolean
  usable: boolean
  folding?: { less: boolean; toggle: () => void }
  agentPicker: ReactNode
  treePicker?: ReactNode
  tree?: { name: string }
  hasCards?: boolean
  card?: Pick<CardDto, 'number' | 'title'>
  topicPicker?: ReactNode
  topic?: Pick<TopicRefDto, 'name' | 'color'>
  defaults?: ReactNode
}) {
  const t = useTranslate()
  const { setOpen, pick, close } = sheets
  const { groups, summary, mcpPanel } = settings
  const less = folding?.less ?? false
  const values = MODEL_EFFORT_KEYS.flatMap((key) => groups.find((group) => group.key === key) ?? []).map((group) => chipValue(group, t))
  // The mode of an added agent has its chip whatever is folded, before what a long name could push
  // out of the line: nobody should have to look for it.
  const mode = groups.find((group) => group.fixed)

  return (
    <div ref={edgeFade} role="group" aria-label={t('draft.options')} data-draft-chips data-draft-simple={less ? '' : undefined} className="draft-chips edge-fade">
      {less ? <span className="draft-chip" data-unset="">{icon}{t('draft.simple.agent', { agent: label })}</span> : (
        <DraftOption sheets={sheets} which="agent" trigger={
          <Chip setting={t('draft.cli.legend')} value={[label, account].filter(Boolean).join(' · ')} data-draft-chip="agent"
            icon={icon} mark={warning}>
            {short ?? label}{account ? <span className="text-ink-faint"> · {account}</span> : null}
          </Chip>
        }>
          {agentPicker}
        </DraftOption>
      )}
      {mode ? (
        <DraftOption sheets={sheets} which="mode" title={mode.label} trigger={
          <Chip setting={mode.label} value={valueLabel(mode, t)} data-draft-chip="mode" disabled={!usable} icon={mode.icon}>
            {chipValue(mode, t)}
          </Chip>
        }>
          {mode.notice ? <p className="mb-2 text-xs sg-notice sg-notice-caution sg-notice-message">{mode.notice}</p> : null}
          <SettingOptions group={mode} onPick={pick(mode.onChange)} />
        </DraftOption>
      ) : null}
      {less || groups.length === 0 ? null : (
        // An added agent may offer neither: the chip still opens the rest of its settings.
        <DraftOption sheets={sheets} which="model" trigger={
          <Chip setting={t(values.length > 0 ? 'composer.settings.modelEffort' : 'composer.settings.title')} value={values.join(' · ') || t('composer.settings.all')} data-draft-chip="model" disabled={!usable}
            unset={values.length === 0} mark={summary.some((segment) => segment.tone === 'caution')}>
            {values[0] ?? t('composer.settings.all')}{values[1] ? <span className="text-ink-faint"> · {values[1]}</span> : null}
          </Chip>
        }>
          <Sheet.Title className="sr-only">{t('composer.settings.title')}</Sheet.Title>
          <SettingsPanel groups={groups} extra={mcpPanel} disabled={!usable} onDone={close} onClose={close} defaults={defaults} />
        </DraftOption>
      )}
      {less || !treePicker ? null : (
        <DraftOption sheets={sheets} which="worktree" title={t('worktree.select.label')} trigger={
          <Chip setting={t('worktree.select.label')} value={tree?.name ?? t('worktree.root.label')} data-draft-chip="worktree"
            icon={tree ? <GitBranch size={15} /> : <FolderTree size={15} />}>
            {tree ? <span className="font-mono text-[0.93em]">{tree.name}</span> : t('worktree.root.label')}
          </Chip>
        }>
          {treePicker}
        </DraftOption>
      )}
      {card || (!less && hasCards) ? (
        <Chip setting={t('session.tile.card')} value={card ? `#${card.number} ${card.title}` : t('draft.card.none')} unset={!card} data-draft-chip="card" onClick={() => setOpen('card')}
          icon={<SquareKanban size={15} />}>
          {card ? <><span className="text-ink-faint">#{card.number}</span> {card.title}</> : t('session.tile.card')}
        </Chip>
      ) : null}
      {less || !topicPicker ? null : (
        <DraftOption sheets={sheets} which="topic" title={t('draft.topic')} trigger={
          <Chip setting={t('draft.topic')} value={topic?.name ?? t('shell.topics.none')} unset={!topic} data-draft-chip="topic"
            icon={topic ? <TopicMark topic={topic} /> : undefined}>
            {topic?.name ?? t('draft.topic')}
          </Chip>
        }>
          {topicPicker}
        </DraftOption>
      )}
      {folding ? (
        <button type="button" className="draft-chip" data-unset="" data-draft-more aria-expanded={!less} onClick={folding.toggle}>
          <span>{t(less ? 'draft.more' : 'draft.less')}</span>
        </button>
      ) : null}
    </div>
  )
}

/** One thing the conversation starts with: a 44 px target, drawn 32 px high. */
function Chip({ setting, value, icon, unset = false, mark = false, children, ...props }: Omit<ComponentPropsWithRef<'button'>, 'value'> & {
  /** What it is about, for a screen reader; the chip itself shows the value alone. */
  setting: string
  value: string
  icon?: ReactNode
  /** Nothing chosen: the chip names what could be. */
  unset?: boolean
  /** Something about it wants to be looked at. */
  mark?: boolean
}) {
  const t = useTranslate()
  return (
    <button type="button" aria-haspopup="dialog" aria-label={t('composer.settings.quick', { setting, value })} data-unset={unset ? '' : undefined} className="draft-chip" {...props}>
      {icon ? <span aria-hidden className="flex shrink-0 text-ink-faint">{icon}</span> : null}
      <span className="max-w-48 truncate">{children}</span>
      {mark ? <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-caution" /> : null}
      <ChevronDown aria-hidden size={13} className="shrink-0 text-ink-faint" />
    </button>
  )
}
