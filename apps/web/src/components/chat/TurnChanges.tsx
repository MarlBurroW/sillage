import { GitCompare, ListChecks, Loader, Redo2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { TurnCheckpoint } from '../../lib/chat-fold'
import { hasChanges, sumLines } from '../../lib/checkpoints'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import type { ReviewGuideDto } from '@sillage/protocol'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { ToolCounts } from '../tools/ToolCounts'
import { Button, IconButton, KeyTip, Tooltip, cx } from '../ui'
import { StepLine } from './StepLine'

interface TurnChangesProps {
  checkpoint: TurnCheckpoint
  /** In the panel, on one of its files or on the whole turn. */
  onShow: (checkpoint: TurnCheckpoint, path?: string) => void
  /** Absent for readers unable to modify repositories, such as shared conversations. `undo` asks to cancel the last restoration. */
  onRestore?: (checkpoint: TurnCheckpoint, undo: boolean) => void
  /** Its guided review, or the offer of one. Absent where neither applies. */
  review?: { guide: ReviewGuideDto | null; open: () => void } | null
}

/**
 * Single-line turn changes beneath the turn. A marker rather than a bubble, linking to
 * diff/restoration without adding narrative. Omit unchanged turns and failed snapshots because the
 * thread should not advertise unavailable content.
 */
export function TurnChanges(props: TurnChangesProps) {
  const phone = usePhoneLayout()
  if (!hasChanges(props.checkpoint)) return null
  return phone ? <PhoneTurnChanges {...props} /> : <TurnChangesStep {...props} />
}

/** A line as those of the calls above it: it opens on its files, and each of them in the panel. */
function TurnChangesStep({ checkpoint, onShow, onRestore, review }: TurnChangesProps) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { added, removed } = sumLines(checkpoint)
  const { files, restored } = checkpoint
  const guide = review?.guide
  return (
    <>
      <StepLine name={t('checkpoint.view.title')} data-checkpoint={checkpoint.key} data-restored={restored || undefined} className="step-changes"
        detail={[t(files.length > 1 ? 'checkpoint.files.many' : 'checkpoint.files.one', { count: files.length }), checkpoint.truncated ? t('checkpoint.summary.truncated') : null].filter(Boolean).join(' ')}
        open={open} onToggle={() => setOpen(!open)}
        keys={<>
          {onRestore ? <IconButton size="sm" label={t('checkpoint.restore.action')} title={<KeyTip label={t('checkpoint.restore.action')} detail={t('checkpoint.restore.title')} />} data-restore="" className="step-hidden" onClick={() => onRestore(checkpoint, false)}><Undo2 size={14} /></IconButton> : null}
          {added || removed ? <ToolCounts added={added} removed={removed} label={t('tool.edit.counts', { added, removed })} /> : null}
          {review ? (
            <Tooltip label={t(guide ? 'review.open' : 'review.launch.action')}>
              <button type="button" onClick={review.open} data-review="" className="step-key">
                {guide?.state === 'writing' ? <Loader size={14} aria-hidden="true" className="motion-safe:animate-spin" /> : <ListChecks size={14} aria-hidden="true" />}
                {t('review.title')}
                {guide?.state === 'ready' ? <span className="tabular-nums">{guide.read.length}/{guide.steps.length}</span> : null}
              </button>
            </Tooltip>
          ) : null}
          <IconButton size="sm" label={t('checkpoint.show.title')} onClick={() => onShow(checkpoint)}><GitCompare size={14} /></IconButton>
        </>}>
        <ul>
          {files.map((file) => {
            const kind = CHANGE_KINDS[file.kind]
            const { dir, name } = splitPath(file.path)
            return (
              <li key={`${file.path}\0${file.oldPath ?? ''}`}>
                <button type="button" className="step-file" onClick={() => onShow(checkpoint, file.path)}>
                  <span role="img" aria-label={t(kind.label)} className={cx('w-3 shrink-0 text-center font-mono text-11 font-medium', kind.tone)}>{kind.letter}</span>
                  <span className="flex min-w-0 flex-1"><span className="truncate text-ink-faint">{dir}</span><span className="max-w-full shrink-0 truncate">{name}</span></span>
                  {file.added || file.removed ? <ToolCounts added={file.added ?? 0} removed={file.removed ?? 0} label={t('tool.edit.counts', { added: file.added ?? 0, removed: file.removed ?? 0 })} /> : null}
                </button>
              </li>
            )
          })}
        </ul>
      </StepLine>
      {restored ? (
        <div className="step-mark">
          <Undo2 size={14} aria-hidden="true" className="shrink-0 text-ink-faint" />
          <span className="min-w-0 flex-1">{t('checkpoint.restored.badge')}</span>
          {onRestore && checkpoint.undoable ? <Tooltip label={t('checkpoint.undo.title')}><Button size="low" variant="ghost" onClick={() => onRestore(checkpoint, true)}>{t('checkpoint.undo.action')}</Button></Tooltip> : null}
        </div>
      ) : null}
    </>
  )
}

function PhoneTurnChanges({ checkpoint, onShow, onRestore, review }: TurnChangesProps) {
  const t = useTranslate()
  const { added, removed } = sumLines(checkpoint)
  const count = checkpoint.files.length

  return (
    <div
      data-checkpoint={checkpoint.key}
      className={cx(
        // Sharp-cornered left border: margin marker rather than card.
        'my-1 flex flex-wrap items-center gap-x-2 gap-y-1 border-l-2 py-1 pl-3 text-[0.75rem] text-ink-faint',
        checkpoint.restored ? 'border-ink-faint/40' : 'border-accent/50',
      )}
    >
      <button
        type="button"
        onClick={() => onShow(checkpoint)}
        className="flex min-w-0 items-center gap-1.5 text-left text-ink-soft hover:text-ink"
        title={t('checkpoint.show.title')}
      >
        <GitCompare size={13} className="shrink-0" />
        <span>
          {count > 1
            ? t('checkpoint.summary.many', { count })
            : t('checkpoint.summary.one', { count })}
        </span>
        {added > 0 ? <span className="font-mono text-[0.6875rem] text-positive">+{added}</span> : null}
        {removed > 0 ? <span className="font-mono text-[0.6875rem] text-critical">-{removed}</span> : null}
        {checkpoint.truncated ? <span>{t('checkpoint.summary.truncated')}</span> : null}
      </button>
      {review ? (
        <button
          type="button"
          onClick={review.open}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-high hover:text-ink pointer-coarse:min-h-11"
          title={t(review.guide ? 'review.open' : 'review.launch.action')}
        >
          {review.guide?.state === 'writing' ? <Loader size={12} className="motion-safe:animate-spin" /> : <ListChecks size={12} />}
          {t('review.title')}
          {review.guide?.state === 'ready' ? <span className="tabular-nums">{review.guide.read.length}/{review.guide.steps.length}</span> : null}
        </button>
      ) : null}
      {checkpoint.restored ? (
        <span className="italic">{t('checkpoint.restored.badge')}</span>
      ) : null}
      {onRestore && checkpoint.restored && checkpoint.undoable ? (
        <button
          type="button"
          onClick={() => onRestore(checkpoint, true)}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-high hover:text-ink"
          title={t('checkpoint.undo.title')}
        >
          <Redo2 size={12} />
          {t('checkpoint.undo.action')}
        </button>
      ) : null}
      {onRestore ? (
        <button
          type="button"
          onClick={() => onRestore(checkpoint, false)}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-high hover:text-ink"
          title={t('checkpoint.restore.title')}
        >
          <Undo2 size={12} />
          {t('checkpoint.restore.action')}
        </button>
      ) : null}
    </div>
  )
}
