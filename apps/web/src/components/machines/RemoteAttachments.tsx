import { MACHINE_ATTACHMENT_PREFIX, MAX_ATTACHMENTS_PER_MESSAGE, type ContentBlock } from '@sillage/protocol'
import { X } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useRemoteFiles, useRemoteAttachments } from '../../lib/remote-file-space'
import { ComposerInsert, type ComposerPrefix } from '../chat/ComposerInsert'
import { FileIcon } from '../palette/FileIcon'
import { Banner, IconButton } from '../ui'

export function RemoteInsert({ disabled, inputRef, onInsert, onDictate, sessions, commands }: {
  sessions: boolean
  commands?: { skillsAsCommands: boolean }
  disabled: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
  onInsert: (prefix: ComposerPrefix) => void
  onDictate?: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const t = useTranslate()
  const uploads = useRemoteAttachments()
  const project = useRemoteFiles()?.scope.projectId
  const canAttach = uploads && !uploads.progress && uploads.files.length < MAX_ATTACHMENTS_PER_MESSAGE
  return <>
    {uploads && <input type="file" multiple hidden ref={input} aria-label={t('composer.attach.label')} data-remote-upload="" onChange={event => {
      uploads.add(Array.from(event.target.files ?? []))
      event.target.value = ''
    }} />}
    <ComposerInsert inputRef={inputRef} disabled={disabled} project={{ files: !!project && !!uploads, sessions, cards: false }}
      commands={!!commands} skills={false} combinedCommands={!!commands?.skillsAsCommands} onInsert={onInsert} onDictate={onDictate}
      onAttach={!uploads ? null : canAttach ? () => input.current?.click() : undefined} />
  </>
}

export function RemoteAttachmentTray({ busy }: { busy: boolean }) {
  const t = useTranslate()
  const uploads = useRemoteAttachments()
  if (!uploads || !(uploads.files.length || uploads.progress || uploads.issue)) return null
  const { progress, files, issue } = uploads
  return <div data-remote-attachments="" className="flex min-w-0 flex-wrap items-center gap-1.5 px-2 py-1 phone:max-h-32 phone:overflow-y-auto">
    {files.map(file => <div key={file.id} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-line bg-surface py-0.5 pr-0.5 pl-2 text-xs">
      <FileIcon name={file.filename} />
      <bdi title={file.filename} className="max-w-52 truncate">{file.filename}</bdi>
      <span className="shrink-0 text-ink-soft">{formatBytes(file.sizeBytes)}</span>
      <IconButton type="button" label={t('composer.attachments.remove', { name: file.filename })} disabled={busy || !!progress}
        size="sm" onClick={() => uploads.remove(file)}><X size={14} /></IconButton>
    </div>)}
    {progress && <div role="status" className="flex min-w-0 flex-1 items-center gap-2 text-xs">
      <bdi className="truncate">{progress.name}</bdi>
      <progress className="h-1 w-20 shrink-0 accent-accent" aria-label={progress.name}
        max={progress.total || 1} value={progress.total ? progress.done : undefined} />
      <IconButton type="button" label={t('common.cancel')} size="sm" onClick={progress.cancel}><X size={14} /></IconButton>
    </div>}
    {files.length > MAX_ATTACHMENTS_PER_MESSAGE && <Banner tone="caution">{t('composer.attachments.max', { max: MAX_ATTACHMENTS_PER_MESSAGE })}</Banner>}
    {issue && <div className="flex w-full items-center justify-between gap-1">
      <Banner tone="caution">{issue}</Banner>
      <IconButton type="button" size="sm" label={t('common.close')} onClick={uploads.dismiss}><X size={14} /></IconButton>
    </div>}
  </div>
}

export function RemoteMessageFiles({ files }: { files: Extract<ContentBlock, { type: 'file' }>[] }) {
  const remote = useRemoteFiles()
  const t = useTranslate()
  if (!remote || !files.length) return null
  return <div className="flex min-w-0 flex-wrap gap-1.5">
    {files.map(file => {
      if (!file.url.startsWith(MACHINE_ATTACHMENT_PREFIX)) return null
      const id = file.url.slice(MACHINE_ATTACHMENT_PREFIX.length)
      return <button type="button" key={id} onClick={() => remote.open({ source: 'attachment', path: id })}
        title={t('composer.attachments.open', { name: file.name })}
        className="flex min-h-9 min-w-0 max-w-full items-center gap-2 rounded-md border border-line-strong bg-surface px-2.5 py-1 text-sm text-ink hover:bg-surface-high">
        <FileIcon name={file.name} /><bdi className="truncate">{file.name}</bdi>
        <span className="shrink-0 text-xs text-ink-soft">{formatBytes(file.sizeBytes)}</span>
      </button>
    })}
  </div>
}
