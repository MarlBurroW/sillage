import { SkillLoading } from './SkillLoading'
import { FileCode2, FilePlus2, Save, Trash2, Upload, X } from 'lucide-react'
import { useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { SKILL_MAIN_FILE, skillFilePathSchema, type LibrarySkillDetailDto } from '@sillage/protocol'
import { refusalOf } from '../../lib/api'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useDeleteSkillFile, useSkillFile, useUploadSkillFile, useWriteSkillFile } from '../../lib/skill-library'
import { usePhoneLayout } from '../../lib/viewport'
import { CodeEditor } from '../panel/CodeEditor'
import { Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, Field, FieldError, FieldLabel, IconButton, Input, PageNotice, cx } from '../ui'
import type { Missing } from '../ui/Sheet'
import { SkillDialog } from './SkillDialog'
import type { SkillEditor } from './use-skill-editor'
import { useEditorRevision } from './use-editor-revision'

const validPath = (path: string) => skillFilePathSchema.safeParse(path).success && path !== SKILL_MAIN_FILE

/** Adding a file to a skill, written here or sent, and taking one away: the state of their windows. */
export function useSkillFiles(skill: LibrarySkillDetailDto, editor: Pick<SkillEditor, 'setText'>) {
  const [creating, setCreating] = useState(false)
  const [newPath, setNewPath] = useState('')
  const [pending, setPending] = useState<File | null>(null)
  const [uploadPath, setUploadPath] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const write = useWriteSkillFile()
  const upload = useUploadSkillFile()
  const remove = useDeleteSkillFile()

  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPending(file)
    setUploadPath(file.name)
  }
  return {
    skill, setText: editor.setText,
    creating, setCreating, newPath, setNewPath, pending, setPending, uploadPath, setUploadPath, deleting, setDeleting,
    picker, picked, write, upload, remove,
    create: () => setCreating(true),
    pick: () => picker.current?.click(),
    askDelete: (path: string) => { remove.reset(); setDeleting(path) },
  }
}

type SkillFilesState = ReturnType<typeof useSkillFiles>

