import { ArrowRightLeft, SquareKanban, Unlink } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useBoardLink } from '../../lib/board-link'
import { cardHref } from '../../lib/card-refs'
import { useCards } from '../../lib/cards'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen } from '../../lib/panel'
import { CardView, type CardTab } from '../board/CardView'
import { CardScreen } from '../phone/CardScreen'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Bone, Bones, Button, LoadFailed, MenuItem, StateTile } from '../ui'
import { PanelBar } from './PanelBar'
import { PanelEmptyState } from './PanelEmptyState'

/**
 * The card a conversation handles, or the one chosen on its board: the work item stays in view while
 * the agent works on it. Reads the board list rather than a per-card route: the board already polls
 * it and shares its cache, so edits made here and on the board agree.
 */
export function CardPane({ projectId, cardId, onSelectCard, onChange, onDetach, detaching = false, conversationId }: {
  projectId: string
  /** Null on a view of the project with no card open: there is one to choose. */
  cardId: string | null
  /** Shows another card in place: the board's. Elsewhere, one cited here opens there. */
  onSelectCard?: (number: number) => void
  /** Owner actions on the session's link; absent for readers, who cannot change it. */
  onChange?: () => void
  onDetach?: () => void
  detaching?: boolean
  conversationId?: string
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { data: linkState } = useBoardLink(projectId)
  const link = linkState?.link ?? null
  const query = useCards(projectId, link !== null)
  const { data: cards, isPending } = query
  const card = cards?.find((entry) => entry.id === cardId)
  const panel = usePhonePanel()
  const [tab, setTab] = useState<CardTab>('details')

  if (panel) {
    if (!card) return (
      <PanelPage title={t('panel.tab.card')}>
        <PanelEmptyState>
          <SquareKanban size={20} className="text-ink-faint" />
          <p className="text-sm text-ink-faint">{t(isPending ? 'panel.card.loading' : 'panel.card.missing')}</p>
        </PanelEmptyState>
      </PanelPage>
    )
    return <CardScreen key={card.id} card={card} projectId={projectId} link={link} back={panel.back} conversationId={conversationId} onSelectCard={(number) => navigate(cardHref(projectId, number))} menu={onChange || onDetach ? <>
      {onChange ? <MenuItem icon={<ArrowRightLeft size={14} />} onSelect={onChange}>{t('panel.card.change')}</MenuItem> : null}
      {onDetach ? <MenuItem icon={<Unlink size={14} />} disabled={detaching} onSelect={() => { onDetach(); panel.back.go() }}>{t('conversation.card.detach')}</MenuItem> : null}
    </> : undefined} />
  }
  if (card) return (
    <CardView key={card.id} card={card} projectId={projectId} link={link} tab={tab} onTab={setTab} conversationId={conversationId}
      onSelectCard={onSelectCard ?? ((number) => navigate(cardHref(projectId, number)))} onRemoved={onSelectCard ? () => setPanelOpen(false) : undefined}
      onChange={onChange} onDetach={onDetach} detaching={detaching} />
  )
  return (
    <>
      <PanelBar title={t('panel.tab.card')} />
      {cardId && !cards ? query.isError ? <LoadFailed title={t('board.desk.failed')} error={query.error} retry={query.refetch} /> : (
        <Bones><div className="flex flex-col gap-2 p-4 pt-5"><Bone className="h-4 w-3/5" /><Bone className="h-3 w-full" /><Bone className="h-3 w-4/5" /></div></Bones>
      ) : (
        <StateTile icon={<SquareKanban size={22} />} title={t(cardId ? 'panel.card.missing' : 'panel.card.choose')} text={cardId ? undefined : t('panel.card.choose.text')}
          // On the board itself, the cards are right there.
          action={onSelectCard ? undefined : <Button size="sm" variant="secondary" onClick={() => navigate(`/p/${projectId}/board`)}>{t('panel.card.openBoard')}</Button>} />
      )}
    </>
  )
}
