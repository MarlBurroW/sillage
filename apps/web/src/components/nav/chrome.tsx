import { newConversationPath } from '@sillage/protocol'
import { PanelLeftClose, Plus } from 'lucide-react'
import { createContext, useCallback, useContext, useRef, type ReactNode, type RefCallback, type RefObject } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { rove, useRovingFocus, useRovingIn } from '../../lib/roving-focus'
import { useScrollMemory } from '../../lib/scroll-memory'
import { ariaKeys, shortcutKeys } from '../../lib/shortcuts'
import { buttonClass, IconButton } from '../ui'
import { KeyTip, Tooltip } from '../ui/Tooltip'

/** What every column needs from the shell, without threading it through each list. */
export const NavChromeContext = createContext<{ onFold: () => void }>({ onFold: () => {} })

/** Lines of a column that hold several controls. What stands between them, a heading or « Nouvelle session », is a line too. */
const LINES = { rows: '.sidebar-session, .nav-topic-head', others: true }

/** The same single stop for a shorter list beside the main one: archives, a space's own links. */
export function useColumnLines(): RefCallback<HTMLElement> {
  return useRovingFocus(LINES)
}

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

/**
 * Column heading: the space's name, its own actions, then the control that puts the column away.
 * Same place in every space, so the way out never moves.
 */
export function ColumnHead({ title, lead, actions }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  const t = useTranslate()
  const { onFold } = useContext(NavChromeContext)
  const keys = useRovingFocus({ axis: 'x' })
  const fold = t('shell.column.fold')
  return (
    <div ref={keys} className="nav-column-head">
      {lead}
      <h2>{title}</h2>
      <span className="nav-column-actions">
        {actions}
        <Tooltip label={<KeyTip label={fold} shortcut={shortcutKeys('toggleColumn')} />} side="bottom">
          <IconButton size="sm" label={fold} tooltipDisabled aria-keyshortcuts={ariaKeys('toggleColumn')} onClick={onFold} data-nav-fold=""><PanelLeftClose size={17} /></IconButton>
        </Tooltip>
      </span>
    </div>
  )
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
 * List heading inside a column: a name, how many, and the list's own actions. With `link`, the
 * heading also opens its list as a page, and says when that page is the one shown.
 */
export function ColumnHeading({ label, count, tone, link, children }: {
  label: string
  count?: number
  tone?: 'caution'
  link?: { to: string; current: boolean }
  children?: ReactNode
}) {
  // Among the lines of a list it is one of them; over the list, a group of its own.
  const keys = useCallback((node: HTMLElement | null) => node && !node.closest('.nav-column-scroll') ? rove(node, () => ({ axis: 'x' })) : undefined, [])
  const content = <>{label}{count === undefined ? null : <span className={tone === 'caution' ? 'nav-count nav-count-caution' : 'nav-count'}>{count}</span>}</>
  return (
    <div ref={keys} className="sidebar-sessions-heading">
      {link
        ? <Link to={link.to} aria-current={link.current ? 'page' : undefined} className="nav-heading-link">{content}</Link>
        : <span>{content}</span>}
      {children}
    </div>
  )
}
