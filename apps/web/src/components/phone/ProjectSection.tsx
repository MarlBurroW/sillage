import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Button, EmptyState, IconButton, InfoHint, ListGroup, ListRow } from '../ui'

/**
 * A list a project holds, on a phone: its heading with what it is for behind the info button, the
 * rows or what to do while there are none, then the way to the same things shared by every project.
 */
export function ProjectSection({ title, hint, add, empty, shared, notice, children }: {
  title: string
  hint: string
  /** Absent for whoever may only read. */
  add?: { label: string; onClick: () => void; data?: Record<`data-${string}`, string> } | null
  /** What says it is empty; null once it holds something. */
  empty: { icon: ReactNode; title: string; description: string } | null
  shared?: { label: string; count: number; to: string } | null
  notice?: ReactNode
  children?: ReactNode
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-3">
      {notice}
      <section aria-label={title}>
        <h2 className="list-heading px-3.5">
          <span className="min-w-0 truncate">{title}</span>
          <InfoHint label={t('common.about', { name: title })}>{hint}</InfoHint>
          {add && !empty ? <IconButton label={add.label} onClick={add.onClick} className="-mr-3 ml-auto" {...add.data}><Plus size={20} /></IconButton> : null}
        </h2>
        {empty ? <EmptyState icon={empty.icon} title={empty.title} description={empty.description}
          action={add ? <Button icon={<Plus size={16} />} onClick={add.onClick} {...add.data}>{add.label}</Button> : undefined} /> : children}
      </section>
      {shared && shared.count > 0 ? <ListGroup><ListRow to={shared.to} title={shared.label} value={shared.count} /></ListGroup> : null}
    </div>
  )
}
