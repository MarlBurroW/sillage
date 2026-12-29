import { useEffect, useState } from 'react'
import type { CardDto, CardExternalDto, CardNoteDto } from '@sillage/protocol'
import { ask } from '../../lib/ask'
import { useDetachCard, usePublishCard } from '../../lib/board-link'
import { useCardDraft, useCardNoteDraft } from '../../lib/card-drafts'
import { cardHref } from '../../lib/card-refs'
import { useAddCardNote, useCardNoteSaving, useCardSaving, useDeleteCard, useDeleteCardNote, useUpdateCard } from '../../lib/cards'
import { copyText } from '../../lib/clipboard'
import { translate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { pushToast } from '../../lib/toasts'
import { columnLabel } from './columns'

/** What is asked before a card goes, from its page as from the board. */
export function askRemoveCard(card: CardDto): Promise<boolean> {
  const issue = card.external && !card.external.detached ? card.external : null
  return ask(issue
    ? { title: translate('board.github.remove.confirm', { number: card.number }), body: translate('board.github.remove.confirm.body', { issue: issue.number }), confirmLabel: translate('board.files.removeConfirm.action') }
    : { title: translate('board.card.remove.confirm', { number: card.number }), body: translate('board.card.remove.confirm.body'), confirmLabel: translate('shell.delete') })
}

/** The address of a card, to send it to someone: said either way, a browser may refuse. */
export function copyCardLink(projectId: string, number: number): void {
  const link = `${window.location.origin}${cardHref(projectId, number)}`
  const say = (text: string) => pushToast({ kind: 'said', about: 'card-link', text }, { ttlMs: 5000 })
  void copyText(link).then((ok) => say(ok ? translate('board.card.linkCopied', { number }) : translate('board.card.linkNotCopied', { link })))
}

/** What a card's page can do, whatever it looks like: the drawer of a computer or the phone's screen. */
export function useCardDetails(card: CardDto, projectId: string, onRemoved?: () => void) {
  const updateCard = useUpdateCard(projectId)
  const deleteCard = useDeleteCard(projectId)
  const publish = usePublishCard(projectId)
  const detach = useDetachCard(projectId)
  const saving = useCardSaving(card.id)
  /** Tracked issue; detached cards retain its reference but become local again. */
  const issue = card.external && !card.external.detached ? card.external : null
  const detached = card.external?.detached ? card.external : null
  const latestSession = card.conversations.filter((session) => !session.archivedAt)
    .sort((a, b) => b.createdAt - a.createdAt)[0]

  const { data: user } = useCurrentUser()
  const { draft, setDraft, acknowledge } = useCardDraft(user?.id ?? '', card.id)
  const title = draft?.title ?? card.title
  const description = draft?.description ?? card.description
  const [editing, setEditing] = useState(false)

  const dirty = title !== card.title || description !== card.description
  // After reload during a request the server may already have received text. Do not let this draft
  // mask future server updates.
  useEffect(() => {
    if (draft && !dirty) acknowledge(draft)
  }, [draft, dirty, acknowledge])

  const save = () => {
    if (!title.trim() || !dirty || saving) return
    if (!draft) return
    // The promise continues even if the panel closes during saving.
    void updateCard.mutateAsync({ id: card.id, title: title.trim(), description })
      .then(() => { acknowledge(draft); setEditing(false) })
      .catch(() => { /* Display errors and preserve drafts unchanged. */ })
  }

  const remove = async () => {
    if (!await askRemoveCard(card)) return
    deleteCard.mutate(card.id, { onSuccess: onRemoved })
  }

  return {
    updateCard, deleteCard, publish, detach, saving, issue, detached, latestSession,
    title, description, draft, setDraft, dirty, editing, setEditing, save, remove,
    cancel: () => { setDraft(null); setEditing(false) },
  }
}

/** The note being written on a card, kept in this tab until it is sent. */
export function useCardNoteForm(projectId: string, cardId: string, issue: CardExternalDto | null) {
  // Reset unchecked: public publication must be deliberate rather than habitual.
  const [publish, setPublish] = useState(false)
  const addNote = useAddCardNote(projectId, cardId)
  const saving = useCardNoteSaving(cardId)
  const { data: user } = useCurrentUser()
  const { draft, setDraft, acknowledge } = useCardNoteDraft(user?.id ?? '', cardId)
  const body = draft?.body ?? ''

  const submit = () => {
    if (!draft || !body.trim() || saving) return
    void addNote.mutateAsync({ body: body.trim(), publish: issue !== null && publish })
      .then(() => { acknowledge(draft); setPublish(false) })
      .catch(() => { /* Keep errors close to input. */ })
  }

  return { body, setBody: (value: string) => setDraft(value ? { body: value } : null), publish, setPublish, saving, failed: addNote.isError, submit }
}

export function useRemoveCardNote(projectId: string, cardId: string) {
  const remove = useDeleteCardNote(projectId, cardId)
  const askRemove = async (id: string) => {
    if (await ask({ title: translate('board.card.notes.removeConfirm'), body: translate('board.card.notes.removeConfirm.body'), confirmLabel: translate('shell.delete') })) remove.mutate(id)
  }
  return { remove, askRemove }
}

/** Move notes are worded here so they follow the reader's language; older ones only have their English body. */
export function noteText(note: CardNoteDto): string {
  if (!note.move) return note.body
  return [translate('board.card.notes.moved', { from: columnLabel(note.move.from), to: columnLabel(note.move.to) }), note.move.reason].filter(Boolean).join(' ')
}
