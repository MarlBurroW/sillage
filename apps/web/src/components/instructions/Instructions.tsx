import { conversationPath } from '@sillage/protocol'
import { Eye, FileText, Pencil } from 'lucide-react'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  MAX_INSTRUCTIONS_CHARS,
  MAX_REPO_INSTRUCTIONS_CHARS,
  type InstructionsAuthorDto,
  type ProjectInstructionsDto,
  type RepoInstructionFile,
} from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { formatDateTime } from '../../lib/dates'
import { formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import {
  mergedForImport,
  placeOf,
  useGlobalInstructions,
  usePersonalInstructions,
  useProjectInstructions,
  useSaveGlobalInstructions,
  useSavePersonalInstructions,
  useUpdateProjectInstructions,
  useWriteRepoInstructions,
} from '../../lib/instructions'
import { Markdown } from '../chat/Markdown'
import { HowItWorks, INSTRUCTIONS_HELP } from './HowItWorks'
import { Banner, Button, ConfirmDialog, cx } from '../ui'

/**
 * Instructions editor with Markdown, preview, and Save. Drafts follow server versions until edited
 * so agent additions appear without overwriting ongoing input.
 */
export function MarkdownEditor({
  value,
  canEdit,
  maxLength,
  placeholder,
  saving,
  error,
  footer,
  kept,
  onDraft,
  onSave,
}: {
  value: string
  canEdit: boolean
  maxLength: number
  placeholder: string
  saving: boolean
  error: unknown
  footer?: ReactNode
  /** What was being written when this editor was last closed, for one that leaves the page with its window. */
  kept?: string
  /** Every change of the draft, null once there is none: `kept` comes from it. */
  onDraft?: (draft: string | null) => void
  onSave: (content: string) => void
}) {
  const t = useTranslate()
  const [draft, setDraft] = useState<string | null>(kept ?? null)
  const change = (next: string | null) => {
    setDraft(next)
    onDraft?.(next === value ? null : next)
  }
  const [preview, setPreview] = useState(!canEdit)
  const text = draft ?? value
  const dirty = draft !== null && draft !== value

  // Once saved, it follows the server's version again; so does what was kept of it, which would hide the next one.
  const written = useEffectEvent(() => change(null))
  useEffect(() => {
    if (draft !== null && draft === value) written()
  }, [draft, value])

  return (
    <div className="flex flex-col gap-2">
      {canEdit ? (
        <div className="flex gap-1 self-end rounded-lg bg-sunken p-1">
          {[false, true].map((on) => (
            <button
              key={String(on)}
              type="button"
              aria-pressed={preview === on}
              onClick={() => setPreview(on)}
              className={cx(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs',
                preview === on ? 'surface text-ink shadow-sm' : 'text-ink-faint hover:text-ink',
              )}
            >
              {on ? <Eye size={13} className="roomy:size-3.5" /> : <Pencil size={13} className="roomy:size-3.5" />}
              {t(on ? 'board.editor.preview' : 'board.editor.write')}
            </button>
          ))}
        </div>
      ) : null}

      {preview ? (
        <div className="min-h-40 rounded-md border border-line px-4 py-3 text-sm">
          {text.trim() ? (
            <Markdown text={text} />
          ) : (
            <p className="text-ink-faint">{t('instructions.empty')}</p>
          )}
        </div>
      ) : (
        <textarea
          value={text}
          rows={14}
          maxLength={maxLength}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => change(event.target.value)}
          data-dirty={dirty}
          className="min-h-60 w-full resize-y phone:resize-none phone:field-sizing-content rounded-md border border-line bg-sunken px-3 py-2 font-mono text-[0.8125rem] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-ink-faint hover:border-line-strong focus:border-accent"
        />
      )}

      {error instanceof ApiRequestError ? <Banner>{error.message}</Banner> : null}

      <div className="flex flex-wrap items-center gap-3">
        {canEdit ? (
          <>
            <Button size="sm" disabled={!dirty || saving} onClick={() => onSave(text)}>
              {t(saving ? 'instructions.saving' : 'instructions.save')}
            </Button>
            {dirty ? (
              <Button size="sm" variant="ghost" disabled={saving} onClick={() => change(null)}>
                {t('dialog.cancel')}
              </Button>
            ) : null}
          </>
        ) : null}
        <span className="text-xs text-ink-faint">
          {t('instructions.count', { count: formatCount(text.length) })}
        </span>
        {footer}
      </div>
    </div>
  )
}

