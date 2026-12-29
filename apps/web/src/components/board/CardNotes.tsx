import { AlertTriangle, ArrowRight, ExternalLink, Loader2, Trash2 } from 'lucide-react'
import { useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type CardDto, type CardExternalDto, type CardNoteDto } from '@sillage/protocol'
import { useCardNotes } from '../../lib/cards'
import { formatDateTime, relativeDate } from '../../lib/dates'
import { translateError, useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import { AgentIcon } from '../AgentIcon'
import { Button, CheckBox, Hint, IconButton, InfoHint, PageState, RowCause, TextArea } from '../ui'
import { GitHubMark } from './GitHubMark'
import { noteText, useCardNoteForm, useRemoveCardNote } from './use-card-details'

/**
 * What was said on a card and where it went, the latest first: its sessions' notes, those people add,
 * its moves from a column to another. Attributed and dated, each can be taken away: a hidden memory
 * of agents would grow old with an authority nobody checked. The field comes first, one line until
 * there is something to say.
 */
export function CardActivity({ card, issue }: {
  card: CardDto
  /** Tracked issue whose comments arrive here and can receive notes. */
  issue: CardExternalDto | null
}) {
  const t = useTranslate()
  const query = useCardNotes(card.id, issue !== null)
  const notes = useMemo(() => [...query.data ?? []].sort((a, b) => b.createdAt - a.createdAt), [query.data])
  const { body, setBody, publish, setPublish, saving, failed, submit } = useCardNoteForm(card.projectId, card.id, issue)
  const field = useRef<HTMLTextAreaElement>(null)
  const written = body.trim() !== ''
  const add = () => {
    submit()
    // Its button leaves with the text it sent.
    field.current?.focus({ preventScroll: true })
  }
  return (
    <>
      <form className="board-write" onSubmit={(event) => { event.preventDefault(); add() }}>
        <TextArea ref={field} data-kept rows={written ? 2 : 1} value={body} maxLength={8000} aria-label={t('board.card.notes.add')} placeholder={t('board.card.notes.placeholder')}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !modPressed(event.nativeEvent)) return
            // Not the card's own shortcut, which saves its text.
            event.preventDefault()
            event.stopPropagation()
            add()
          }} />
        {written ? (
          <div className="board-write-foot">
            {issue ? (
              <span className="flex min-w-0 items-center">
                <CheckBox checked={publish} onChange={setPublish}>{t('board.github.notes.publish', { number: issue.number })}</CheckBox>
                <InfoHint label={t('board.github.notes.publish', { number: issue.number })}>{t('board.github.notes.publishHint')}</InfoHint>
              </span>
            ) : <span />}
            <Button type="submit" size="low" variant="secondary" busy={saving}>{t(issue && publish ? 'board.github.notes.addAndPublish' : 'board.card.notes.add')}</Button>
          </div>
        ) : null}
        {failed ? <div className="mt-2"><RowCause tone="critical" live>{t('board.card.notes.saveError')}</RowCause></div> : null}
      </form>
      <PageState query={query} rows={3} tall failed={t('board.card.notes.loadError')}>
        {notes.length === 0 ? <p className="board-none">{t('board.card.notes.noneYet')}</p> : (
          <ul aria-label={t('board.card.notes.title')}>
            {notes.map((note) => note.move ? <Moved key={note.id} note={note} /> : <Note key={note.id} note={note} card={card} />)}
          </ul>
        )}
      </PageState>
    </>
  )
}

function When({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()} title={formatDateTime(at, { dateStyle: 'medium', timeStyle: 'short' })}>{relativeDate(at)}</time>
}

function Moved({ note }: { note: CardNoteDto }) {
  return <li className="board-moved"><ArrowRight size={14} aria-hidden="true" className="shrink-0" /><span>{noteText(note)}</span><When at={note.createdAt} /></li>
}

