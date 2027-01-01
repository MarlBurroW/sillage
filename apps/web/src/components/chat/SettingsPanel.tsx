import { EffortSlider } from './EffortSlider'
import { Tooltip, TooltipButton } from '../ui/Tooltip'
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, ChevronLeft, ChevronRight, GripVertical, Pin, PinOff, Plug, PlugZap, RefreshCw, Search, X } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { useDragSaid } from '../../lib/drag-said'
import { DRAG_GRIP, useDragSensors } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { matchesModelQuery } from '../../lib/model-search'
import { fieldAttributes } from '../../lib/field-kind'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, CutText, cx, IconButton, InfoHint, Switch } from '../ui'
import { mcpSaid, type McpControlProps } from './McpControl'
import { MODEL_EFFORT_KEYS, pinnedExtras, useSurfaceEscape, type SettingCompanion, type SettingGroup } from './ComposerSettings'

interface SettingsPanelProps {
  groups: SettingGroup[]
  /** Ordered composer pins; without onPinnedChange omit pinning and sorting. */
  pinned?: string[]
  onPinnedChange?: (next: string[]) => void
  disabled?: boolean
  /** MCP is multi-select and renders its own view. */
  extra?: ReactElement<McpControlProps> | null
  feedback?: ReactNode
  /** Footer control saving these settings as the CLI's defaults; the immediacy note otherwise. */
  defaults?: ReactNode
  onDone: () => void
  onClose: () => void
}

/** MCP view key, separate from single-choice categories. */
const MCP_VIEW = '__mcp'

/**
 * Full two-level view: rows show settings and values, then one setting's options at a time. Fully
 * expanded panels required scrolling ten lists to change one; this overview fits a screen. Toggle
 * binary settings directly on rows and apply choices without closing.
 */
