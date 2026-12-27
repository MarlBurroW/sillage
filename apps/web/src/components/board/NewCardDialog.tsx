import { useEffect, useState } from 'react'
import { CARD_COLUMNS, type BoardLinkDto, type CardColumn, type CardDto } from '@sillage/protocol'
import { useCreateCard } from '../../lib/cards'
import { useCardDraft } from '../../lib/card-drafts'
import { useCurrentUser } from '../../lib/session'
import { useTranslate } from '../../lib/i18n'
import { Button, ChoiceList, Select } from '../ui'
import * as Sheet from '../ui/Sheet'
import { CardEditor } from './CardEditor'
import { columnLabel } from './columns'
import { GitHubMark } from './GitHubMark'

export function NewCardDialog({ projectId, link, topicId = null, column: shown = 'todo', open, onClose, onCreated }: {
  projectId: string; link: BoardLinkDto | null
  /** The topic the board shows: a card created there belongs to it. */
  topicId?: string | null
  /** The column on the screen of a phone, where the card is expected. */
  column?: CardColumn
  open: boolean; onClose: () => void; onCreated: (card: CardDto) => void
}) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { draft, setDraft, acknowledge } = useCardDraft(user?.id ?? '', `new:${projectId}`)
  const value = draft ?? { title: '', description: '' }
  // Chosen for this card alone: the next one goes where the board stands then.
  const [chosen, setColumn] = useState<CardColumn | null>(null)
  const column = chosen ?? shown
  useEffect(() => { if (open) setColumn(null) }, [open])
  // Null uses board settings; explicit choices affect only this card.
  const [target, setTarget] = useState<'local' | 'github' | null>(null)
  const where = target ?? link?.newCards ?? 'local'
  const create = useCreateCard(projectId)
  const submit = () => {
    if (!value.title.trim() || create.isPending) return
    create.mutate(
      { ...value, title: value.title.trim(), column, topicId, ...(link ? { github: where === 'github' } : {}) },
      { onSuccess: (card) => { acknowledge(value); setTarget(null); onCreated(card) } },
    )
  }
  return <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
    {/* What is typed is kept as a draft: closing loses nothing. */}
    <Sheet.Content width="40rem" busy={create.isPending} dirty={false}>
      <Sheet.Header title={t('board.create.title')} hint={t('board.create.filesHint')} busy={create.isPending} />
      <form className="flex min-h-0 flex-auto flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
        <Sheet.Body className="flex flex-col gap-5">
          <CardEditor {...value} onChange={setDraft} disabled={create.isPending} />
          <Select label={t('board.card.column')} value={column} onChange={setColumn} options={CARD_COLUMNS.map((value) => ({ value, label: columnLabel(value) }))} />
          {link ? (
            <ChoiceList
              label={t('board.github.create.where')}
              value={where}
              onChange={setTarget}
              options={[
                { value: 'local', label: t('board.github.create.local'), hint: t('board.github.create.local.hint') },
                { value: 'github', label: t('board.github.create.github', { repo: link.repo }), hint: t('board.github.create.github.hint'), icon: <GitHubMark size={14} /> },
              ]}
            />
          ) : null}
          {create.isError ? <p role="alert" className="text-sm sg-notice sg-notice-critical sg-notice-message">{create.error.message}</p> : null}
        </Sheet.Body>
        <Sheet.Footer>
          <Button type="button" variant="ghost" disabled={create.isPending} onClick={onClose}>{t('board.card.cancel')}</Button>
          <Button type="submit" disabled={!value.title.trim() || create.isPending}>{t(create.isPending ? 'board.card.saving' : 'board.create.submit')}</Button>
        </Sheet.Footer>
      </form>
    </Sheet.Content>
  </Sheet.Root>
}