function Note({ note, card }: { note: CardNoteDto; card: CardDto }) {
  const t = useTranslate()
  const { remove, askRemove } = useRemoveCardNote(card.projectId, card.id)
  const { author } = note
  return (
    <li className="board-note">
      <span className="board-note-mark">
        {author.kind === 'github' ? <GitHubMark size={16} /> : author.kind === 'agent' ? <AgentIcon agent={author.agent} size={16} /> : <span aria-hidden="true" className="board-note-me">{author.name.trim().charAt(0).toLocaleUpperCase()}</span>}
      </span>
      <div className="min-w-0 flex-1">
        <div className="board-note-by">
          {author.kind === 'github' ? note.externalUrl ? <a href={note.externalUrl} target="_blank" rel="noreferrer" className="hover:underline">@{author.login}</a> : <span>@{author.login}</span>
            // Deleted conversations remove links but leave notes.
            : author.kind === 'agent' ? author.conversationId ? <Link to={conversationPath({ projectId: card.projectId, id: author.conversationId })} className="min-w-0 truncate hover:underline">{author.conversationTitle}</Link> : <span>{t('board.card.notes.goneSession')}</span>
              : <span>{author.name}</span>}
          <When at={note.createdAt} />
          <span className="text-xs font-normal"><Publication note={note} /></span>
        </div>
        <p data-selectable className="board-note-words">{noteText(note)}</p>
        {remove.isError ? <div className="mt-1"><RowCause tone="critical" live>{t('board.card.notes.removeError')}</RowCause></div> : null}
      </div>
      {/* Delete GitHub content there; local-only deletion would return on sync. */}
      {note.externalUrl ? null : <IconButton size="sm" label={t('board.card.notes.remove')} disabled={remove.isPending} onClick={() => void askRemove(note.id)}><Trash2 size={14} /></IconButton>}
    </li>
  )
}

/** Who wrote a note, when, and whether GitHub has it. */
export function NoteByline({ note, projectId }: { note: CardNoteDto; projectId: string }) {
  const t = useTranslate()
  return (
    <>
      {note.author.kind === 'github' ? (
        <>
          <GitHubMark size={11} />
          {note.externalUrl ? (
            <a href={note.externalUrl} target="_blank" rel="noreferrer" className="min-w-0 truncate font-medium hover:text-ink">@{note.author.login}</a>
          ) : (
            <span className="min-w-0 truncate font-medium">@{note.author.login}</span>
          )}
        </>
      ) : note.author.kind === 'agent' ? (
        <>
          <AgentIcon agent={note.author.agent} size={11} />
          {/* Deleted conversations remove links but leave notes. */}
          {note.author.conversationId ? (
            <Link
              to={conversationPath({ projectId, id: note.author.conversationId })}
              className="min-w-0 truncate hover:text-ink"
            >
              {note.author.conversationTitle}
            </Link>
          ) : (
            <span className="min-w-0 truncate">{t('board.card.notes.goneSession')}</span>
          )}
        </>
      ) : (
        <span className="min-w-0 truncate">{note.author.name}</span>
      )}
      <span aria-hidden>·</span>
      <span className="shrink-0">{formatDateTime(note.createdAt, { dateStyle: 'short', timeStyle: 'short' })}</span>
      <Publication note={note} />
    </>
  )
}

/** GitHub note state: delivered with link, pending, or rejected with reason. */
function Publication({ note }: { note: CardNoteDto }) {
  const t = useTranslate()
  if (note.publication === 'published') {
    return note.externalUrl ? (
      <a href={note.externalUrl} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-positive hover:underline">
        <GitHubMark size={10} />
        {t('board.github.notes.published')}
        <ExternalLink size={10} />
      </a>
    ) : null
  }
  if (note.publication === 'pending') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1">
        <Loader2 size={10} className="animate-spin" />
        {t('board.github.notes.pending')}
      </span>
    )
  }
  if (note.publication === 'failed') {
    const failed = <><AlertTriangle size={10} />{t('board.github.notes.failed')}</>
    if (!note.publicationError) return <span className="inline-flex shrink-0 items-center gap-1 text-critical">{failed}</span>
    return (
      <Hint label={t('board.github.notes.failed')} content={translateError(note.publicationError, '')}>
        <button type="button" className="hit inline-flex shrink-0 cursor-help items-center gap-1 text-critical">{failed}</button>
      </Hint>
    )
  }
  return null
}