export function SettingsPanel({ groups, pinned = [], onPinnedChange, disabled, extra, feedback, defaults, onDone, onClose }: SettingsPanelProps) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [view, setView] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // Restore focus to the originating row on return, or keyboard navigation would restart at the top
  // for every setting.
  const returnTo = useRef<string | null>(null)
  const open = (key: string) => {
    returnTo.current = key
    setView(key)
  }
  const back = () => setView(null)
  // Escape goes back one level before it closes.
  useSurfaceEscape(view === null ? null : back)
  useEffect(() => {
    if (view !== null || !returnTo.current) return
    // The key of an added agent's option holds the ID that agent gave it, whatever is in there.
    list.current?.querySelector<HTMLElement>(`[data-setting-row="${window.CSS.escape(returnTo.current)}"]`)?.focus({ preventScroll: false })
  }, [view])

  const detail = view === null || view === MCP_VIEW ? null : groups.find((group) => group.key === view) ?? null
  // If the current category disappears (such as effort after model changes), return to the list
  // instead of an empty view.
  useEffect(() => {
    if (view !== null && view !== MCP_VIEW && !detail) setView(null)
  }, [view, detail])

  const present = new Set(groups.map((group) => group.key))
  // Model and effort always occupy their shared composer chip; they cannot be pinned or reordered.
  // On a computer so does the mode of an added agent, on its own chip.
  const fixed = [
    ...MODEL_EFFORT_KEYS.flatMap((key) => groups.find((group) => group.key === key) ?? []),
    ...groups.filter((group) => onPinnedChange && group.fixed),
  ]
  const pinnedGroups = onPinnedChange ? pinnedExtras(groups, pinned) : []
  const pinnedKeys = new Set([...fixed, ...pinnedGroups].map((group) => group.key))
  const others = groups.filter((group) => !pinnedKeys.has(group.key))
  const togglePin = onPinnedChange
    ? (key: string) => {
        // Remove model/effort keys from older saved bars on first write because they no longer apply here.
        const extras = pinned.filter((item) => !MODEL_EFFORT_KEYS.includes(item))
        onPinnedChange(extras.includes(key) ? extras.filter((item) => item !== key) : [...extras, key])
      }
    : undefined
  // Reorder visible categories within the full list so temporarily absent keys retain position,
  // such as unsupported Ultracode.
  const move = (from: string, to: string) => {
    if (!onPinnedChange || !present.has(from) || !present.has(to)) return
    onPinnedChange(arrayMove(pinned, pinned.indexOf(from), pinned.indexOf(to)))
  }

  const footer = !phone ? (
    <>
      {feedback ? <div className="shrink-0 px-2 pt-1">{feedback}</div> : null}
      {defaults ? <footer className="set-foot">{defaults}</footer> : null}
    </>
  ) : (
    <>
      {feedback ? <div className="shrink-0 border-t border-line px-3 pt-2">{feedback}</div> : null}
      <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-line px-4 pt-3 pb-[max(0.75rem,var(--sg-safe-bottom))]">
        {defaults ?? <p className="text-xs text-ink-faint">{t('composer.settings.immediate')}</p>}
        <button type="button" onClick={onDone} className="min-h-11 shrink-0 rounded-md px-4 text-sm font-medium sg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {t('composer.settings.done')}
        </button>
      </footer>
    </>
  )

  if (detail) {
    return (
      <>
        <SettingsHeading title={detail.label} onClose={onClose} onBack={back}
          action={detail.refresh ? <RefreshButton group={detail} refresh={detail.refresh} />
            : togglePin && !fixed.includes(detail) ? <PinButton group={detail} pinned={pinnedKeys.has(detail.key)} onToggle={togglePin} /> : null} />
        <SettingsBody>
          <SettingNotice group={detail} disabled={disabled} />
          {/* In a phone's sheet a choice goes back to the overview, which shows it applied. Beside its key the list stays: choices are compared there. */}
          {detail.key === 'effort'
            ? <EffortSlider group={detail} model={groups.find((group) => group.key === 'model')} disabled={disabled} />
            : <SettingOptions group={detail} disabled={disabled} compact={detail.key === 'mode'} focusSearch
                onPick={(value) => { detail.onChange(value); if (phone) back() }} />}
        </SettingsBody>
        {footer}
      </>
    )
  }

  if (view === MCP_VIEW && extra) {
    return (
      <>
        <SettingsHeading title={t('cliDefaults.mcp.label')} onClose={onClose} onBack={back} />
        {phone ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">{extra}</div> : <SettingsList rows=".set-server" tall>{extra}</SettingsList>}
        {footer}
      </>
    )
  }

  if (!phone) {
    const rows = [...fixed, ...others]
    return (
      <>
        <SettingsHeading title={t('composer.settings.title')} onClose={onClose} />
        <div ref={list} data-pinning={togglePin && groups.some((group) => !fixed.includes(group)) ? '' : undefined} className="contents"><SettingsList rows=".set-row" tall>
          {pinnedGroups.length > 0 && togglePin ? (
            <section aria-labelledby="settings-pinned">
              <h3 id="settings-pinned" className="set-title">{t('composer.settings.pinnedSection')}</h3>
              <PinnedList groups={pinnedGroups} disabled={disabled} onOpen={open} onTogglePin={togglePin} onMove={move} />
            </section>
          ) : null}
          <section aria-labelledby={pinnedGroups.length > 0 ? 'settings-others' : undefined}>
            {pinnedGroups.length > 0 ? <h3 id="settings-others" className="set-title">{t('composer.settings.otherSection')}</h3> : null}
            <ul className="flex flex-col">
              {rows.map((group) => (
                <li key={group.key}>
                  <SettingRow group={group} disabled={disabled} onOpen={open} onTogglePin={fixed.includes(group) ? undefined : togglePin} pinned={false} />
                </li>
              ))}
              {extra ? (
                <li className="set-row">
                  <button type="button" data-setting-row={MCP_VIEW} onClick={() => open(MCP_VIEW)} className="set-opt"
                    aria-label={t('composer.settings.quick', { setting: t('cliDefaults.mcp.label'), value: mcpSaid(extra.props) })}>
                    <span className="set-icon"><PlugZap size={16} /></span>
                    <span className="set-name">{t('cliDefaults.mcp.label')}</span>
                    <span className="set-value">{mcpSaid(extra.props)}</span>
                    <ChevronRight size={14} className="set-chevron" />
                  </button>
                </li>
              ) : null}
            </ul>
          </section>
        </SettingsList></div>
        {footer}
      </>
    )
  }

  return (
    <>
      <SettingsHeading title={t('composer.settings.title')} onClose={onClose} />
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {groups.length === 0 ? null : togglePin ? (
          <section aria-labelledby="settings-pinned" className="mb-2">
            <h3 id="settings-pinned" className="px-2 pt-1 pb-1.5 text-xs font-medium text-ink-faint">{t('composer.settings.pinnedSection')}</h3>
            <ul className="flex flex-col">
              {fixed.map((group) => (
                <li key={group.key} className="flex items-center">
                  <span aria-hidden className="w-8 shrink-0" />
                  <SettingRow group={group} disabled={disabled} onOpen={open} pinned={false} />
                  <span aria-hidden className="size-11 shrink-0" />
                </li>
              ))}
            </ul>
            {pinnedGroups.length > 0 ? (
              <PinnedList groups={pinnedGroups} disabled={disabled} onOpen={open} onTogglePin={togglePin} onMove={move} />
            ) : (
              <p className="px-2 pt-1 pb-2 text-xs text-ink-faint">{t('composer.settings.pinnedEmpty')}</p>
            )}
          </section>
        ) : (
          // Phones have no pins: expand frequently adjusted model and effort first instead of hiding them behind rows.
          <InlineModelEffort groups={fixed} disabled={disabled} onOpen={open} />
        )}
        {others.length > 0 || extra ? (
          <section aria-labelledby="settings-others">
            <h3 id="settings-others" className="px-2 pt-1 pb-1.5 text-xs font-medium text-ink-faint">{t('composer.settings.otherSection')}</h3>
            <ul className="flex flex-col">
              {others.map((group) => (
                <li key={group.key} className="flex items-center">
                  {togglePin ? <span aria-hidden className="w-8 shrink-0" /> : null}
                  <SettingRow group={group} disabled={disabled} onOpen={open} onTogglePin={togglePin} pinned={false} />
                </li>
              ))}
              {extra ? (
                <li className="flex items-center">
                  {togglePin ? <span aria-hidden className="w-8 shrink-0" /> : null}
                  <button type="button" data-setting-row={MCP_VIEW} onClick={() => open(MCP_VIEW)} className={rowButtonClass}>
                    <span className="flex size-5 shrink-0 items-center justify-center text-accent"><Plug size={15} /></span>
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{t('cliDefaults.mcp.label')}</span>
                    <ChevronRight size={16} className="shrink-0 text-ink-faint" />
                  </button>
                  {/* No pin for multi-select MCP, unsuitable for chips. Retain the column to align chevrons. */}
                  {togglePin ? <span aria-hidden className="size-11 shrink-0" /> : null}
                </li>
              ) : null}
            </ul>
          </section>
        ) : null}
      </div>
      {footer}
    </>
  )
}

