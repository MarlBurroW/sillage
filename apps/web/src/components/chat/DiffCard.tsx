import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { DiffItem } from '../../lib/chat-fold'
import { patchFiles } from '../../lib/edit-files'
import { useTranslate } from '../../lib/i18n'
import { useEventBody } from '../../lib/tool-output'
import { usePhoneLayout } from '../../lib/viewport'
import { EditDiff } from '../tools/EditDiff'
import { ToolCounts } from '../tools/ToolCounts'
import { ClampedBlock, cx } from '../ui'
import { StepLine } from './StepLine'

export function DiffCard({ item, conversationId }: { item: DiffItem; conversationId: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [open, setOpen] = useState(false)
  if (phone) return <PhoneDiff item={item} conversationId={conversationId} open={open} onToggle={() => setOpen(!open)} />
  const { added, removed } = totals(item)
  return <StepLine name={t('diff.turn.title')} end={added || removed ? <ToolCounts added={added} removed={removed} label={t('tool.edit.counts', { added, removed })} /> : null}
    detail={item.files.length > 0 ? t(item.files.length > 1 ? 'diff.turn.files.many' : 'diff.turn.files.one', { count: item.files.length }) : null}
    open={open} onToggle={() => setOpen(!open)}>
    <Patch item={item} conversationId={conversationId} />
  </StepLine>
}

const totals = ({ files }: DiffItem) => ({ added: files.reduce((sum, file) => sum + file.added, 0), removed: files.reduce((sum, file) => sum + file.removed, 0) })

/** A line among the tool calls of the thread, that opens on each file as an edit of it does. */
function PhoneDiff({ item, conversationId, open, onToggle }: { item: DiffItem; conversationId: string; open: boolean; onToggle: () => void }) {
  const t = useTranslate()
  const { added, removed } = totals(item)
  return <div className="sg-tool-sequence sg-tools-inline">
    <button type="button" className="sg-tool-group-heading" aria-expanded={open} onClick={onToggle}>
      <ChevronRight size={14} className={cx('shrink-0 text-ink-faint', open && 'rotate-90')} />
      <span className="min-w-0 flex-1 truncate font-medium">{t('diff.turn.title')}</span>
      {added || removed ? <ToolCounts added={added} removed={removed} label={t('tool.edit.counts', { added, removed })} /> : null}
    </button>
    {open ? <div className="sg-tool-list"><Patch item={item} conversationId={conversationId} /></div> : null}
  </div>
}

function PatchFiles({ patch }: { patch: string }) {
  const files = useMemo(() => patchFiles(patch, null), [patch])
  // Without a line to draw, what it says is still what changed: a renamed file, a form not read here.
  if (!files.some((file) => file.hunks.length > 0)) return <RawPatch patch={patch} />
  return <div className="flex flex-col gap-3 pb-2">
    {files.map((file, index) => <div key={`${file.path}-${index}`} className="flex min-w-0 flex-col gap-1.5">
      <span className="font-mono type-12 break-words text-ink-faint">{file.path}</span>
      {/* A file renamed, or one that is no text, has its name to show and nothing to read. */}
      {file.hunks.length > 0 ? <EditDiff path={file.path} hunks={file.hunks} /> : null}
    </div>)}
  </div>
}

function Patch({ item, conversationId }: { item: DiffItem; conversationId: string }) {
  const t = useTranslate()
  const body = useEventBody(conversationId, item.patchRef)
  const patch = item.patchRef ? body.data?.value : item.patch
  if (body.error) return <p role="alert" className="mt-2 sg-notice sg-notice-critical sg-notice-message">{body.error.message || t('journal.content.error')}</p>
  if (item.patchRef && !body.data) return <p className="mt-2 text-ink-faint">{t('journal.content.loading')}</p>
  // Without the text of the change, what is known of it is its files.
  if (typeof patch !== 'string' || !patch) return <FileList files={item.files} />
  return <PatchFiles patch={patch} />
}

function FileList({ files }: { files: DiffItem['files'] }) {
  const phone = usePhoneLayout()
  if (phone || files.length === 0) return null
  return <ul className="flex flex-col gap-1 text-xs">
    {files.map((file) => <li key={file.path} className="font-mono break-words">{file.path} <span className="text-positive">+{file.added}</span> <span className="text-critical">−{file.removed}</span></li>)}
  </ul>
}

function RawPatch({ patch }: { patch: string }) {
  const t = useTranslate()
  return <ClampedBlock max="24rem" title={t('diff.turn.title')} className="mt-2"><pre className="whitespace-pre">{patch}</pre></ClampedBlock>
}
