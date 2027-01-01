import { MAX_ATTACHMENT_BYTES, MAX_EDITABLE_BYTES } from '@sillage/protocol'
import { ArrowLeft, Download, File, LockKeyhole, Paperclip, RefreshCw, Search, Undo2 } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useRemoteDocument } from '../../lib/machine-documents'
import { downloadRemoteFile } from '../../lib/machine-files'
import { useRemoteAttachments, useRemoteFiles, type OpenRemoteFile } from '../../lib/remote-file-space'
import { usePhoneLayout } from '../../lib/viewport'
import type { CodeEditorHandle } from '../panel/CodeEditor'
import { Banner, Button, IconButton } from '../ui'

const CodeEditor = lazy(() => import('../panel/CodeEditor').then(module => ({ default: module.CodeEditor })))

function ImageView({ image, name }: { image: Blob; name: string }) {
  const [url, setUrl] = useState<string>()
  const [failed, fail] = useState(false)
  const t = useTranslate()
  useEffect(() => {
    const next = URL.createObjectURL(image)
    setUrl(next)
    fail(false)
    return () => URL.revokeObjectURL(next)
  }, [image])
  return <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-3">
    {url && !failed && <img className="max-h-full max-w-full object-contain" src={url} alt={name} onError={() => fail(true)} />}
    {failed && <Banner tone="caution">{t('native.unavailable')}</Banner>}
  </div>
}

export function RemoteDocumentView({ file: target, back, afterAttach }: {
  file: OpenRemoteFile; back: () => void; afterAttach: () => void
}) {
  const { scope } = useRemoteFiles()!
  const t = useTranslate()
  const phone = usePhoneLayout()
  const uploads = useRemoteAttachments()
  const ref = useRef<CodeEditorHandle>(null)
  const [position, setPosition] = useState({ line: 1, column: 1 })
  const [find, setFind] = useState<HTMLElement | null>(null)
  const doc = useRemoteDocument(scope, target)
  const { document, file, content, readOnly, dirty, loading, saving, conflict } = doc
  const path = file?.source === 'attachment' ? file.filename : file?.path ?? (target.source === 'attachment' ? '' : target.path)
  const busy = saving || loading
  const download = () => { if (file) downloadRemoteFile(scope, file) }
  const link = file && file.source !== 'attachment' && file.sizeBytes <= MAX_ATTACHMENT_BYTES && !dirty
    ? { path: file.path, source: file.source, version: file.version } : null
  const pending = <div role="status" className="p-3 text-sm text-ink-soft">{t('editor.loading')}</div>
  return <>
    <div className="flex min-h-11 shrink-0 items-center gap-0.5 border-b border-line px-2">
      {!phone && <IconButton label={t('common.back')} onClick={back}><ArrowLeft size={16} /></IconButton>}
      <bdi title={path} className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{path}</bdi>
      {content !== null && <IconButton label={t('editor.find')} onClick={() => ref.current?.find()}><Search size={16} /></IconButton>}
      {uploads && link && <IconButton label={t('machines.files.attach', { name: file!.filename })} disabled={busy || !!uploads.progress}
        onClick={() => { uploads.add([link]); afterAttach() }}><Paperclip size={16} /></IconButton>}
      {file && document?.kind !== 'download' && <IconButton label={t(dirty ? 'editor.download.saved' : 'editor.download', { path: file.filename })}
        onClick={download}><Download size={16} /></IconButton>}
      <IconButton label={t('machines.files.refresh')} onClick={doc.refresh} disabled={busy}>
        <RefreshCw size={16} className={loading ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>
    </div>
    {busy && <progress aria-label={t(saving ? 'editor.saving' : 'editor.loading')} className="h-1 w-full shrink-0 accent-accent"
      value={doc.percent || undefined} max={100} />}
    {doc.error && <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 p-2">
      <Banner tone="caution">{doc.error.message}</Banner>
      <Button variant="ghost" size="sm" onClick={doc.refresh} disabled={busy}>{t('editor.retry')}</Button>
    </div>}
    {!document && loading && pending}
    {file && !dirty && document?.kind === 'image' && <ImageView name={file.filename} image={document.image} />}
    {file && !dirty && document?.kind === 'download' && <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
      <File className="text-ink-soft" aria-hidden size={24} />
      <span className="text-sm">{t(file.sizeBytes > MAX_EDITABLE_BYTES ? 'native.large' : 'native.unavailable')}</span>
      <span className="text-xs text-ink-soft">{formatBytes(file.sizeBytes)}</span>
      <Button size="sm" icon={<Download size={16} />} onClick={download}>{t('filetree.entry.download')}</Button>
    </div>}
    {conflict && <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line p-2 text-sm" role="status">
      <span className="w-full font-medium">{t('machines.files.changed')}</span>
      {document?.kind === 'text' && <Button variant="secondary" size="sm" onClick={() => doc.compare(!doc.showDiff)}>
        {t(doc.showDiff ? 'editor.compare.hide' : 'editor.conflict.compare')}
      </Button>}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void doc.discard()}>{t('editor.conflict.reload')}</Button>
    </div>}
    {content !== null && <>
      {document?.kind === 'text' && document.lossy && <Banner tone="caution">{t('editor.lossy')}</Banner>}
      <div ref={setFind} className="shrink-0" />
      <div className="min-h-0 flex-1">
        <Suspense fallback={pending}>
          <CodeEditor ref={ref} path={path} initial={content} revision={doc.revision}
            sessionKey={JSON.stringify(['machine', scope, file?.source ?? target.source, file?.path ?? target.path])} readOnly={readOnly}
            original={doc.original} onChange={doc.change} onSave={() => void doc.save()} reveal={target.reveal}
            onPosition={(line, column) => setPosition({ line, column })} findPlace={find} />
        </Suspense>
      </div>
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-t border-line px-2 text-xs text-ink-soft">
        <button type="button" className="shrink-0 rounded px-1.5 py-2 tabular-nums hover:bg-surface-high"
          title={t('editor.position', position)} onClick={() => ref.current?.goToLine()}>{t('editor.position.short', position)}</button>
        <span className="mr-auto truncate">{dirty && readOnly ? t('machines.files.unsaved') : file ? formatBytes(file.sizeBytes) : ''}</span>
        {dirty && !conflict && <IconButton label={t('editor.discard')} size="sm" disabled={busy} onClick={() => void doc.discard()}><Undo2 size={16} /></IconButton>}
        {readOnly ? <span className="flex items-center gap-1"><LockKeyhole size={14} aria-hidden />{t('machines.files.readOnly')}</span> :
          <Button size="sm" variant={dirty ? 'primary' : 'ghost'} disabled={!dirty || busy} onClick={() => void doc.save()}>
            {t(saving ? 'editor.saving' : dirty ? 'editor.save' : 'editor.saved')}
          </Button>}
      </div>
    </>}
  </>
}