/** Beyond this size keep model choices behind their row or they push everything else away. */
const INLINE_MODELS_MAX = 6

function InlineModelEffort({ groups, disabled, onOpen }: { groups: SettingGroup[]; disabled?: boolean; onOpen: (key: string) => void }) {
  return (
    <div className="mb-2">
      {groups.map((group) => group.key === 'model' && group.options.length > INLINE_MODELS_MAX ? (
        <Fragment key={group.key}>
          <SettingNotice group={group} disabled={disabled} />
          <SettingRow group={group} disabled={disabled} onOpen={onOpen} pinned={false} />
        </Fragment>
      ) : (
        <section key={group.key} aria-label={group.label} className="px-2 pb-3">
          <div className="flex items-center">
            <h3 className="flex-1 pt-1 pb-1.5 text-xs font-medium text-ink-faint">{group.label}</h3>
            {group.refresh ? <RefreshButton group={group} refresh={group.refresh} /> : null}
          </div>
          <SettingNotice group={group} disabled={disabled} />
          {group.key === 'effort'
            ? <EffortSlider group={group} model={groups.find((item) => item.key === 'model')} disabled={disabled} />
            : <SettingOptions group={group} disabled={disabled} onPick={group.onChange} />}
        </section>
      ))}
    </div>
  )
}

const rowButtonClass = cx(
  'flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md px-2 text-left',
  'hover:bg-surface-high focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
  'disabled:pointer-events-none disabled:opacity-45',
)

