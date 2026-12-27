import { CARD_CLOSED_COLUMNS, CARD_COLUMNS, conversationPath, type PullRequestDetailDto, type PullRequestRef } from '@sillage/protocol'
import { Plus, SquareKanban } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { cardHref } from '../../lib/card-refs'
import { useCards, useCreateCard } from '../../lib/cards'
import { useTranslate } from '../../lib/i18n'
import { useLinkPullRequestCard, usePullRequestLinks } from '../../lib/pull-request-inbox'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { columnLabel } from '../board/columns'
import { Banner, IconButton, cx } from '../ui'
import { PickerDialog, type PickerGroup } from '../ui/PickerDialog'

const CHIP = 'inline-flex min-h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-line px-2 text-xs text-ink-soft hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11'
const NEW_CARD = ''

/**
 * What works on this pull request in Sillage, above its tabs: the sessions started on it, the cards
 * it belongs to. On a phone another card is linked from « ⋯ » too, hence `picking` held by the page.
 */
export function PullLinks({ pull, refOf, picking, onPicking: setPicking }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  picking: boolean
  onPicking: (picking: boolean) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data } = usePullRequestLinks(refOf)
  const { projectId } = pull
  if (!data || (!projectId && data.cards.length + data.sessions.length === 0)) return null
  const chip = phone ? 'tab-chip max-w-full' : cx(CHIP, 'md:max-w-72')
  return (
    <div data-pull-links className={phone ? 'tab-chips flex flex-wrap gap-x-2 px-4 pb-2' : 'flex flex-wrap items-center gap-1.5 px-4 py-2.5 md:px-6'}>
      {data.sessions.map((session) => (
        <Link key={session.id} to={conversationPath(session)} title={session.title} className={chip}>
          <AgentIcon agent={session.agent} size={13} /><span className="truncate">{session.title}</span>
        </Link>
      ))}
      {data.cards.map((card) => (
        <Link key={card.id} to={cardHref(card.projectId, card.number)} title={`${card.title} · ${columnLabel(card.column)}`} className={chip}>
          <SquareKanban size={13} className="shrink-0 text-ink-faint" /><span className="shrink-0 text-ink-faint">#{card.number}</span><span className="truncate">{card.title}</span>
        </Link>
      ))}
      {projectId ? <>
        {data.cards.length > 0
          ? phone ? null : <IconButton size="sm" label={t('pulls.card.link')} className="pointer-coarse:size-11" onClick={() => setPicking(true)}><Plus size={15} /></IconButton>
          : <button type="button" onClick={() => setPicking(true)} className={phone ? chip : cx(CHIP, 'border-dashed')}><SquareKanban size={13} className="shrink-0" />{t('pulls.card.link')}</button>}
        <CardPicker pull={pull} refOf={refOf} projectId={projectId} linked={data.cards.map((card) => card.id)} open={picking} onOpenChange={setPicking} />
      </> : null}
    </div>
  )
}

/** Its own card, or one already on the board: open ones first, since search still reaches the others. */
function CardPicker({ pull, refOf, projectId, linked, open, onOpenChange }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  projectId: string
  linked: string[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslate()
  const { data: cards } = useCards(open ? projectId : undefined)
  const create = useCreateCard(projectId)
  const link = useLinkPullRequestCard()
  const groups = useMemo((): PickerGroup[] => [
    { choices: [{ value: NEW_CARD, label: t('pulls.card.new') }] },
    ...[...CARD_COLUMNS].sort((a, b) => Number(CARD_CLOSED_COLUMNS.includes(a)) - Number(CARD_CLOSED_COLUMNS.includes(b))).map((column) => ({
      title: columnLabel(column),
      choices: (cards ?? []).filter((card) => card.column === column && !linked.includes(card.id)).sort((a, b) => a.position - b.position)
        .map((card) => ({ value: card.id, label: `#${card.number} ${card.title}` })),
    })),
  ], [cards, linked, t])
  const pick = async (id: string) => {
    // `github: false`: on a board linked to GitHub, a card for a pull request must not open an issue.
    const cardId = id || (await create.mutateAsync({ title: pull.title.slice(0, 200), description: pull.url, github: false })).id
    await link.mutateAsync({ ref: refOf, cardId })
  }
  const error = create.error ?? link.error
  return <>
    <PickerDialog open={open} onOpenChange={onOpenChange} title={t('pulls.card.link')} search={t('conversation.card.link.search')} groups={groups} value="-"
      onPick={(id) => { create.reset(); link.reset(); pick(id).catch(() => {}) }} />
    {error ? <div className="w-full"><Banner>{error.message}</Banner></div> : null}
  </>
}
