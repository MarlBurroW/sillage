import { Download, FileText, MessageSquare } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { AttachmentDto } from '@sillage/protocol'
import { formatBytes } from '../../lib/attachments'
import { CardRefContext } from '../../lib/card-refs'
import { Markdown } from '../chat/Markdown'
import { ImageGallery } from '../chat/ImageViewer'
import { cx } from '../ui'

/**
 * A notification's rich content, on its own page: the producer's Markdown in full, rendered like a
 * message (its card and session references become links in the notification's project), and the
 * files sent with it, images shown, others one click away. Files are a shortcut to what a run
 * produced.
 */
export function NotificationContent({ markdown, attachments, projectId, source, className }: {
  markdown: string | null
  attachments: AttachmentDto[]
  projectId: string | null
  /** The session that wrote it, for a session's own message: its thread tells the rest. */
  source?: { label: string; to: string }
  className?: string
}) {
  if (!markdown && attachments.length === 0 && !source) return null
  const images = attachments.filter((file) => file.inlineImage)
  const others = attachments.filter((file) => !file.inlineImage)
  return (
    <div className={cx('flex flex-col gap-2', className)} data-notification-content>
      {markdown ? (
        <div className="text-sm">
          <CardRefContext.Provider value={projectId}>
            <Markdown text={markdown} />
          </CardRefContext.Provider>
        </div>
      ) : null}
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <ImageGallery images={images.map((file) => ({ src: attachmentUrl(file), alt: file.filename }))} maxHeight={160} className="max-h-40 rounded-md border border-line object-contain" />
        </div>
      ) : null}
      {others.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {others.map((file) => (
            <li key={file.id}>
              <a href={attachmentUrl(file)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-3 rounded-lg border border-line bg-sunken px-3 py-2 text-sm hover:text-accent">
                <FileText size={18} className="shrink-0 text-ink-faint" />
                <span className="min-w-0 flex-1"><span className="block truncate">{file.filename}</span><span className="block text-xs text-ink-faint">{formatBytes(file.sizeBytes)}</span></span>
                <Download size={14} className="shrink-0 text-ink-faint" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {source ? (
        <Link to={source.to} className="flex w-fit items-center gap-1.5 text-xs text-accent hover:underline">
          <MessageSquare size={13} />{source.label}
        </Link>
      ) : null}
    </div>
  )
}

export function attachmentUrl(file: AttachmentDto): string {
  return `/api/attachments/${encodeURIComponent(file.id)}`
}