/** Pinned settings in toolbar order, sortable by handle or keyboard. */
function PinnedList({ groups, disabled, onOpen, onTogglePin, onMove }: {
  groups: SettingGroup[]
  disabled?: boolean
  onOpen: (key: string) => void
  onTogglePin: (key: string) => void
  onMove: (from: string, to: string) => void
}) {
  const t = useTranslate()
  const sensors = useDragSensors({ keyboard: sortableKeyboardCoordinates })
  const label = (key: unknown) => groups.find((group) => group.key === key)?.label ?? String(key)
  const position = (key: unknown) => groups.findIndex((group) => group.key === key) + 1
  const said = useDragSaid({ name: label, position, instructions: t('composer.settings.reorder.instructions') })
  const onDragEnd = (event: DragEndEvent) => {
    if (event.over && event.active.id !== event.over.id) onMove(String(event.active.id), String(event.over.id))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd} accessibility={said}>
      <SortableContext items={groups.map((group) => group.key)} strategy={verticalListSortingStrategy}>
        <ul className="flex flex-col">
          {groups.map((group) => (
            <SortableRow key={group.key} group={group} disabled={disabled} onOpen={onOpen} onTogglePin={onTogglePin} sortable={groups.length > 1} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({ group, disabled, onOpen, onTogglePin, sortable }: {
  group: SettingGroup
  disabled?: boolean
  onOpen: (key: string) => void
  onTogglePin: (key: string) => void
  sortable: boolean
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: group.key, disabled: !sortable })
  if (!phone) return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-dragged={isDragging || undefined} className="set-pinned">
      {/* In the icon's place under the pointer, so that no row stands further in than the others. */}
      {sortable ? (
        <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} {...DRAG_GRIP} aria-label={t('composer.settings.reorder', { setting: group.label })} className="set-grip">
          <GripVertical size={16} />
        </button>
      ) : null}
      <SettingRow group={group} disabled={disabled} onOpen={onOpen} onTogglePin={onTogglePin} pinned />
    </li>
  )
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('relative flex items-center', isDragging && 'z-10 rounded-md bg-surface shadow-pop')}
    >
      {sortable ? (
        // Only handles start dragging: rows remain buttons and touch scrolling stays possible.
        <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} {...DRAG_GRIP}
          aria-label={t('composer.settings.reorder', { setting: group.label })}
          className="flex h-11 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-ink-faint hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing"
        >
          <GripVertical size={16} />
        </button>
      ) : <span aria-hidden className="w-8 shrink-0" />}
      <SettingRow group={group} disabled={disabled} onOpen={onOpen} onTogglePin={onTogglePin} pinned />
    </li>
  )
}

