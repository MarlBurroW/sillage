import { Download, FileText } from 'lucide-react'
import type { AttachmentDto } from '@sillage/protocol'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { CardRefContext } from '../../lib/card-refs'
import { Markdown } from '../chat/Markdown'
import { ImageGallery } from '../chat/ImageGallery'
import { cx } from '../ui'

/**
 * A notification's rich content, on its own page: the producer's Markdown in full, rendered like a
 * message (its card and session references become links in the notification's project), and the
 * files sent with it, images shown, others one click away. Files are a shortcut to what a run
 * produced.
 */
export function NotificationContent({ markdown, attachments, projectId, className }: {
  markdown: string | null
  attachments: AttachmentDto[]
  projectId: string | null
  className?: string
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  if (!markdown && attachments.length === 0) return null
  const images = attachments.filter((file) => file.inlineImage)
  const others = attachments.filter((file) => !file.inlineImage)
  if (!phone) return (
    <div className={cx('desk-message-content', className)} data-notification-content>
      {markdown ? <CardRefContext.Provider value={projectId}><Markdown text={markdown} /></CardRefContext.Provider> : null}
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <ImageGallery images={images.map((file) => ({ src: attachmentUrl(file), alt: file.filename }))} maxHeight={112} buttonClassName="desk-message-picture" className="" />
        </div>
      ) : null}
      {others.length > 0 ? (
        <ul aria-label={t('notifications.message.files')} className="flex flex-col gap-2">
          {others.map((file) => (
            <li key={file.id}>
              <a href={attachmentUrl(file)} target="_blank" rel="noreferrer" className="desk-message-file">
                <FileText size={16} className="shrink-0 text-ink-faint" />
                <span className="min-w-0 flex-1 truncate">{file.filename}</span>
                <span className="shrink-0 text-xs text-ink-faint tabular-nums">{formatBytes(file.sizeBytes)}</span>
                <Download size={14} className="shrink-0 text-ink-faint" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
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
          <ImageGallery images={images.map((file) => ({ src: attachmentUrl(file), alt: file.filename }))} maxHeight={288} className="max-h-72 rounded-md border border-line object-contain" />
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
    </div>
  )
}

export function attachmentUrl(file: AttachmentDto): string {
  return `/api/attachments/${encodeURIComponent(file.id)}`
}
