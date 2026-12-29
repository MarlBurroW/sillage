import { ChevronRight } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { Bone, Bones, cx } from '../ui'
import './panel.css'

/**
 * A line of a tool: 56 px, a glyph, a name, its state under it, its keys at the right. What the tool
 * panel lists on larger screens (panel.css, section 5); a phone has its own rows.
 */
export function ToolLine({ icon, name, detail, ends, onOpen, open, className, ...props }: Omit<ComponentPropsWithRef<'div'>, 'title' | 'children'> & {
  icon: ReactNode
  /** With its tags: they stand after it, it is what shortens. */
  name: ReactNode
  detail?: ReactNode
  /** Buttons `size="low"`, `IconButton size="sm"`. */
  ends?: ReactNode
  /** The whole line is then its button; the keys stay their own. */
  onOpen?: () => void
  /** Something unfolds under it. */
  open?: boolean
}) {
  const main = (
    <>
      <span className="tool-line-name">{name}</span>
      {detail ? <span className="tool-line-detail">{detail}</span> : null}
    </>
  )
  return (
    <div {...props} className={cx('tool-line', className)}>
      <span className="tool-line-icon">{icon}</span>
      {onOpen
        ? <button type="button" className="tool-line-main" aria-expanded={open} onClick={onOpen}>{main}</button>
        : <div className="tool-line-main">{main}</div>}
      {ends ? <div className="tool-line-ends">{ends}</div> : null}
    </div>
  )
}

/** The head of a group: 36 px, its words, its figure, what acts on all of it. */
export function ToolHead({ children, className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={cx('tool-head', className)}>{children}</div>
}

/** The arrow of what unfolds, turned as it opens. */
export function FoldArrow({ open }: { open: boolean }) {
  return <ChevronRight size={14} aria-hidden="true" className="tool-fold" data-open={open ? '' : undefined} />
}

/** How many lines were added and taken away. */
export function Changed({ added, removed }: { added: number; removed: number }) {
  return (
    <>
      {added > 0 ? <span className="tool-changed shrink-0 text-positive tabular-nums">+{added}</span> : null}
      {removed > 0 ? <span className="tool-changed shrink-0 text-critical tabular-nums">−{removed}</span> : null}
    </>
  )
}

const BONES = ['w-2/5', 'w-3/5', 'w-1/3']

/** The lines of a tool while they are read, for `PageState` is a page's. */
export function ToolBones({ rows, label }: { rows: number; label?: string }) {
  return <Bones label={label}><div className="tool-bones">{Array.from({ length: rows }, (_, row) => <Bone key={row} className={cx('h-3', BONES[row % BONES.length])} />)}</div></Bones>
}