/** Category row with current value and controls. */
function SettingRow({ group, disabled, onOpen, onTogglePin, pinned }: {
  group: SettingGroup
  disabled?: boolean
  onOpen: (key: string) => void
  onTogglePin?: (key: string) => void
  pinned: boolean
}) {
  const t = useTranslate()
  const current = group.options.find((option) => option.value === group.value)
  const value = current?.label || group.value || t('composer.select.default')
  const caution = current?.tone === 'caution'
  const binary = group.active !== undefined
  const other = binary ? group.options.find((option) => option.value !== group.value && !option.disabled) : undefined
  const phone = usePhoneLayout()
  if (!phone) {
    const name = <>
      <span className="set-icon">{group.icon}</span>
      <span className="set-name">{group.label}</span>{' '}
    </>
    const label = [t('composer.settings.quick', { setting: group.label, value }), group.notice].filter(Boolean).join('. ')
    const tone = caution || group.notice ? 'caution' : undefined
    return (
      <div className="set-row">
        <Tooltip label={group.notice} disabled={!group.notice} side="left">{binary ? (
          <button type="button" role="switch" aria-checked={group.value === group.active} data-setting-row={group.key} aria-label={label}
            disabled={disabled || !other} onClick={() => { if (other) group.onChange(other.value) }} className="set-opt">
            {name}
            <span className="set-value" data-tone={tone}>{value}</span>
            <span aria-hidden className="set-switch" data-tone={tone} />
          </button>
        ) : (
          <button type="button" data-setting-row={group.key} disabled={disabled} aria-label={label} onClick={() => onOpen(group.key)} className="set-opt">
            {name}
            <span className="set-value" data-tone={tone}>{value}</span>
            <ChevronRight size={14} className="set-chevron" />
          </button>
        )}</Tooltip>
        {onTogglePin ? <PinButton group={group} pinned={pinned} onToggle={onTogglePin} /> : null}
      </div>
    )
  }
  const body = (
    <>
      <span className={cx('flex size-5 shrink-0 items-center justify-center', caution ? 'text-caution' : 'text-accent')}>{group.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{group.label}</span>{' '}
        <span className={cx('block truncate text-xs', caution ? 'text-caution' : 'text-ink-faint')}>{value}</span>
        {group.notice ? <>{' '}<span className="block truncate text-xs text-caution">{group.notice}</span></> : null}
      </span>
    </>
  )
  return (
    <div className="flex min-w-0 flex-1 items-center">
      {binary ? (
        // Two states: the whole row toggles without an intermediate view.
        <button type="button" role="switch" aria-checked={group.value === group.active} data-setting-row={group.key}
          aria-label={t('composer.settings.quick', { setting: group.label, value })}
          disabled={disabled || !other} onClick={() => { if (other) group.onChange(other.value) }} className={rowButtonClass}
        >
          {body}
          <span aria-hidden className={cx('flex h-5 w-8 shrink-0 items-center rounded-full p-0.5 transition-colors',
            group.value === group.active ? cx('justify-end', caution ? 'bg-caution' : 'bg-accent') : 'bg-line-strong')}>
            <span className="size-4 rounded-full bg-surface shadow-sm" />
          </span>
        </button>
      ) : (
        <button type="button" data-setting-row={group.key} disabled={disabled}
          aria-label={t('composer.settings.quick', { setting: group.label, value })}
          onClick={() => onOpen(group.key)} className={rowButtonClass}
        >
          {body}
          <ChevronRight size={16} className="shrink-0 text-ink-faint" />
        </button>
      )}
      {onTogglePin ? <PinButton group={group} pinned={pinned} onToggle={onTogglePin} /> : null}
    </div>
  )
}

function PinButton({ group, pinned, onToggle }: { group: SettingGroup; pinned: boolean; onToggle: (key: string) => void }) {
  const t = useTranslate()
  const label = t(pinned ? 'composer.settings.unpin' : 'composer.settings.pin', { setting: group.label })
  const phone = usePhoneLayout()
  if (!phone) return <IconButton size="sm" label={label} aria-pressed={pinned} onClick={() => onToggle(group.key)} className="set-pin">{pinned ? <PinOff size={14} /> : <Pin size={14} />}</IconButton>
  return (
    <TooltipButton type="button" aria-pressed={pinned} aria-label={label} title={label} onClick={() => onToggle(group.key)}
      className={cx('flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent',
        pinned ? 'text-accent' : 'text-ink-faint')}
    >
      {pinned ? <PinOff size={15} /> : <Pin size={15} />}
    </TooltipButton>
  )
}

/** Heading action rereading a group's options from the CLI. */
export function RefreshButton({ group, refresh }: { group: SettingGroup; refresh: NonNullable<SettingGroup['refresh']> }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  if (!phone) return <IconButton size="sm" label={t('composer.setting.refresh', { setting: group.label })} disabled={refresh.busy} onClick={refresh.run}><RefreshCw size={14} className={cx(refresh.busy && 'animate-spin')} /></IconButton>
  return (
    <TooltipButton type="button" onClick={refresh.run} disabled={refresh.busy} aria-label={t('composer.setting.refresh', { setting: group.label })}
      className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60">
      <RefreshCw size={16} className={cx(refresh.busy && 'animate-spin')} />
    </TooltipButton>
  )
}

/** What scrolls between the heading of a setting and its foot. Beside a key, the list does it by itself, under its search. */
export function SettingsBody({ last = false, children }: {
  /** Nothing stands under it: it keeps the room of the screen's edge itself. */
  last?: boolean
  children: ReactNode
}) {
  const phone = usePhoneLayout()
  return phone ? <div className={cx('min-h-0 flex-1 overflow-y-auto overscroll-contain p-3', last && 'pb-[max(0.75rem,var(--sg-safe-bottom))]')}>{children}</div> : children
}

/** What scrolls in a panel beside its key: one Tab stop, and the arrows from line to line. */
export function SettingsList({ rows, items, tall = false, children }: { rows?: string; items?: string; tall?: boolean; children: ReactNode }) {
  const list = useRovingFocus<HTMLDivElement>({ rows, items, others: Boolean(rows) })
  return <div ref={list} className={cx('set-list', tall && 'set-list-tall')}>{children}</div>
}

/** What holds the chosen value back, over the values. */
export function SettingNotice({ group, disabled = false }: { group: SettingGroup; disabled?: boolean }) {
  const phone = usePhoneLayout()
  const { standIn } = group
  if (standIn) return (
    <div data-stand-in-notice className={cx('text-xs sg-notice sg-notice-caution sg-notice-message', phone ? 'mb-2' : 'mx-3 mb-2')}>
      <p>{standIn.said}</p>
      {standIn.actions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {standIn.actions.map((action) => (
            <Button key={action.key} type="button" size="low" variant="secondary" disabled={disabled || standIn.busy} onClick={action.run}>{action.label}</Button>
          ))}
        </div>
      ) : null}
      {standIn.error ? <p role="alert" className="mt-2 text-critical-text">{standIn.error}</p> : null}
    </div>
  )
  if (!group.notice) return null
  return <p className={cx('text-xs sg-notice sg-notice-caution sg-notice-message', phone ? 'mb-2' : 'mx-3 mb-2')}>{group.notice}</p>
}

