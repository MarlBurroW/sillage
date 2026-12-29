import { CARD_CLOSED_COLUMNS, CARD_COLUMNS, conversationPath, type PullRequestDetailDto, type PullRequestRef } from '@sillage/protocol'
import { Plus, SquareKanban } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { cardHref } from '../../lib/card-refs'
import { useCards, useCreateCard } from '../../lib/cards'
import { useTranslate } from '../../lib/i18n'
import { useLinkPullRequestCard, usePullRequestLinks } from '../../lib/pull-request-inbox'
import { AgentIcon } from '../AgentIcon'
import { columnLabel } from '../board/columns'
import { Banner, IconButton, Tooltip } from '../ui'
import { PickerDialog, type PickerGroup } from '../ui/PickerDialog'
import { SIDE_LINE, SideSection } from './SideSection'

const NEW_CARD = ''

/**
 * What works on this pull request in Sillage, above its tabs, on a phone: the sessions started on it,
 * the cards it belongs to. Another card is linked from « ⋯ » too, hence `picking` held by the page.
 */
export function PullLinks({ pull, refOf, picking, onPicking: setPicking }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  picking: boolean
  onPicking: (picking: boolean) => void
}) {
  const t = useTranslate()
  const { data } = usePullRequestLinks(refOf)
  const { projectId } = pull
  if (!data || (!projectId && data.cards.length + data.sessions.length === 0)) return null
  const chip = 'tab-chip max-w-full'
  return (
    <div data-pull-links className="tab-chips flex flex-wrap gap-x-2 px-4 pb-2">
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
        {data.cards.length > 0 ? null
          : <button type="button" onClick={() => setPicking(true)} className={chip}><SquareKanban size={13} className="shrink-0" />{t('pulls.card.link')}</button>}
        <CardPicker pull={pull} refOf={refOf} projectId={projectId} linked={data.cards.map((card) => card.id)} open={picking} onOpenChange={setPicking} />
      </> : null}
    </div>
  )
}

/** The same on larger screens, in the block beside the discussion. */
export function LinkedInSillage({ pull, refOf }: { pull: PullRequestDetailDto; refOf: PullRequestRef }) {
  const t = useTranslate()
  const { data } = usePullRequestLinks(refOf)
  const [picking, setPicking] = useState(false)
  const { projectId } = pull
  const linked = (data?.cards.length ?? 0) + (data?.sessions.length ?? 0)
  if (!data || (!projectId && linked === 0)) return null
  return (
    <div data-pull-links="" className="min-w-0">
      <SideSection title={t('pulls.inSillage')} aside={projectId && linked > 0 ? <IconButton size="sm" label={t('pulls.card.link')} aria-haspopup="dialog" onClick={() => setPicking(true)}><Plus size={16} /></IconButton> : null}>
        {data.sessions.map((session) => (
          <li key={session.id}><Tooltip label={session.title} side="left"><Link to={conversationPath(session)} className={SIDE_LINE}>
            <AgentIcon agent={session.agent} size={14} /><span className="truncate">{session.title}</span>
          </Link></Tooltip></li>
        ))}
        {data.cards.map((card) => (
          <li key={card.id}><Tooltip label={`${card.title}, ${columnLabel(card.column)}`} side="left"><Link to={cardHref(card.projectId, card.number)} className={SIDE_LINE}>
            <SquareKanban size={14} aria-hidden="true" className="shrink-0 text-ink-faint" /><span className="shrink-0 text-ink-faint tabular-nums">#{card.number}</span><span className="truncate">{card.title}</span>
          </Link></Tooltip></li>
        ))}
        {linked === 0 ? <li><button type="button" aria-haspopup="dialog" onClick={() => setPicking(true)} className={SIDE_LINE}><SquareKanban size={14} aria-hidden="true" className="shrink-0 text-ink-faint" />{t('pulls.card.link')}</button></li> : null}
      </SideSection>
      {projectId ? <CardPicker pull={pull} refOf={refOf} projectId={projectId} linked={data.cards.map((card) => card.id)} open={picking} onOpenChange={setPicking} /> : null}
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