/** The windows of the files, and the field that asks the system for one. */
export function SkillFileWindows({ files, onOpen, onDeleted }: {
  files: SkillFilesState
  /** A file was written: it is the one to show. */
  onOpen: (path: string) => void
  onDeleted: (path: string) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { skill, creating, setCreating, newPath, setNewPath, pending, setPending, uploadPath, setUploadPath, deleting, setDeleting, picker, picked, write, upload, remove, setText } = files
  const missing = (path: string): Missing | null => path ? null : { text: t('skills.desk.files.needsPath'), field: 'path' }
  return <>
    <input ref={picker} type="file" hidden onChange={picked} />
    <SkillDialog
      open={creating}
      onClose={() => { setCreating(false); setNewPath(''); write.reset() }}
      title={t('skills.files.new.title')}
      width="question"
      submitLabel={t('skills.files.new.submit')}
      busy={write.isPending}
      missing={missing(newPath)}
      canSubmit={validPath(newPath)}
      onSubmit={() =>
        write.mutate(
          { id: skill.id, path: newPath, content: '' },
          { onSuccess: () => { setCreating(false); onOpen(newPath); setNewPath('') } },
        )
      }
    >
      <PathField value={newPath} onChange={setNewPath} />
      <Refusal error={refusalOf(write.error)} />
    </SkillDialog>

    <SkillDialog
      open={pending !== null}
      onClose={() => { setPending(null); upload.reset() }}
      title={t('skills.files.upload.title', { name: pending?.name ?? '' })}
      width="question"
      submitLabel={upload.isPending ? t('skills.files.upload.pending') : t('skills.files.upload.submit')}
      busy={upload.isPending}
      missing={missing(uploadPath)}
      canSubmit={validPath(uploadPath)}
      onSubmit={() =>
        pending &&
        upload.mutate({ id: skill.id, path: uploadPath, file: pending }, { onSuccess: () => { setPending(null); setText(uploadPath, null); if (!phone) onOpen(uploadPath) } })
      }
    >
      <PathField value={uploadPath} onChange={setUploadPath} />
      <Refusal error={refusalOf(upload.error)} />
    </SkillDialog>

    <ConfirmDialog
      open={deleting !== null}
      onOpenChange={(open) => { if (!open) setDeleting(null) }}
      title={t('skills.files.delete.title', { path: deleting ?? '' })}
      confirmLabel={t('skills.files.delete.confirm')}
      tone="critical"
      busy={remove.isPending}
      onConfirm={() =>
        deleting &&
        remove.mutate(
          { id: skill.id, path: deleting },
          { onSuccess: () => { setText(deleting, null); onDeleted(deleting); setDeleting(null) } },
        )
      }
    >
      {t('skills.files.delete.body')}
      {phone ? null : <Refusal error={refusalOf(remove.error)} />}
    </ConfirmDialog>
  </>
}

function Refusal({ error }: { error: string | null }): ReactNode {
  return error ? <PageNotice box tone="critical">{error}</PageNotice> : null
}

/**
 * Skill supporting files in scripts, references, and assets, read by models only when SKILL.md
 * refers to them, on a phone. Open beneath the list using the shared editor; describe binaries and
 * oversized files instead. On larger screens they have a column of the page (SkillPage).
 */
export function SkillFiles({ skill, canWrite, editor }: { skill: LibrarySkillDetailDto; canWrite: boolean; editor: SkillEditor }) {
  const t = useTranslate()
  const paths = skill.files.filter((file) => file !== SKILL_MAIN_FILE)
  const [opened, setOpened] = useState<string | null>(null)
  const files = useSkillFiles(skill, editor)
  const { remove } = files

  return (
    <Card>
      <CardHeader
        title={t('skills.files.title')}
        description={t('skills.files.description')}
        icon={<FileCode2 size={16} />}
        actions={
          canWrite ? (
            <div className="flex flex-wrap justify-end gap-1">
              <Button size="sm" variant="ghost" icon={<FilePlus2 size={14} />} onClick={files.create}>
                {t('skills.files.new')}
              </Button>
              <Button size="sm" variant="ghost" icon={<Upload size={14} />} onClick={files.pick}>
                {t('skills.files.upload')}
              </Button>
            </div>
          ) : null
        }
      />
      <CardBody className="flex flex-col gap-3">
        {paths.length === 0 ? (
          <p className="text-sm text-ink-faint">{t('skills.files.empty')}</p>
        ) : (
          <ul className="flex flex-col">
            {paths.map((file) => (
              <li key={file} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOpened(opened === file ? null : file)}
                  className={cx(
                    'min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left font-mono text-sm transition-colors',
                    opened === file ? 'bg-accent-wash text-ink' : 'text-ink-soft hover:bg-surface-high hover:text-ink',
                  )}
                >
                  {file}
                </button>
                {canWrite ? (
                  <IconButton label={t('skills.files.delete')} size="sm" onClick={() => files.askDelete(file)}>
                    <Trash2 size={14} />
                  </IconButton>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {opened ? (
          <SkillFileEditor key={opened} skillId={skill.id} path={opened} canWrite={canWrite} draft={editor.texts[opened] ?? null} setDraft={(text) => editor.setText(opened, text)} onClose={() => { editor.setText(opened, null); setOpened(null) }} />
        ) : null}
        {refusalOf(remove.error) ? <Banner>{refusalOf(remove.error)}</Banner> : null}
        {/* In the body, which has to stay the last of the card to be round. */}
        <SkillFileWindows files={files} onOpen={setOpened} onDeleted={(path) => { if (opened === path) setOpened(null) }} />
      </CardBody>
    </Card>
  )
}

function PathField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslate()
  const id = useId()
  const wrong = value.length > 0 && !validPath(value)
  if (!usePhoneLayout()) return (
    <div>
      <FieldLabel htmlFor={id} hint={t('skills.files.path.hint')}>{t('skills.files.path')}</FieldLabel>
      <Input id={id} name="path" kind="code" className="font-mono pointer-fine:text-13!" value={value} invalid={wrong} aria-describedby={wrong ? `${id}-wrong` : undefined} onChange={(event) => onChange(event.target.value)} />
      {wrong ? <FieldError id={`${id}-wrong`}>{t('skills.files.path.invalid')}</FieldError> : null}
    </div>
  )
  return (
    <Field
      label={t('skills.files.path')}
      kind="code"
      hint={t('skills.files.path.hint')}
      error={wrong ? t('skills.files.path.invalid') : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="font-mono"
    />
  )
}

function SkillFileEditor({
  skillId,
  path,
  canWrite,
  draft,
  setDraft,
  onClose,
}: {
  skillId: string
  path: string
  canWrite: boolean
  /** Null until input changes: reread file contents remain authoritative. */
  draft: string | null
  setDraft: (text: string | null) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const { data: file, isLoading, error } = useSkillFile(skillId, path)
  const write = useWriteSkillFile()
  const dirty = draft !== null && draft !== file?.content
  const editor = useEditorRevision(file?.content ?? null, draft)

  const save = () => {
    if (!canWrite || draft === null || !dirty) return
    write.mutate({ id: skillId, path, content: draft }, { onSuccess: () => setDraft(null) })
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-md border border-line">
      <div className="flex items-center gap-2 border-b border-line bg-sunken px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft">
          {path}
          {dirty ? <span className="ml-1.5 text-accent">●</span> : null}
        </span>
        {canWrite && file?.content !== null ? (
          <Button size="sm" variant="ghost" icon={<Save size={14} />} busy={write.isPending} disabled={!dirty} onClick={save}>
            {write.isPending ? t('skills.editor.saving') : t('skills.editor.save')}
          </Button>
        ) : null}
        <IconButton label={t('skills.files.close')} size="sm" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      {error ? <Banner>{error.message}</Banner> : isLoading || !file ? (
        <SkillLoading label={t('skills.files.loading')} rows={2} />
      ) : file.content === null ? (
        <p className="px-3 py-4 text-sm text-ink-faint">{t('skills.files.binary', { size: formatBytes(file.size) })}</p>
      ) : (
        <div className="h-80">
          <CodeEditor
            key={editor.revision}
            initial={draft ?? file.content}
            path={path}
            onChange={(text) => {
              editor.track(text)
              setDraft(text)
            }}
            onSave={save}
            sessionKey={`skill:${skillId}:${path}`}
            revision={editor.revision}
            onPosition={() => {}}
            readOnly={!canWrite}
          />
        </div>
      )}
      {write.isSuccess && !dirty ? <p role="status" className="px-3 py-2 text-sm text-positive">{t('settings.saved')}</p> : null}
      {refusalOf(write.error) ? <div className="p-2"><Banner>{refusalOf(write.error)}</Banner></div> : null}
    </div>
  )
}