export function SettingsHeading({ title, hint, onClose, onBack, action }: { title: string; hint?: ReactNode; onClose: () => void; onBack?: () => void; action?: ReactNode }) {
  const t = useTranslate()
  const heading = useRef<HTMLHeadingElement>(null)
  // Move focus into details because the opening button disappears and screen readers need the new location.
  const phone = usePhoneLayout()
  const inside = Boolean(onBack)
  useEffect(() => {
    if (inside) heading.current?.focus({ preventScroll: true })
  }, [inside, title])
  // Beside its key on a larger screen: a click elsewhere or Escape closes it, as any menu.
  if (!phone) return (
    <header className="set-head">
      {onBack ? <IconButton size="sm" label={t('composer.settings.back')} onClick={onBack} className="-ml-2"><ChevronLeft size={16} /></IconButton> : null}
      <h2 ref={heading} tabIndex={-1} data-settings-heading>{title}{hint ? <InfoHint label={title}>{hint}</InfoHint> : null}</h2>
      {action}
    </header>
  )
  return (
    <header data-sheet-handle className={cx('flex shrink-0 items-center gap-1 border-b border-line py-2 pr-2', onBack ? 'pl-1' : 'pl-4')}>
      {onBack ? (
        <TooltipButton type="button" onClick={onBack} aria-label={t('composer.settings.back')} className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
          <ChevronLeft size={18} />
        </TooltipButton>
      ) : null}
      <h2 ref={heading} tabIndex={-1} data-settings-heading className="min-w-0 flex-1 truncate text-sm font-semibold outline-none">{title}</h2>
      {action}
      <TooltipButton type="button" onClick={onClose} aria-label={t('common.close')} className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
        <X size={18} />
      </TooltipButton>
    </header>
  )
}

/** Beyond this many models a list needs its search field: OpenCode through a gateway lists hundreds. */
const SEARCHABLE_MODEL_COUNT = 8

export function isSearchableModels(group: SettingGroup): boolean {
  return group.key === 'model' && group.options.length > SEARCHABLE_MODEL_COUNT
}

/** A gateway lists hundreds of models: a tooltip mounted per line would be paid at each opening. */
const MANY = 100

function Words({ text, plain, className }: { text: string; plain: boolean; className?: string }) {
  return plain ? <span className={cx('truncate', className)}>{text}</span> : <CutText text={text} className={className} />
}

