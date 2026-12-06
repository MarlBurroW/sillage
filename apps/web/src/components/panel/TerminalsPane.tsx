import { PanelEmptyState } from './PanelEmptyState'
import { TooltipButton } from '../ui/Tooltip'
import { Bell, Loader, Plus, SquareTerminal as TerminalIcon, X } from 'lucide-react'
import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useRef, useState } from 'react'
import { MAX_TERMINALS_PER_PROJECT, type TerminalDto } from '@sillage/protocol'
import { useActions, useRunAction } from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { clearFocusedTerminal, useFocusedTerminal } from '../../lib/panel'
import { useProjects } from '../../lib/projects'
import {
  useCloseTerminal,
  useOpenTerminal,
  useRefreshTerminals,
  useRelaunchTerminal,
  useRenameTerminal,
  useReorderTerminals,
  useTerminals,
} from '../../lib/terminals'
import { useDragSensors } from '../nav/shared'
import { Banner, Button, cx } from '../ui'
import { TerminalView } from './TerminalView'

/**
 * Terminal tabs above the active terminal. Lists belong to projects and are shared across
 * session/project views; each tab names its shell directory. Only new-terminal cwd depends on
 * current context. Keep every view mounted so switching neither interrupts commands nor clears
 * screens while PTYs continue.
 */