export function AuthorLine({ author, updatedAt }: { author: InstructionsAuthorDto | null; updatedAt: number | null }) {
  const t = useTranslate()
  if (!author || updatedAt === null) return null
  const when = formatDateTime(updatedAt, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <span className="text-xs text-ink-faint">
      {author.kind === 'user' ? (
        t('instructions.author.user', { name: author.name, when })
      ) : (
        <>
          {t('instructions.author.session', { when })}{' '}
          {author.title ? (
            <Link
              to={conversationPath({ projectId: author.projectId, id: author.conversationId })}
              className="text-accent hover:underline"
            >
              {author.title ?? t('instructions.author.session.untitled')}
            </Link>
          ) : (
            author.title ?? t('instructions.author.session.untitled')
          )}
        </>
      )}
    </span>
  )
}

/** Global section shared by all instance projects. */
export function GlobalInstructions({ drafts }: { drafts?: Drafts }) {
  const t = useTranslate()
  const { data } = useGlobalInstructions()
  const save = useSaveGlobalInstructions()
  if (!data) return null

  return (
    <div className="flex flex-col gap-3">
      {!data.canEdit ? <Banner tone="info">{t('instructions.global.readonly')}</Banner> : null}
      <MarkdownEditor
        value={data.content}
        canEdit={data.canEdit}
        maxLength={MAX_INSTRUCTIONS_CHARS}
        placeholder={t('instructions.global.placeholder')}
        saving={save.isPending}
        error={save.error}
        onSave={(content) => save.mutate(content)}
        {...draftOf(drafts, 'global')}
        footer={<AuthorLine author={data.author} updatedAt={data.updatedAt} />}
      />
    </div>
  )
}

/** The account's own section: always editable by its reader, the only one who sees it. */
export function PersonalInstructions({ drafts }: { drafts?: Drafts }) {
  const t = useTranslate()
  const { data } = usePersonalInstructions()
  const save = useSavePersonalInstructions()
  if (!data) return null

  return (
    <MarkdownEditor
      value={data.content}
      canEdit
      maxLength={MAX_INSTRUCTIONS_CHARS}
      placeholder={t('instructions.personal.placeholder')}
      saving={save.isPending}
      error={save.error}
      onSave={(content) => save.mutate(content)}
      {...draftOf(drafts, 'personal')}
      footer={<AuthorLine author={data.author} updatedAt={data.updatedAt} />}
    />
  )
}

/**
 * Project section: content of the current place, chosen from the summary above it. Offer migration from existing
 * repository files only here, where users review instructions; working projects need no pressure to
 * migrate.
 */