/** Arrows navigate; Enter/Space choose without accidental closure. */
export function SettingOptions({ group, onPick, disabled = false, compact = false, dense = false, focusSearch = false }: {
  group: SettingGroup
  onPick: (value: string) => void
  disabled?: boolean
  compact?: boolean
  /** Dense rows with single-line descriptions for glanceable long lists. */
  dense?: boolean
  /** Focus the search field on mount, except on touch screens where it would raise the keyboard. */
  focusSearch?: boolean
}) {
  const t = useTranslate()
  const id = useId()
  const [query, setQuery] = useState('')
  const searchable = isSearchableModels(group)
  const searching = searchable && query.trim() !== ''
  const options = searching
    ? group.options.filter((option) => !option.shortcut && matchesModelQuery([option.label, option.value, option.hint, option.group], query))
    : group.options
  const items = useRef<(HTMLButtonElement | null)[]>([])
  const search = useRef<HTMLInputElement>(null)
  const phone = usePhoneLayout()
  useEffect(() => {
    if (focusSearch && searchable && !window.matchMedia('(pointer: coarse)').matches) search.current?.focus({ preventScroll: true })
  // Only on mount: a catalog refresh must not pull focus back from the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const selectable = options.flatMap((option, index) => option.disabled || disabled ? [] : [index])
  const checkedIndex = options.findIndex((option) => option.value === group.value)
  const tabIndex = selectable.includes(checkedIndex) ? checkedIndex : selectable[0]
  const selected = group.options.find((option) => option.value === group.value)

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    // Typing on a focused model starts a search: quick popovers open on the current model, not the field.
    if (searchable && event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      setQuery((current) => current + event.key)
      search.current?.focus()
      return
    }
    if (selectable.length === 0) return
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    if (step !== 0) {
      event.preventDefault()
      // From the first line, back to the field the list hangs from.
      if (!phone && searchable && step < 0 && index === selectable[0]) return search.current?.focus()
      const next = selectable[(selectable.indexOf(index) + step + selectable.length) % selectable.length]
      if (next !== undefined) items.current[next]?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const edge = event.key === 'Home' ? selectable[0] : selectable[selectable.length - 1]
      if (edge !== undefined) items.current[edge]?.focus()
    }
  }

  const onSearchKey = (event: React.KeyboardEvent) => {
    // The current one, which stands in sight, unless a search leaves it out.
    const first = !phone && !searching ? tabIndex : selectable[0]
    if (first === undefined) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      items.current[first]?.focus()
    } else if (event.key === 'Enter' && searching) {
      // The first match is the obvious target once the list is narrowed.
      event.preventDefault()
      onPick(options[first]!.value)
    }
  }

  if (!phone) return (
    <>
      {searchable ? (
        <label className="set-find">
          <Search size={14} aria-hidden="true" />
          <input {...fieldAttributes('search')} ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onSearchKey} data-kept
            aria-label={t('composer.settings.searchModels')} placeholder={t('composer.settings.searchModels')} />
        </label>
      ) : null}
      {options.length === 0 ? <p className="set-none">{t(searching ? 'composer.settings.noMatch' : 'composer.settings.empty')}</p> : null}
      <div role="radiogroup" aria-label={group.label} className="set-list">
        {options.map((option, index) => {
          const checked = option.value === group.value
          const heading = option.group && option.group !== options[index - 1]?.group ? option.group : null
          return (
            <Fragment key={`${option.shortcut ? 'shortcut:' : ''}${option.value}`}>
              {heading ? <div role="presentation" className="set-title">{heading}</div> : null}
              <button type="button" role="radio" aria-checked={checked} disabled={disabled || option.disabled} ref={(node) => { items.current[index] = node }}
                tabIndex={index === tabIndex ? 0 : -1} onKeyDown={(event) => onKeyDown(event, index)} onClick={() => onPick(option.value)}
                data-tone={option.tone} data-two={option.hint ? '' : undefined} className="set-opt">
                {option.icon ? <span className="set-icon">{option.icon}</span> : null}
                <span className="set-name">
                  <Words text={option.label} plain={options.length > MANY} />
                  {option.hint ? dense ? <Words text={option.hint} plain={options.length > MANY} className="set-hint" /> : <span className="set-hint">{option.hint}</span> : null}
                </span>
                {option.meta ? <span className="set-meta"><span aria-hidden>{option.meta.text}</span><span className="sr-only">{option.meta.label}</span></span> : null}
                <Check size={16} aria-hidden className={cx('shrink-0 text-accent', !checked && 'invisible')} />
              </button>
            </Fragment>
          )
        })}
      </div>
      {group.companion && group.companion.value === group.value ? <CompanionSwitch companion={group.companion} disabled={disabled} /> : null}
    </>
  )

  return (
    <>
      {searchable ? (
        <label className="mb-2 flex min-h-11 items-center gap-2 rounded-md border border-line px-3 text-ink-faint">
          <Search size={16} className="shrink-0" />
          <input {...fieldAttributes('search')} ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKey}
            aria-label={t('composer.settings.searchModels')} placeholder={t('composer.settings.searchModels')} className="min-w-0 flex-1 bg-transparent py-2 text-base text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent" />
        </label>
      ) : null}
      <div role="radiogroup" aria-label={group.label} className={cx(compact ? 'grid gap-1.5' : 'flex flex-col gap-1', compact && (options.length <= 2 ? 'grid-cols-2' : 'grid-cols-3'))}>
        {options.map((option, index) => {
          const checked = option.value === group.value
          // A heading wherever the section changes; long catalogs (opencode) mix providers.
          const heading = !compact && option.group && option.group !== options[index - 1]?.group ? option.group : null
          return (
            <Fragment key={`${option.shortcut ? 'shortcut:' : ''}${option.value}`}>
            {heading ? (
              <div role="presentation" className="sticky top-0 z-10 -mx-1 bg-surface px-2 pb-1 pt-2 text-[0.6875rem] font-medium uppercase tracking-wide text-ink-faint first:pt-0">
                {heading}
              </div>
            ) : null}
            <button type="button" role="radio" aria-checked={checked}
              aria-describedby={compact && checked && option.hint ? `${id}-hint` : undefined}
              disabled={disabled || option.disabled}
              ref={(node) => { items.current[index] = node }}
              tabIndex={index === tabIndex ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, index)}
              onClick={() => onPick(option.value)}
              className={cx(
                'flex min-h-11 min-w-0 items-center gap-2 rounded-md border text-left transition-colors',
                'hover:bg-accent-wash focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
                'disabled:pointer-events-none disabled:opacity-45',
                compact ? 'justify-center px-1.5 py-2 text-center text-xs' : dense ? 'px-3 py-1 text-sm md:min-h-9 pointer-coarse:min-h-11' : 'px-3 py-2 text-sm',
                checked ? 'border-accent/40 bg-accent-wash' : compact ? 'border-line' : 'border-transparent',
                option.tone === 'caution' ? 'text-caution' : checked ? 'text-ink' : 'text-ink-soft',
              )}
            >
              <span className={cx('min-w-0 flex-1', !dense && 'wrap-anywhere')}>
                <span className={cx('flex items-center gap-1.5 font-medium', compact && 'justify-center')}>
                  {option.icon ? <span className="shrink-0">{option.icon}</span> : null}{option.label}
                </span>
                {!compact && option.hint ? <span className={cx('block text-xs text-ink-soft', dense ? 'truncate' : 'mt-0.5')} title={dense ? option.hint : undefined}>{option.hint}</span> : null}
              </span>
              {!compact && option.meta ? (
                <span className="shrink-0 text-xs text-ink-soft tabular-nums" title={option.meta.label}>
                  <span aria-hidden>{option.meta.text}</span><span className="sr-only">{option.meta.label}</span>
                </span>
              ) : null}
              {!compact ? <Check size={16} aria-hidden className={cx('shrink-0 text-accent', !checked && 'invisible')} /> : null}
            </button>
            </Fragment>
          )
        })}
      </div>
      {options.length === 0 ? <p className="px-3 py-4 text-sm text-ink-faint">{t(searching ? 'composer.settings.noMatch' : 'composer.settings.empty')}</p> : null}
      {compact && selected?.hint ? <p id={`${id}-hint`} className="mt-2 text-xs text-ink-faint">{selected.hint}</p> : null}
      {group.companion && group.companion.value === group.value ? <CompanionSwitch companion={group.companion} disabled={disabled} /> : null}
    </>
  )
}

