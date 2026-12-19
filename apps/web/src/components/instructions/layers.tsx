import { Brain, Folder, Globe, Lock, UserRound, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { MessageKey, MessageParams } from '../../lib/i18n'
import { cx } from '../ui'

/** A layer of instructions an agent receives. */
export type InstructionsLayer = 'project' | 'personal' | 'global'

/**
 * One icon per kind of instructions, the same wherever they show, so the three kinds are learnt
 * once. Global and personal take the icons of the settings groups that hold such things; memory
 * keeps the one of its own pages.
 */
export const LAYER_ICONS: Record<InstructionsLayer, LucideIcon> = { global: Globe, personal: UserRound, project: Folder }
export const MEMORY_ICON = Brain

/** The order agents receive them in, broadest first: cards read left to right as the prompt does. */
export const LAYER_ORDER: readonly InstructionsLayer[] = ['global', 'personal', 'project']

/** Settings tab of a layer kept outside projects: `InstructionsSettingsPage` reads it. */
export const instructionsSettingsPath = (layer: Exclude<InstructionsLayer, 'project'>) => `/settings/consignes?section=${layer}`

type Translate = (key: MessageKey, params?: MessageParams) => string

/** A card's state at a glance: how much is written, or that nothing is. */
export function linesLabel(t: Translate, content: string | undefined): string {
  const count = (content ?? '').split('\n').filter((line) => line.trim().length > 0).length
  if (count === 0) return t('instructions.layer.empty')
  return t(count > 1 ? 'instructions.layer.lines.other' : 'instructions.layer.lines.one', { count })
}

/** Aligned cards, one per layer: all of them visible, the chosen one marked. */
export function LayerCards({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="grid grid-cols-3 gap-2">{children}</div>
}

/**
 * A layer as a card: icon, name and state, with at most one control of its own. The whole card
 * chooses the layer (`onSelect`) or leads to where it is edited (`to`); with neither it only names
 * a layer kept elsewhere. The stretched control leaves `aside` clickable above it.
 */
export function LayerCard({ icon: Icon, label, status, selected = false, onSelect, to, aside, locked }: {
  icon: LucideIcon
  label: string
  status: ReactNode
  selected?: boolean
  onSelect?: () => void
  to?: string
  aside?: ReactNode
  /** Readable here, editable by someone else: a lock beside the name, which the editor explains. */
  locked?: string
}) {
  const body = <>
    <span className={cx('grid size-8 shrink-0 place-items-center rounded-md', selected ? 'bg-accent-wash text-accent' : 'bg-sunken text-ink-soft')}>
      <Icon size={16} aria-hidden />
    </span>
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className={cx('flex items-center gap-1 text-sm font-medium', selected ? 'text-ink' : 'text-ink-soft')}>
        <span className="min-w-0">{label}</span>
        {locked ? <Lock size={11} aria-label={locked} className="shrink-0 text-ink-faint" /> : null}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">{status}</span>
    </span>
  </>
  // The whole card is the target; `after:` stretches it under `aside`, which stays above.
  const stretched = 'flex flex-col items-start gap-2 text-left outline-none after:absolute after:inset-0 sm:flex-row sm:items-center sm:gap-3'
  return (
    <div className={cx(
      'relative flex min-w-0 flex-col gap-2 rounded-md border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent',
      selected ? 'border-accent bg-accent-wash/40' : onSelect || to ? 'border-line hover:border-line-strong' : 'border-dashed border-line',
    )}>
      {onSelect
        ? <button type="button" aria-pressed={selected} onClick={onSelect} className={stretched}>{body}</button>
        : to
          ? <Link to={to} className={stretched}>{body}</Link>
          : <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">{body}</div>}
      {aside ? <div className="relative z-10 flex">{aside}</div> : null}
    </div>
  )
}