export function ProjectInstructions({ projectId, drafts }: {
  projectId: string
  /** What is being written, by file (none in Sillage's own): kept by whoever takes this editor off the page. */
  drafts?: Drafts
}) {
  const t = useTranslate()
  const { data } = useProjectInstructions(projectId)
  const update = useUpdateProjectInstructions(projectId)
  const [migrating, setMigrating] = useState(false)
  if (!data) return null

  const fileNames = data.repoFiles.map((file) => file.path).join(', ')

  return (
    <div className="flex flex-col gap-4">
      <HowItWorks items={INSTRUCTIONS_HELP} />

      {data.mode === 'repo' && data.repoFiles.length > 0 && data.canEdit ? (
        <div className="flex flex-col gap-2 rounded-md border border-line bg-sunken px-3 py-2.5 text-sm">
          <p className="text-ink-soft">{t('instructions.migrate.prompt', { files: fileNames })}</p>
          <Button size="sm" variant="secondary" className="self-start" onClick={() => setMigrating(true)}>
            {t('instructions.migrate.action')}
          </Button>
        </div>
      ) : null}

      {data.mode === 'sillage' ? (
        <>
          {data.repoFiles.length > 0 ? (
            <p className="text-xs text-ink-faint">{t('instructions.masked', { files: fileNames })}</p>
          ) : null}
          <MarkdownEditor
            value={data.content}
            canEdit={data.canEdit}
            maxLength={MAX_INSTRUCTIONS_CHARS}
            placeholder={t('instructions.project.placeholder')}
            saving={update.isPending}
            error={update.error}
            onSave={(content) => update.mutate({ content })}
            {...draftOf(drafts, '')}
            footer={<AuthorLine author={data.author} updatedAt={data.updatedAt} />}
          />
        </>
      ) : (
        <RepoFileEditor projectId={projectId} data={data} drafts={drafts} />
      )}

      <ConfirmDialog
        open={migrating}
        onOpenChange={setMigrating}
        title={t('instructions.migrate.title')}
        confirmLabel={t('instructions.migrate.confirm')}
        busy={update.isPending}
        onConfirm={() =>
          update.mutate(
            { mode: 'sillage', content: mergedForImport(data.content, data.repoFiles) },
            { onSuccess: () => setMigrating(false) },
          )
        }
      >
        <p>{t('instructions.migrate.body', { files: fileNames })}</p>
        <p>{t('instructions.migrate.body.keep')}</p>
      </ConfirmDialog>
    </div>
  )
}

/** The texts being written, by the key of each. */
export interface Drafts {
  get: (key: string) => string | undefined
  set: (key: string, text: string) => unknown
  delete: (key: string) => unknown
}

/** What an editor needs to give its draft back once it stands on the page again. */
export const draftOf = (drafts: Drafts | undefined, key: string) => drafts && {
  kept: drafts.get(key),
  onDraft: (draft: string | null) => { if (draft === null) drafts.delete(key); else drafts.set(key, draft) },
}

/** Repository file edited outside the file editor, defaulting to AGENTS.md. */
function RepoFileEditor({ projectId, data, drafts }: { projectId: string; data: ProjectInstructionsDto; drafts?: Drafts }) {
  const t = useTranslate()
  const write = useWriteRepoInstructions(projectId)
  const [selected, setSelected] = useState<RepoInstructionFile | null>(null)
  const path = selected ?? placeOf(data).file
  const file = data.repoFiles.find((candidate) => candidate.path === path)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <FileText size={14} className="text-ink-faint" />
        {data.repoFiles.length > 1 ? (
          data.repoFiles.map((candidate) => (
            <button
              key={candidate.path}
              type="button"
              aria-pressed={candidate.path === path}
              onClick={() => setSelected(candidate.path)}
              className={cx(
                'rounded-md px-2 py-0.5 font-mono text-xs',
                candidate.path === path ? 'bg-accent-wash text-accent' : 'text-ink-faint hover:text-ink',
              )}
            >
              {candidate.path}
            </button>
          ))
        ) : (
          <span className="font-mono text-xs text-ink-soft">{path}</span>
        )}
        {!file ? <span className="text-xs text-ink-faint">{t('instructions.repo.create')}</span> : null}
      </div>
      <MarkdownEditor
        // Key per file so tab switching preserves other drafts.
        key={path}
        value={file?.content ?? ''}
        canEdit={data.canEdit}
        maxLength={MAX_REPO_INSTRUCTIONS_CHARS}
        placeholder={t('instructions.project.placeholder')}
        saving={write.isPending}
        error={write.error}
        onSave={(content) => write.mutate({ path, content })}
        {...draftOf(drafts, path)}
        footer={<span className="text-xs text-ink-faint">{t('instructions.repo.hint')}</span>}
      />
    </div>
  )
}