/** See `SettingGroup.companion`. */
function CompanionSwitch({ companion, disabled }: { companion: SettingCompanion; disabled: boolean }) {
  const phone = usePhoneLayout()
  if (!phone) return (
    <div data-setting-companion className="set-foot">
      <div className="set-server">
        <span className="set-name">
          <span className="truncate">{companion.label}</span>
          <span className="set-hint">{companion.detail}</span>
        </span>
        <InfoHint label={companion.label}>{companion.hint}</InfoHint>
        <Switch label={companion.name} checked={companion.checked} disabled={disabled || companion.disabled} onCheckedChange={companion.onChange} />
      </div>
      {companion.error ? <p role="alert" className="mx-2 mb-1 text-xs text-critical">{companion.error}</p> : null}
    </div>
  )
  return (
    <div data-setting-companion className="mt-2 border-t border-line pt-2 pl-3">
      <div className="flex min-h-11 items-center gap-1">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{companion.label}</span>
          <span className="block text-xs text-ink-faint">{companion.detail}</span>
        </span>
        <InfoHint label={companion.label}>{companion.hint}</InfoHint>
        <Switch label={companion.name} checked={companion.checked} disabled={disabled || companion.disabled} onCheckedChange={companion.onChange} />
      </div>
      {companion.error ? <p role="alert" className="mt-1 text-xs sg-notice sg-notice-critical sg-notice-message">{companion.error}</p> : null}
    </div>
  )
}
