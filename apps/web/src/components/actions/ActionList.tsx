import {
  ExternalLink,
  Loader,
  MoreHorizontal,
  Pencil,
  Play,
  RotateCw,
  ScrollText,
  Server,
  ShieldQuestion,
  Square,
  SquareTerminal,
  Trash2,
  Zap,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { MachineProjectAction, ProjectActionDto } from '@sillage/protocol'
import {
  actionView,
  describeActionState,
  useApproveAction,
  useDeleteAction,
  useRunAction,
} from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { showTerminal } from '../../lib/panel'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { MENU_KITS, type MenuKit } from '../menu-kits'
import { LinesMenu } from '../panel/LinesMenu'
import { ToolLine } from '../panel/ToolLine'
import { Badge, Banner, Button, Card, ClampedBlock, ConfirmDialog, CutText, IconButton, IconLink, Menu, MenuItem, MenuSeparator, PageNotice, Tag, cx } from '../ui'
import { ActionDialog } from '../windows'

/**
 * Project actions in settings-list style. Each offers one named primary action matching state:
 * launch idle, stop services, view active task output, or review agent-proposed commands. A running
 * service also gets Restart beside it; logs and editing remain in menus. Shared by panel tab and header launcher. Launching keeps
 * the list in place (see `useRunAction`): the row's state follows the run.
 */
export interface ActionHandlers {
  onReview: (action: ProjectActionDto) => void
  onEdit: (action: ProjectActionDto) => void
  onDelete: (action: ProjectActionDto) => void
}

export function ActionList({
  actions,
  conversationId,
  handlers,
}: {
  actions: ProjectActionDto[]
  /** Conversation actions run within its worktree. */
  conversationId?: string
  handlers: ActionHandlers
}) {
  const run = useRunAction()
  const phone = usePhoneLayout()
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-line' })
  // Last-run ages move with time even when no action changes and the panel around stays still:
  // the clock only redraws the rows, which read the time as they draw (a run started after its last
  // tick is newer than it).
  useNow()

  const primary = (action: ProjectActionDto) => {
    const view = actionView(action)
    if (view.primary === 'review') handlers.onReview(action)
    else if (view.primary === 'output' && action.lastRun) showTerminal(action.lastRun.terminalId)
    else run.mutate({ action, op: view.primary === 'stop' ? 'stop' : 'run', conversationId })
  }

  if (!phone) {
    const menuOf = (kind: MenuKit, action: ProjectActionDto) => (
      <ActionMenuItems kind={kind} action={action} onRun={(op) => run.mutate({ action, op, conversationId })} onEdit={() => handlers.onEdit(action)} onDelete={() => handlers.onDelete(action)} />
    )
    return (
      <>
        {run.error ? <PageNotice tone="critical">{run.error.message}</PageNotice> : null}
        {/* ↑ ↓ from action to action, ← → along the keys of one. */}
        <LinesMenu line="data-action" menu={(id) => {
          const action = actions.find((entry) => entry.id === id)
          return action ? menuOf('context', action) : null
        }}>
          <div ref={list} role="list" className="tool-scroll tool-list">
            {actions.map((action) => (
              <ActionLine key={action.id} action={action} busy={run.isPending && run.variables?.action.id === action.id} onPrimary={() => primary(action)}
                onRun={(op) => run.mutate({ action, op, conversationId })} menu={menuOf('menu', action)} />
            ))}
          </div>
        </LinesMenu>
      </>
    )
  }

  return (
    <>
      {run.error ? (
        <div className="px-3 pt-2">
          <Banner>{run.error.message}</Banner>
        </div>
      ) : null}

      <ul className="flex flex-col gap-2 p-3">
        {actions.map((action) => (
          <ActionRow
            key={action.id}
            action={action}
            busy={run.isPending && run.variables?.action.id === action.id}
            onPrimary={() => primary(action)}
            onRun={(op) => run.mutate({ action, op, conversationId })}
            onEdit={() => handlers.onEdit(action)}
            onDelete={() => handlers.onDelete(action)}
          />
        ))}
      </ul>
    </>
  )
}

/**
 * Review/edit/delete dialogs belong to list hosts. Launcher lists live in popovers closed by dialog
 * clicks; dialogs owned by the list would disappear too.
 */
export function useActionDialogs(projectId: string) {
  const t = useTranslate()
  const approve = useApproveAction()
  const remove = useDeleteAction()
  const [reviewing, setReviewing] = useState<ProjectActionDto | null>(null)
  const [deleting, setDeleting] = useState<ProjectActionDto | null>(null)
  const [editing, setEditing] = useState<ProjectActionDto | 'new' | null>(null)
  const failure = approve.error ?? remove.error

  const handlers: ActionHandlers = {
    onReview: setReviewing,
    onEdit: setEditing,
    onDelete: setDeleting,
  }

  const dialogs = (
    <>
      {editing ? (
        <ActionDialog
          projectId={projectId}
          action={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <ConfirmDialog
        open={reviewing !== null}
        onOpenChange={(open) => { if (!open) setReviewing(null) }}
        title={t('actions.review.title', { label: reviewing?.label ?? '' })}
        confirmLabel={t('actions.review.confirm')}
        busy={approve.isPending}
        onConfirm={() => {
          const action = reviewing
          setReviewing(null)
          if (!action) return
          // Approving only clears the action for one-click runs: launching stays a separate,
          // deliberate click, so approving several proposals does not start them all at once.
          approve.mutate(action.id)
        }}
      >
        <p>
          {t(reviewing?.kind === 'service' ? 'actions.review.bodyService' : 'actions.review.bodyTask', {
            title: reviewing?.agentConversationTitle ?? t('actions.proposedInGone'),
          })}
        </p>
        <ClampedBlock max="12rem" title={reviewing?.label ?? ''} className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-xs break-all text-ink">
          <pre className="[font:inherit] whitespace-pre-wrap">{reviewing?.subdir ? `${reviewing.subdir}/ $ ` : '$ '}
          {reviewing?.command}</pre>
        </ClampedBlock>
        {reviewing?.url ? (
          <p className="text-xs text-ink-faint">{t('actions.opensAt', { url: reviewing.url })}</p>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={t('actions.delete.title', { label: deleting?.label ?? '' })}
        confirmLabel={t('actions.delete.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id)
          setDeleting(null)
        }}
      >
        <p>{t(deleting?.kind === 'service' ? 'actions.delete.bodyService' : 'actions.delete.bodyTask')}</p>
      </ConfirmDialog>
    </>
  )

  return { handlers, create: () => setEditing('new'), dialogs, failure }
}

type RunOp = 'run' | 'stop' | 'restart' | 'logs'

const PRIMARY = {
  review: { label: 'actions.review', icon: <ShieldQuestion size={14} /> },
  run: { label: 'actions.run', icon: <Play size={14} /> },
  stop: { label: 'actions.stop', icon: <Square size={13} /> },
  output: { label: 'actions.showOutput', icon: <SquareTerminal size={14} /> },
} as const

interface ActionRowProps {
  action: ProjectActionDto
  busy: boolean
  onPrimary: () => void
  onRun: (op: RunOp) => void
  onEdit: () => void
  onDelete: () => void
}

const KEY_ICONS = { run: <Play size={16} />, stop: <Square size={16} />, output: <SquareTerminal size={16} /> } as const

/** What an action offers beside its keys, under « … » and by a right click on its line. */
function ActionMenuItems({ action, kind, onRun, onEdit, onDelete }: Omit<ActionRowProps, 'busy' | 'onPrimary'> & { kind: MenuKit }) {
  const t = useTranslate()
  const { Item, Separator } = MENU_KITS[kind]
  const view = actionView(action)
  return (
    <>
      {action.service && (view.live || view.failed) ? <Item icon={<ScrollText size={16} />} onSelect={() => onRun('logs')}>{t('actions.logs')}</Item> : null}
      {/* Tasks, and services without systemd: their output is a terminal, not a journal. */}
      {!action.service && action.lastRun ? <Item icon={<SquareTerminal size={16} />} onSelect={() => showTerminal(action.lastRun!.terminalId)}>{t('actions.showOutput')}</Item> : null}
      <Item icon={<Pencil size={16} />} onSelect={onEdit}>{t('actions.edit')}</Item>
      <Separator />
      <Item icon={<Trash2 size={16} />} tone="critical" onSelect={onDelete}>{t('actions.delete')}</Item>
    </>
  )
}

/** In the tool panel: a line, its command and its state under its name, and one key that does what one expects of it now. */
export function ActionSummary({ action, onOpen, detail, ends }: {
  action: ProjectActionDto | MachineProjectAction; onOpen?: () => void; detail?: string; ends: ReactNode
}) {
  const t = useTranslate()
  const view = actionView(action)
  const isService = action.kind === 'service'
  return (
    <ToolLine role="listitem" data-action={action.id} onOpen={onOpen}
      icon={isService ? <Server /> : <SquareTerminal />}
      name={<>
        <span className="truncate" title={action.description || undefined}>{action.label}</span>
        {action.status === 'proposed' ? <Tag tone="caution">{t('actions.badge.proposed')}</Tag> : view.live ? <Tag tone="accent">{t('actions.badge.running')}</Tag> : view.failed ? <Tag tone="critical">{t('actions.badge.failed')}</Tag> : null}
      </>}
      detail={<>
        <CutText className="font-mono" text={`${action.subdir ? `${action.subdir}/ · ` : ''}${action.command}`} />
        <span className={cx('truncate', view.failed && action.status !== 'proposed' && 'text-critical')}>{detail ?? describeActionState(action, t)}</span>
      </>}
      ends={ends}
    />
  )
}

function ActionLine({ action, busy, onPrimary, onRun, menu }: Omit<ActionRowProps, 'onEdit' | 'onDelete'> & { menu: ReactNode }) {
  const t = useTranslate()
  const view = actionView(action)
  const isService = action.kind === 'service'
  const named = (key: 'actions.run' | 'actions.stop' | 'actions.showOutput' | 'actions.restart') => `${t(key)} : ${action.label}`
  // Its state on the way: a key that waits keeps the focus.
  const act = (run: () => void) => () => { if (!busy) run() }
  return (
    <ActionSummary action={action}
      ends={<>
        {view.href ? <IconLink size="sm" to={view.href} target="_blank" rel="noreferrer" label={t('actions.openUrl', { url: view.href.replace(/^https?:\/\//, '') })}><ExternalLink size={16} /></IconLink> : null}
        {/* Restart sits beside Stop: stopping then relaunching by hand is two clicks and a wait. */}
        {isService && view.live ? <IconButton size="sm" label={named('actions.restart')} aria-disabled={busy || undefined} onClick={act(() => onRun('restart'))}><RotateCw size={16} /></IconButton> : null}
        {view.primary === 'review'
          ? <Button size="low" variant="secondary" aria-label={`${t('actions.review')} : ${action.label}`} onClick={onPrimary}>{t('actions.review')}</Button>
          : <IconButton size="sm" label={named(PRIMARY[view.primary].label)} aria-busy={busy || undefined} onClick={act(onPrimary)}>{busy ? <Loader size={16} className="motion-safe:animate-spin" /> : KEY_ICONS[view.primary]}</IconButton>}
        <Menu trigger={<IconButton size="sm" label={t('actions.more')}><MoreHorizontal size={16} /></IconButton>}>{menu}</Menu>
      </>}
    />
  )
}

/**
 * Settings-style action row: icon tile, name, badges, command, status, primary named button, and
 * secondary menu.
 */
function ActionRow({
  action,
  busy,
  onPrimary,
  onRun,
  onEdit,
  onDelete,
}: ActionRowProps) {
  const t = useTranslate()
  const view = actionView(action)
  const isService = action.kind === 'service'
  const primary = PRIMARY[view.primary]

  const body = (
        <div className="flex items-start gap-3 px-5 py-4">
          <span
            className={cx(
              'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md',
              view.live ? 'bg-positive/15 text-positive' : 'bg-accent-wash text-accent',
            )}
          >
            {isService ? <Server size={15} /> : view.live ? <Loader size={15} className="animate-spin" /> : <Zap size={15} />}
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{action.label}</span>
              {action.status === 'proposed' ? <Badge tone="caution">{t('actions.badge.proposed')}</Badge> : null}
              {isService && view.live ? <Badge tone="positive">{t('actions.badge.running')}</Badge> : null}
              {view.failed ? <Badge tone="critical">{t('actions.badge.failed')}</Badge> : null}
            </div>
            <p title={action.command} className="truncate font-mono text-xs text-ink-faint">
              {action.subdir ? `${action.subdir}/ · ` : ''}
              {action.command}
            </p>
            {view.href ? (
              <a
                href={view.href}
                target="_blank"
                rel="noreferrer"
                className="flex min-w-0 items-center gap-1 text-xs text-accent hover:underline"
              >
                <span className="truncate">{view.href.replace(/^https?:\/\//, '')}</span>
                <ExternalLink size={12} className="shrink-0" />
              </a>
            ) : null}
            <p className="text-xs text-ink-faint">{describeActionState(action, t)}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`${t(primary.label)} : ${action.label}`}
              icon={busy ? <Loader size={14} className="animate-spin" /> : primary.icon}
              onClick={onPrimary}
            >
              {t(primary.label)}
            </Button>
            {/* Restart sits beside Stop: stopping then relaunching by hand is two clicks and a wait. */}
            {isService && view.live ? (
              <IconButton label={`${t('actions.restart')} : ${action.label}`} size="sm" disabled={busy} onClick={() => onRun('restart')}>
                <RotateCw size={14} />
              </IconButton>
            ) : null}
            <Menu trigger={<IconButton label={t('actions.more')} size="sm"><MoreHorizontal size={16} /></IconButton>}>
              {action.service && (view.live || view.failed) ? (
                <MenuItem icon={<ScrollText size={15} />} onSelect={() => onRun('logs')}>
                  {t('actions.logs')}
                </MenuItem>
              ) : null}
              {/* Tasks, and services without systemd: their output is a terminal, not a journal. */}
              {!action.service && action.lastRun ? (
                <MenuItem icon={<SquareTerminal size={15} />} onSelect={() => showTerminal(action.lastRun!.terminalId)}>
                  {t('actions.showOutput')}
                </MenuItem>
              ) : null}
              <MenuItem icon={<Pencil size={15} />} onSelect={onEdit}>
                {t('actions.edit')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Trash2 size={15} />} tone="critical" onSelect={onDelete}>
                {t('actions.delete')}
              </MenuItem>
            </Menu>
          </div>
        </div>
  )

  // Launcher cards would stack boxes inside a box: preserve anatomy with separator lines instead.
  return <li><Card>{body}</Card></li>
}
