import { newConversationPath } from '@sillage/protocol'
import { Archive, ChevronRight, PanelLeftClose, Plus } from 'lucide-react'
import { createContext, useCallback, useContext, useRef, type ReactNode, type RefObject } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { rove, useRovingFocus, useRovingIn } from '../../lib/roving-focus'
import { useScrollMemory } from '../../lib/scroll-memory'
import { ariaKeys, shortcutKeys } from '../../lib/shortcuts'
import { buttonClass, Count, IconButton, KeyTip, SideHead, SideList, Tooltip } from '../ui'

/** What every column needs from the shell, without threading it through each list. */
export const NavChromeContext = createContext<{ onFold: () => void }>({ onFold: () => {} })

/** Lines of a column that hold several controls. What stands between them, a heading or « Nouvelle session », is a line too. */
const LINES = { rows: '.desk-side-row, .sidebar-session, .nav-topic-head', others: true }

/**
 * For the list of a column, found again where it was left: a glance at another space unmounts it.
 * One Tab stop for all of it, whatever its length.
 */
export function useColumnScroll(space: string): RefObject<HTMLDivElement | null> {
  const list = useRef<HTMLDivElement>(null)
  useScrollMemory(list, `column:${space}`, 'always')
  useRovingIn(list, LINES)
  return list
}

/** Puts the column away. Last in its head in every space, so the way out never moves. */
export function FoldKey() {
  const t = useTranslate()
  const { onFold } = useContext(NavChromeContext)
  const fold = t('shell.column.fold')
  return (
    <Tooltip label={<KeyTip label={fold} shortcut={shortcutKeys('toggleColumn')} />} side="bottom">
      <IconButton size="sm" label={fold} tooltipDisabled aria-keyshortcuts={ariaKeys('toggleColumn')} onClick={onFold} data-nav-fold=""><PanelLeftClose size={16} /></IconButton>
    </Tooltip>
  )
}

/** The head of a list: its name, its own keys, then the fold key. A project has its banner instead. */
export function ColumnHead({ title, lead, actions }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  return <SideHead title={title} lead={lead}>{actions}<FoldKey /></SideHead>
}

export function NewConversationLink({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  return (
    <NavLink to={newConversationPath(projectId)} className={buttonClass({ size: 'sm', className: 'nav-new-conversation' })}>
      <Plus size={16} className="shrink-0" />
      <span className="whitespace-normal text-balance">{projectId === null ? t('discussions.new') : t('draft.title')}</span>
    </NavLink>
  )
}

/**
 * List heading inside a column: a name, how many, and the list's own actions. With `link`, the heading
 * is a line that opens its list as a page, `link.hint` saying so, and shows when that page is there.
 */
export function ColumnHeading({ label, count, tone, link, children }: {
  label: string
  count?: number
  tone?: 'caution'
  link?: { to: string; current: boolean; hint?: string }
  children?: ReactNode
}) {
  // Among the lines of a list it is one of them; over the list, a group of its own.
  const keys = useCallback((node: HTMLElement | null) => node && !node.closest('.nav-column-scroll') ? rove(node, () => ({ axis: 'x' })) : undefined, [])
  return (
    <div ref={keys} className="sidebar-sessions-heading">
      {link
        ? <Tooltip label={link.hint ?? label} disabled={!link.hint} side="right">
          <Link to={link.to} aria-current={link.current ? 'page' : undefined} className="nav-heading-link">{label}{count === undefined ? null : <Count tone={tone}>{count}</Count>}</Link>
        </Tooltip>
        // Over the whole list, with its keys, it counts quietly; between two lists, as those that open.
        : <span>{label}{count === undefined ? null : children ? <span className="nav-count">{count}</span> : <Count tone={tone}>{count}</Count>}</span>}
      {children}
    </div>
  )
}

/** Put away sessions at the foot of a list, folded behind how many they are. One Tab stop of its own. */
export function ArchivesFoot({ space, count, open, disabled, onOpenChange, children }: {
  space: string
  count: number
  open: boolean
  /** Held open by a filter that reaches them too. */
  disabled?: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const t = useTranslate()
  const id = `sidebar-archives-${space}`
  return (
    <div ref={useRovingFocus(LINES)} className="sidebar-archives">
      <button type="button" onClick={() => onOpenChange(!open)} disabled={disabled} aria-expanded={open} aria-controls={id}>
        <Archive size={16} /><span>{t('shell.conversations.archived', { count: String(count) })}</span><ChevronRight size={14} />
      </button>
      {open ? <SideList id={id}>{children}</SideList> : null}
    </div>
  )
}
