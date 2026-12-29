import { conversationPath, MAX_MEMORY_FILE_CHARS, MEMORY_INDEX_FILE, type MemoryFileDto, type PersonalMemoryChangeDto } from '@sillage/protocol'
import { Eye, FileText, History, List, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { agentLabel } from '../../lib/agent-identities'
import { useAllConversations } from '../../lib/conversations'
import { formatMoment } from '../../lib/dates'
import { formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { changedLines, memoryParts, memorySummary, noteFile, useDeleteMemoryFile, useNoteDraft, useOpenNote, useProjectMemory, useWriteMemoryFile } from '../../lib/memory'
import { Markdown } from '../chat/Markdown'
import { FormDialog } from '../settings/SettingsKit'
import { Button, ConfirmDialog, FieldError, FieldLabel, IconButton, Input, ListCard, ListRow, NothingHere, PageNotice, StateTile, Tag, TextArea, TextPreview } from '../ui'
import * as Sheet from '../ui/Sheet'

/**
 * The notes agents keep, on larger screens: one card, each row opening its note in a window over it.
 * The index comes first and cannot be deleted. On a phone, `PhoneMemory`.
 */
export function MemoryNotes({ projectId, files, canEdit }: { projectId: string | null; files: MemoryFileDto[]; canEdit: boolean }) {
  const t = useTranslate()
  const remove = useDeleteMemoryFile(projectId)
  const { open, setOpen, drafts, setDraft } = useOpenNote(projectId)
  const [deleting, setDeleting] = useState<string | null>(null)
  const note = files.find((file) => file.file === open)
  const close = () => {
    if (open) setDraft(open, null)
    setOpen(null)
  }
  return (
    <>
      <ListCard aria-label={t('memory.title')} oneStop>
        {files.map(({ file, content }) => {
          const index = file === MEMORY_INDEX_FILE
          return (
            <ListRow key={file} data-memory-file={file} icon={index ? <List size={16} /> : <FileText size={16} />} aria-haspopup="dialog" onClick={() => setOpen(file)}
              title={<span className="font-mono text-13">{file}</span>} detail={index ? t('memory.index') : memorySummary(content)}
              trailing={canEdit && !index ? <IconButton size="sm" label={t('memory.delete.title', { file })} onClick={() => { remove.reset(); setDeleting(file) }}><Trash2 size={16} /></IconButton> : null} />
          )
        })}
      </ListCard>
      <Sheet.Root open={note !== undefined} onOpenChange={(next) => { if (!next) close() }}>
        {note ? <NoteWindow key={note.file} projectId={projectId} note={note} draft={drafts[note.file] ?? null} onDraft={(draft) => setDraft(note.file, draft)} canEdit={canEdit} onDone={close} /> : null}
      </Sheet.Root>
      <ConfirmDialog open={deleting !== null} onOpenChange={(next) => { if (!next) setDeleting(null) }} title={t('memory.delete.title', { file: deleting ?? '' })} confirmLabel={t('memory.delete.confirm')}
        tone="critical" busy={remove.isPending} onConfirm={() => deleting && remove.mutate(deleting, { onSuccess: () => setDeleting(null) })}>
        <p>{t(projectId ? 'memory.delete.body' : 'memory.delete.body.personal')}</p>
        {remove.error ? <PageNotice box tone="critical">{remove.error.message}</PageNotice> : null}
      </ConfirmDialog>
    </>
  )
}

function NoteWindow({ projectId, note, draft, onDraft, canEdit, onDone }: { projectId: string | null; note: MemoryFileDto; draft: string | null; onDraft: (draft: string) => void; canEdit: boolean; onDone: () => void }) {
  const t = useTranslate()
  const write = useWriteMemoryFile(projectId)
  const text = draft ?? note.content
  const [view, setView] = useState<'write' | 'read'>(canEdit ? 'write' : 'read')
  const { header, body } = memoryParts(text)
  const read = (
    <TextPreview label={t('memory.note.text', { file: note.file })}>
      {header ? <pre className="mb-3 font-mono text-xs whitespace-pre-wrap text-ink-faint">{header}</pre> : null}
      {body ? <Markdown text={body} /> : header ? null : <NothingHere className="p-0!">{t('instructions.empty')}</NothingHere>}
    </TextPreview>
  )
  return (
    <Sheet.Content width="parts" busy={write.isPending} dirty={text !== note.content} aria-describedby={undefined}>
      <Sheet.Header title={note.file} busy={write.isPending} tab={view} onTab={setView}
        tabs={canEdit ? [{ value: 'write', label: t('board.editor.write'), icon: <Pencil size={16} /> }, { value: 'read', label: t('board.editor.preview'), icon: <Eye size={16} /> }] : undefined} />
      <Sheet.Body className="flex flex-col gap-4">
        {canEdit ? <Sheet.Panes value={view} panes={{
          write: <TextArea code tall aria-label={t('memory.note.text', { file: note.file })} maxLength={MAX_MEMORY_FILE_CHARS} value={text} onChange={(event) => onDraft(event.target.value)} />,
          read,
        }} /> : read}
        {write.error ? <PageNotice box tone="critical">{write.error.message}</PageNotice> : null}
      </Sheet.Body>
      <Sheet.Footer status={t('instructions.count', { count: formatCount(text.length) })}>
        <Sheet.Close asChild><Button size="sm" variant="ghost" disabled={write.isPending}>{t(canEdit ? 'common.cancel' : 'common.close')}</Button></Sheet.Close>
        {canEdit ? <Button size="sm" busy={write.isPending} disabled={text === note.content} onClick={() => write.mutate({ file: note.file, content: text }, { onSuccess: onDone })}>{t('common.save')}</Button> : null}
      </Sheet.Footer>
    </Sheet.Content>
  )
}

/** A note written by hand. Its name is made into a file's as it is sent: nobody has to know the rule. */
export function AddNote({ projectId, open, onOpenChange }: { projectId: string | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const { data } = useProjectMemory(projectId)
  const write = useWriteMemoryFile(projectId)
  const [draft, setDraft] = useNoteDraft(projectId)
  const file = noteFile(draft.name)
  const taken = data?.files.some((entry) => entry.file === file)
  const close = (next: boolean) => {
    if (!next) { setDraft({ name: '', text: '' }); write.reset() }
    onOpenChange(next)
  }
  return (
    <FormDialog width="parts" open={open} onOpenChange={close} title={t('discussions.memory.add')} submitLabel={t('memory.add.action')} busy={write.isPending} submitDisabled={taken}
      missing={!file ? { text: t('memory.add.needsName'), field: 'name' } : !draft.text.trim() && { text: t('memory.add.needsText'), field: 'text' }}
      onSubmit={() => { if (file) write.mutate({ file, content: draft.text }, { onSuccess: () => close(false) }) }}>
      <div>
        <FieldLabel htmlFor="note-name" hint={t('memory.add.name.hint')}>{t('memory.add.name')}</FieldLabel>
        <Input id="note-name" name="name" kind="code" className="font-mono pointer-fine:text-13!" invalid={taken} aria-describedby={taken ? 'note-name-error' : undefined} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        {taken ? <FieldError id="note-name-error">{t('memory.add.taken', { file: file ?? '' })}</FieldError> : null}
      </div>
      <div>
        <FieldLabel htmlFor="note-text">{t('discussions.memory.content')}</FieldLabel>
        <TextArea id="note-text" name="text" rows={8} maxLength={MAX_MEMORY_FILE_CHARS} value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
      </div>
      {write.error ? <PageNotice box tone="critical">{write.error.message}</PageNotice> : null}
    </FormDialog>
  )
}

/** What was written lately in the personal memory, by whom, with the lines that changed. */
export function MemoryChanges({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const { data } = useProjectMemory(null)
  const changes = data?.changes ?? []
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width="parts" aria-describedby={undefined}>
        <Sheet.Header title={t('discussions.memory.history')} />
        <Sheet.Body tabIndex={0} data-first="" className="outline-none">
          {changes.length ? <ul className="flex flex-col divide-y divide-line">{changes.map((change) => <ChangeLine key={change.id} change={change} />)}</ul> : <StateTile icon={<History size={22} />} title={t('memory.changes.none')} />}
        </Sheet.Body>
        <Sheet.Footer status={changes.length ? t('memory.changes.all') : undefined}>
          <Sheet.Close asChild><Button size="sm" variant="secondary">{t('common.close')}</Button></Sheet.Close>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function ChangeLine({ change }: { change: PersonalMemoryChangeDto }) {
  const t = useTranslate()
  const { data: conversations } = useAllConversations()
  const session = conversations?.find((entry) => entry.id === change.conversationId)
  const { before, after } = changedLines(change.before, change.after)
  const side = (label: string, text: string, tone: string) => (
    <div className={`grid grid-cols-[3rem_minmax(0,1fr)] gap-2 rounded-md px-3 py-1 text-13 ${tone}`}>
      <span className="text-ink-faint">{label}</span>
      <p className="max-h-60 overflow-y-auto whitespace-pre-wrap text-ink-soft [overflow-wrap:anywhere]">{text}</p>
    </div>
  )
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 items-center gap-2 text-13 text-ink-soft">
        <span className="shrink-0 truncate font-mono font-medium text-ink">{change.file}</span>
        <Tag>{t(change.before === null ? 'memory.changes.added' : change.after === null ? 'memory.changes.removed' : 'memory.changes.changed')}</Tag>
        <span className="min-w-0 flex-1 truncate">
          {session ? <Link to={conversationPath(session)} className="hover:text-ink">{t('memory.changes.in', { agent: agentLabel(session.agent), title: session.title ?? t('instructions.author.session.untitled') })}</Link>
            : t(change.conversationId ? 'memory.changes.gone' : 'memory.changes.you')}
        </span>
        <time className="shrink-0 text-xs text-ink-faint tabular-nums">{formatMoment(change.createdAt)}</time>
      </div>
      <div className="flex flex-col gap-1">
        {before === null ? null : side(t('discussions.memory.before'), before, 'bg-critical/8')}
        {after === null ? null : side(t('discussions.memory.after'), after, 'bg-positive/8')}
      </div>
    </li>
  )
}