export function TerminalsPane({
  projectId,
  /** Present in conversation views to open terminals in their cwd. */
  conversationId,
  visible,
}: {
  projectId: string
  conversationId?: string
  visible: boolean
}) {
  const { data: terminals, error, isPending } = useTerminals(projectId, visible)
  const { data: projects } = useProjects()
  const open = useOpenTerminal(projectId)
  const close = useCloseTerminal(projectId)
  const rename = useRenameTerminal(projectId)
  const relaunch = useRelaunchTerminal(projectId)
  const refresh = useRefreshTerminals(projectId)
  const { data: actions } = useActions()
  const runAction = useRunAction()
  const [active, setActive] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  /** Tabs with output, or a bell, the user has not seen yet. */
  const [unseen, setUnseen] = useState<ReadonlyMap<string, 'output' | 'bell'>>(new Map())
  const t = useTranslate()
  const reorder = useReorderTerminals(projectId)
  const sensors = useDragSensors()

  /** The tab order is the project's: every viewer and device sees the one the user dragged. */
  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (!terminals || !over || dragged.id === over.id) return
    const from = terminals.findIndex((terminal) => terminal.id === dragged.id)
    const to = terminals.findIndex((terminal) => terminal.id === over.id)
    if (from === -1 || to === -1) return
    reorder.mutate(arrayMove(terminals, from, to).map((terminal) => terminal.id))
  }

  const workspacePath = projects?.find((project) => project.id === projectId)?.workspacePath

  // Selection follows the list: closed terminals must not leave views targeting nothing.
  useEffect(() => {
    if (!terminals) return
    setActive((current) =>
      current && terminals.some((terminal) => terminal.id === current)
        ? current
        : (terminals[0]?.id ?? null),
    )
  }, [terminals])

  // Bring action-opened terminals forward as soon as refetched lists contain them.
  const focused = useFocusedTerminal()
  useEffect(() => {
    if (!focused || !terminals?.some((terminal) => terminal.id === focused)) return
    setActive(focused)
    clearFocusedTerminal()
  }, [focused, terminals])

  // What the user looks at is seen.
  useEffect(() => {
    if (!visible || !active) return
    setUnseen((current) => {
      if (!current.has(active)) return current
      const next = new Map(current)
      next.delete(active)
      return next
    })
  }, [active, visible])

  const mark = (id: string, kind: 'output' | 'bell') =>
    setUnseen((current) => {
      if (current.get(id) === kind || current.get(id) === 'bell') return current
      return new Map(current).set(id, kind)
    })

  const full = (terminals?.length ?? 0) >= MAX_TERMINALS_PER_PROJECT
  const openNew = () =>
    open.mutate({ conversationId }, {
      onSuccess: (created) => setActive(created.id),
    })

  /** Where the shell is: the workspace, a worktree's directory, or wherever a `cd` took it. */
  const dirLabel = (terminal: TerminalDto) => {
    const path = terminal.currentCwd ?? terminal.cwd
    return path === workspacePath ? t('terminal.dir.workspace') : (path.split(/[\\/]/).filter(Boolean).pop() ?? path)
  }

  const activeTerminal = terminals?.find((terminal) => terminal.id === active)
  /** The action an ended action terminal ran (`<id>:logs` for a service's journal). */
  const actionOf = (terminal: TerminalDto) => {
    const id = terminal.actionId?.replace(/:logs$/, '')
    return id ? (actions?.find((action) => action.id === id) ?? null) : null
  }
  const restart = (terminal: TerminalDto) => {
    if (!terminal.actionId) {
      relaunch.mutate(terminal.id)
      return
    }
    const action = actionOf(terminal)
    if (action) runAction.mutate({ action, op: terminal.actionId.endsWith(':logs') ? 'logs' : 'run', ...(conversationId ? { conversationId } : {}) })
  }
  const failure = error ?? open.error ?? close.error ?? relaunch.error ?? rename.error ?? reorder.error

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 items-center gap-px overflow-x-auto border-b border-line">
        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToHorizontalAxis]} onDragEnd={onDragEnd}>
          <SortableContext items={(terminals ?? []).map((terminal) => terminal.id)} strategy={horizontalListSortingStrategy}>
            {(terminals ?? []).map((terminal) => (
              <TerminalTab
                key={terminal.id}
                terminal={terminal}
                active={terminal.id === active}
                notice={terminal.id === active && visible ? undefined : unseen.get(terminal.id)}
                editing={editing === terminal.id}
                dirLabel={dirLabel(terminal)}
                onSelect={() => setActive(terminal.id)}
                onEdit={() => setEditing(terminal.id)}
                onRenamed={(title) => {
                  setEditing(null)
                  if (title && title !== terminal.title) rename.mutate({ id: terminal.id, title })
                }}
                onClose={() => close.mutate(terminal.id)}
              />
            ))}
          </SortableContext>
        </DndContext>

        <TooltipButton
          type="button"
          // Select newly created terminals: clicking plus without visible change would appear ineffective.
          onClick={openNew}
          disabled={full || open.isPending}
          aria-label={t('terminal.new')}
          title={full ? t('terminal.max', { max: MAX_TERMINALS_PER_PROJECT }) : t('terminal.new')}
          className="flex size-8 shrink-0 items-center justify-center text-ink-faint hover:text-ink disabled:opacity-40"
        >
          {open.isPending ? <Loader size={13} className="animate-spin" /> : <Plus size={14} />}
        </TooltipButton>
      </div>

      {failure ? (
        <div className="p-2">
          <Banner>{failure instanceof Error ? failure.message : t('terminal.unavailable')}</Banner>
        </div>
      ) : null}

      {isPending ? (
        <p className="flex items-center gap-1.5 px-2.5 py-2 text-xs text-ink-faint">
          <Loader size={11} className="animate-spin" />
          {t('terminal.loading')}
        </p>
      ) : null}

      {terminals?.length === 0 ? (
        <PanelEmptyState>
          <span className="grid size-12 place-items-center rounded-xl border border-line bg-surface-high text-ink-faint">
            <TerminalIcon size={22} />
          </span>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-ink">{t('terminal.empty.title')}</p>
            <p className="max-w-[22rem] text-xs text-ink-faint">
              {t('terminal.empty.description')}
            </p>
          </div>
          <Button size="sm" disabled={open.isPending} onClick={openNew}>
            {open.isPending ? <Loader size={14} className="animate-spin" /> : <Plus size={14} />}
            {t('terminal.new')}
          </Button>
        </PanelEmptyState>
      ) : null}

      {/* Daemon restart ended the process: retain its last screen and start again in the same tab. */}
      {activeTerminal?.interrupted ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface-high px-2.5 py-1.5">
          <p className="text-[0.6875rem] text-ink-faint">{t('terminal.interrupted')}</p>
          {!activeTerminal.actionId || actionOf(activeTerminal) ? (
            <Button
              size="sm"
              disabled={relaunch.isPending || runAction.isPending}
              onClick={() => restart(activeTerminal)}
            >
              {activeTerminal.actionId ? t('terminal.relaunchAction') : t('terminal.relaunch')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {(terminals ?? []).map((terminal) => (
        <div
          key={terminal.id}
          className={cx(
            'min-h-0 min-w-0 flex-1',
            terminal.id === active && visible ? 'block' : 'hidden',
          )}
        >
          <TerminalView
            projectId={projectId}
            terminalId={terminal.id}
            visible={terminal.id === active && visible}
            onActivity={() => mark(terminal.id, 'output')}
            onBell={() => mark(terminal.id, 'bell')}
            onSubmit={refresh}
            onEnded={refresh}
          />
        </div>
      ))}
    </div>
  )
}

/**
 * One tab. Dragged as a whole like a session row: the mouse after a few pixels, so clicks and
 * double-clicks stay clicks; a finger after a long press, so the bar still scrolls.
 */
function TerminalTab({
  terminal,
  active,
  notice,
  editing,
  dirLabel,
  onSelect,
  onEdit,
  onRenamed,
  onClose,
}: {
  terminal: TerminalDto
  active: boolean
  notice: 'output' | 'bell' | undefined
  editing: boolean
  dirLabel: string
  onSelect: () => void
  onEdit: () => void
  onRenamed: (title: string | null) => void
  onClose: () => void
}) {
  const t = useTranslate()
  // Renaming puts a text field in the tab: no dragging while its text can be selected. dnd-kit's
  // attributes are left out: they would make the tab a button around its own buttons, describe
  // keyboard dragging this list does not offer, and mark the rename field disabled.
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: terminal.id, disabled: editing })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...listeners}
      data-terminal-tab={terminal.id}
      className={cx(
        'group/term flex h-8 shrink-0 items-center gap-1 border-r border-line pr-1 pl-2.5',
        active ? 'bg-surface text-ink' : 'bg-sunken text-ink-faint',
        isDragging && 'relative z-10 shadow-md',
      )}
    >
      {editing ? (
        <TitleInput initial={terminal.title} label={t('terminal.tab.rename', { title: terminal.title })} onDone={onRenamed} />
      ) : (
        <TooltipButton
          type="button"
          onClick={onSelect}
          onDoubleClick={onEdit}
          title={`${terminal.currentCwd ?? terminal.cwd} · ${t('terminal.tab.renameHint')}`}
          className="flex items-baseline gap-1.5 text-xs"
        >
          {terminal.title}
          <span className="text-[0.625rem] text-ink-faint">{dirLabel}</span>
        </TooltipButton>
      )}
      {notice === 'bell' ? (
        <span role="img" aria-label={t('terminal.tab.bell')} className="flex shrink-0 text-caution">
          <Bell size={11} />
        </span>
      ) : (
        // Running, ended or failed; a ring marks output not seen yet.
        <span
          role="img"
          aria-label={notice ? t('terminal.tab.unseen') : terminal.alive ? t('terminal.tab.shellAlive') : t('terminal.tab.shellDone')}
          className={cx(
            'size-1.5 shrink-0 rounded-full',
            // Signal failed action commands without opening their tab.
            terminal.alive ? 'bg-positive' : terminal.exitCode ? 'bg-critical' : 'bg-ink-faint/50',
            notice && 'ring-2 ring-accent ring-offset-1 ring-offset-sunken',
          )}
        />
      )}
      <TooltipButton
        type="button"
        onClick={onClose}
        aria-label={t('terminal.tab.close', { title: terminal.title })}
        className="rounded p-0.5 text-ink-faint opacity-0 hover:text-ink group-hover/term:opacity-100 pointer-coarse:opacity-100"
      >
        <X size={12} />
      </TooltipButton>
    </div>
  )
}

/** Inline tab rename: Enter or leaving the field saves, Escape cancels. */
function TitleInput({ initial, label, onDone }: { initial: string; label: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(initial)
  const done = useRef(false)
  const finish = (title: string | null) => {
    if (done.current) return
    done.current = true
    onDone(title)
  }
  return (
    <input
      autoFocus
      value={value}
      maxLength={60}
      aria-label={label}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(value.trim() || null)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(value.trim() || null)
        else if (event.key === 'Escape') finish(null)
      }}
      className="w-28 rounded-sm border border-accent bg-surface px-1 text-xs text-ink outline-none"
    />
  )
}
