import { MAX_MEMORY_FILE_CHARS, MEMORY_INDEX_FILE, type MemoryMode } from '@sillage/protocol'
import { Brain, History, Search, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate, formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { memoryDescription, useDeleteMemoryFile, useMemoryBrowser, useProjectMemory, useSetMemoryMode, useWriteMemoryFile } from '../../lib/memory'
import { HowItWorks, MEMORY_HELP } from '../instructions/HowItWorks'
import { MarkdownEditor } from '../instructions/Instructions'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, ChoiceList, ConfirmDialog, EmptyState, Field, IconButton, ListGroup, ListRow } from '../ui'
import * as Sheet from '../ui/Sheet'
import { SearchField } from './SearchField'

/** The notes agents keep, on a phone: rows of one list, each opening its note over it. */
export function PhoneMemory({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const { data, error } = useProjectMemory(projectId)
  const browser = useMemoryBrowser(data?.files, Infinity)
  const write = useWriteMemoryFile(projectId)
  const remove = useDeleteMemoryFile(projectId)
  const [open, setOpen] = useState<string | null>(null)
  // A note leaves with its window: what was being written in it stays here, and its row says so.
  const [drafts, setDrafts] = useState<Record<string, string | null>>({})
  const [deleting, setDeleting] = useState(false)
  const [more, setMore] = useState(false)
  const note = data?.files.find((file) => file.file === open)
  if (error) return <Banner>{error.message}</Banner>
  if (!data) return null
  return (
    <div className="flex flex-col gap-3">
      {data.mode === 'native' ? <Banner tone="info">{t('memory.native.notice')}</Banner>
        : data.files.length === 0 ? <EmptyState alone={!projectId} icon={<Brain size={22} />} title={t('memory.empty.title')} description={t('memory.empty.hint')} />
          : <>
            <SearchField label={t('memory.search')} value={browser.query} onChange={browser.search} />
            {browser.count === 0 ? <EmptyState icon={<Search size={22} />} title={t('memory.search.empty')} /> : (
              <ListGroup title={t(browser.count === 1 ? 'discussions.memory.count.one' : 'discussions.memory.count.other', { count: browser.count })}>
                {browser.files.map((file) => (
                  <ListRow key={file.file} chevron data-memory-file={file.file} onClick={() => { write.reset(); setOpen(file.file) }} value={drafts[file.file] != null ? t('editor.tab.unsaved') : undefined} title={<span className="type-15 font-mono">{file.file.replace(/\.md$/, '')}</span>}
                    detail={file.file === MEMORY_INDEX_FILE ? t('memory.index') : memoryDescription(file.content)} />
                ))}
              </ListGroup>
            )}
          </>}
      {projectId || data.changes?.length ? <ListGroup>
        {projectId
          ? <ListRow chevron icon={<SlidersHorizontal />} title={t('memory.options')} value={t(data.mode === 'sillage' ? 'memory.mode.sillage' : 'memory.mode.native')} onClick={() => setMore(true)} />
          : <ListRow chevron icon={<History />} title={t('discussions.memory.history')} value={data.changes?.length || undefined} onClick={() => setMore(true)} />}
      </ListGroup> : null}

      <Sheet.Root open={note !== undefined} onOpenChange={(next) => { if (!next) setOpen(null) }}>
        {/* Closing loses nothing, so it asks nothing. */}
        <Sheet.Content size="full" dirty={false}>
          {note ? <>
            <Sheet.Header title={note.file}>
              {data.canEdit && note.file !== MEMORY_INDEX_FILE ? <IconButton label={t('memory.delete.confirm')} onClick={() => setDeleting(true)}><Trash2 size={18} /></IconButton> : null}
            </Sheet.Header>
            <Sheet.Body>
              <MarkdownEditor value={note.content} canEdit={data.canEdit} maxLength={MAX_MEMORY_FILE_CHARS} placeholder="" saving={write.isPending} error={write.error}
                kept={drafts[note.file] ?? undefined} onDraft={(draft) => setDrafts((all) => ({ ...all, [note.file]: draft }))}
                onSave={(content) => write.mutate({ file: note.file, content }, { onSuccess: () => setDrafts((all) => all[note.file] === content ? { ...all, [note.file]: null } : all) })} />
            </Sheet.Body>
            <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={t('memory.delete.title', { file: note.file })} confirmLabel={t('memory.delete.confirm')} tone="critical" busy={remove.isPending}
              onConfirm={() => remove.mutate(note.file, { onSuccess: () => { setDeleting(false); setOpen(null) } })}>
              <p>{t('memory.delete.body')}</p>
              {remove.error ? <Banner>{remove.error.message}</Banner> : null}
            </ConfirmDialog>
          </> : null}
        </Sheet.Content>
      </Sheet.Root>
      <Sheet.Root open={more} onOpenChange={setMore}>
        <Sheet.Content size={projectId ? 'auto' : 'tall'}>
          {projectId ? <Options projectId={projectId} /> : <Changes />}
        </Sheet.Content>
      </Sheet.Root>
    </div>
  )
}

/** Where the memory of a project lives, and how agents use it. */
function Options({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const { data } = useProjectMemory(projectId)
  const setMode = useSetMemoryMode(projectId)
  const modes = (['sillage', 'native'] as MemoryMode[]).map((mode) => ({ value: mode, label: t(`memory.mode.${mode}`), hint: t(`memory.mode.${mode}.hint`) }))
  return <>
    <Sheet.Header title={t('memory.options')} />
    <Sheet.Body className="flex flex-col gap-4">
      {setMode.error ? <Banner>{setMode.error.message}</Banner> : null}
      {data?.canEdit ? <ChoiceList label={t('memory.mode')} value={data.mode} options={modes} onChange={(mode) => setMode.mutate(mode)} /> : null}
      <HowItWorks items={MEMORY_HELP} />
      {data ? <p className="type-12 font-mono break-all text-ink-faint">{data.dir}</p> : null}
      {data?.importedFrom ? <p className="type-12 text-ink-faint">{t('memory.imported', { dir: data.importedFrom.dir, when: formatDate(data.importedFrom.at) })}</p> : null}
    </Sheet.Body>
  </>
}

/** What was written lately in the personal memory, by the person or by an agent. */
function Changes() {
  const t = useTranslate()
  const { data } = useProjectMemory(null)
  const side = (label: string, text: string | null) => <>
    <p className="type-13 mt-2 font-medium text-ink-faint">{label}</p>
    <pre className="type-13 font-mono wrap-anywhere whitespace-pre-wrap text-ink-soft">{text ?? t('discussions.memory.absent')}</pre>
  </>
  return <>
    <Sheet.Header title={t('discussions.memory.history')} hint={t('discussions.memory.historyHint')} />
    <Sheet.Body>
      <ListGroup>
        {data?.changes?.map((change) => (
          <details key={change.id} className="border-line not-first:border-t">
            <summary className="flex min-h-12 cursor-pointer list-none flex-col justify-center px-3.5 py-1.5">
              <span className="type-15 truncate font-mono">{change.file}</span>
              <span className="type-13 text-ink-faint">{formatDateTime(change.createdAt)}</span>
            </summary>
            <div className="px-3.5 pb-3">
              {side(t('discussions.memory.before'), change.before)}
              {side(t('discussions.memory.after'), change.after)}
            </div>
          </details>
        ))}
      </ListGroup>
    </Sheet.Body>
  </>
}

/** A note written by hand, in the personal memory. */
export function AddMemory({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const { data } = useProjectMemory(null)
  const write = useWriteMemoryFile(null)
  const [name, setName] = useState('')
  const [content, setContent] = useState('')
  const file = name.endsWith('.md') ? name : `${name}.md`
  const taken = data?.files.some((entry) => entry.file === file)
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t('discussions.memory.add')} submitLabel={t('editor.save')} busy={write.isPending}
      submitDisabled={!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) || !content.trim() || taken}
      onSubmit={() => write.mutate({ file, content }, { onSuccess: () => { onOpenChange(false); setName(''); setContent('') } })}>
      <Field label={t('discussions.memory.filename')} kind="code" value={name} onChange={(event) => setName(event.target.value)} />
      <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft">
        {t('discussions.memory.content')}
        <textarea className="min-h-28 rounded-md border border-line bg-sunken px-3 py-2 font-normal text-ink outline-none focus:border-accent" maxLength={MAX_MEMORY_FILE_CHARS} value={content} onChange={(event) => setContent(event.target.value)} />
      </label>
      {write.error ? <Banner>{write.error.message}</Banner> : null}
    </FormDialog>
  )
}
