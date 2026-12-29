import type { PullRequestSummaryDto } from '@sillage/protocol'
import { BookMarked } from 'lucide-react'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import { pullKey, pullNote, pullPath, type PullSection, type PullTab } from '../../lib/pull-request-inbox'
import { ProjectMark } from '../ProjectMark'
import { DataTable, ListCard, ListCards, Tooltip, type TableColumn } from '../ui'
import { CHECK_ICONS, NOTE_TONES, PullIcon } from './PullList'

/** The state of the checks, its words in a tooltip; nothing where there is nothing to say. */
export function ChecksMark({ checks, size = 16 }: { checks: PullRequestSummaryDto['checks']; size?: number }) {
  const t = useTranslate()
  if (checks === 'none' || checks === 'unknown') return null
  const { icon: Icon, tone } = CHECK_ICONS[checks]
  const label = t(`worktrees.pr.checks.${checks}`)
  return <Tooltip label={label}><span role="img" aria-label={label} data-above="" className={`shrink-0 ${tone}`}><Icon size={size} aria-hidden="true" /></span></Tooltip>
}

/** What a change adds and takes away, in figures of one width. */
export function Lines({ added, removed }: { added: number; removed: number }) {
  return <span className="tabular-nums"><span className="text-positive">+{added}</span> <span className="text-critical">−{removed}</span></span>
}

/**
 * The pull requests of a page, one card for each thing expected of the reader. The columns are the
 * same from a card to the next: sizes, checks and ages are read straight down the page.
 */
export function PullTable({ sections, tab, projectId, placed }: {
  sections: PullSection[]
  tab: PullTab
  projectId: string | null
  /** The page names their repository. */
  placed: boolean
}) {
  const t = useTranslate()
  const { data: projects } = useProjects()
  useNow(60_000)
  const columns: TableColumn<PullRequestSummaryDto>[] = [
    { id: 'state', label: t('pulls.title'), silent: true, width: '1rem', cell: (pull) => <PullIcon draft={pull.draft} /> },
    { id: 'title', label: t('pulls.title'), width: 'minmax(0, 1fr)', cell: (pull) => <Title pull={pull} tab={tab} /> },
    // Under « All », the card says it.
    ...(placed || tab === 'all' ? [] : [{
      id: 'repo', label: t('pulls.places.projects'), width: '7.25rem', from: 700,
      cell: (pull: PullRequestSummaryDto) => {
        const project = projects?.find((entry) => entry.id === pull.projectId)
        return <>
          {project ? <ProjectMark project={project} size={16} /> : <BookMarked size={16} aria-hidden="true" className="shrink-0 text-ink-faint" />}
          <span className="truncate">{project?.name ?? pull.repo.split('/')[1]}</span>
        </>
      },
    }]),
    { id: 'size', label: t('pulls.files'), width: '5.25rem', from: 640, figures: true, cell: (pull) => (
      <span className="flex min-w-0 flex-col"><Lines added={pull.added} removed={pull.removed} /><span className="truncate text-ink-faint">{t(pull.files > 1 ? 'pulls.size.many' : 'pulls.size.one', { count: pull.files })}</span></span>
    ) },
    { id: 'checks', label: t('pulls.checks'), silent: true, width: '1rem', cell: (pull) => <ChecksMark checks={pull.checks} /> },
    { id: 'age', label: t('pulls.readAt', { age: '' }), silent: true, width: '6.25rem', align: 'end', figures: true, cell: (pull) => relativeDate(pull.updatedAt) },
  ]
  return (
    <ListCards data-pull-list={tab}>
      {sections.map(({ key, expects, name, pulls }) => {
        const title = expects ? t(expects) : name
        return (
          <ListCard key={key} title={title} content="bare">
            <DataTable tall head={false} label={title ?? t('pulls.title')} name="title" columns={columns} rows={pulls} rowKey={pullKey}
              line={(pull) => ({ to: pullPath(pull, projectId), data: { 'data-pull': pullKey(pull) } })} />
          </ListCard>
        )
      })}
    </ListCards>
  )
}

function Title({ pull, tab }: { pull: PullRequestSummaryDto; tab: PullTab }) {
  const t = useTranslate()
  // Where the card already says what is expected, only one's own say more: what holds them back.
  const note = tab === 'review' ? null : pullNote(pull)
  const author = !pull.mine ? pull.author ?? t('pulls.ghost') : tab === 'mine' ? null : t('pulls.you')
  return (
    <span className="desk-td-name">
      <span className="truncate">{pull.title}</span>
      <span className="flex min-w-0 gap-3">
        <span className="shrink-0 tabular-nums">#{pull.number}</span>
        {author ? <span className="truncate text-ink-soft">{author}</span> : null}
        {note ? <span className={`truncate ${NOTE_TONES[note.tone]}`}>{t(note.key)}</span> : pull.draft ? <span className="truncate">{t('worktrees.pr.draft')}</span> : null}
      </span>
    </span>
  )
}
