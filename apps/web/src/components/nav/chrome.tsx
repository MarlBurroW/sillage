import { newConversationPath } from '@sillage/protocol'
import { PanelLeftClose, Plus } from 'lucide-react'
import { createContext, useContext, useRef, type ReactNode, type RefObject } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useScrollMemory } from '../../lib/scroll-memory'
import { buttonClass, IconButton } from '../ui'

/** What every column needs from the shell, without threading it through each list. */
export const NavChromeContext = createContext<{ onFold: () => void }>({ onFold: () => {} })

/** For the list of a column, found again where it was left: a glance at another space unmounts it. */
export function useColumnScroll(space: string): RefObject<HTMLDivElement | null> {
  const list = useRef<HTMLDivElement>(null)
  useScrollMemory(list, `column:${space}`, 'always')
  return list
}

/**
 * Column heading: the space's name, its own actions, then the control that puts the column away.
 * Same place in every space, so the way out never moves.
 */
export function ColumnHead({ title, lead, actions }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  const t = useTranslate()
  const { onFold } = useContext(NavChromeContext)
  return (
    <div className="nav-column-head">
      {lead}
      <h2>{title}</h2>
      <span className="nav-column-actions">
        {actions}
        <IconButton size="sm" label={t('shell.column.fold')} onClick={onFold}><PanelLeftClose size={17} /></IconButton>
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
  const content = <>{label}{count === undefined ? null : <span className={tone === 'caution' ? 'nav-count nav-count-caution' : 'nav-count'}>{count}</span>}</>
  return (
    <div className="sidebar-sessions-heading">
      {link
        ? <Link to={link.to} aria-current={link.current ? 'page' : undefined} className="nav-heading-link">{content}</Link>
        : <span>{content}</span>}
      {children}
    </div>
  )
}
