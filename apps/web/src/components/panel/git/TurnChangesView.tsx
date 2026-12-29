import { ArrowLeft, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CheckpointFile } from '@sillage/protocol'
import type { TurnCheckpoint } from '../../../lib/chat-fold'
import { sumLines, useCheckpointFileDiff } from '../../../lib/checkpoints'
import { parseUnifiedDiff } from '../../../lib/diff'
import { usePanelCheckpointFile } from '../../../lib/panel'
import { useRovingFocus } from '../../../lib/roving-focus'
import { useTranslate } from '../../../lib/i18n'
import { ChangedFileLine, DiffNote } from '../../phone/ChangedFile'
import { DiffSheet } from '../../phone/DiffSheet'
import { PanelPage, usePhonePanel } from '../../phone/PanelPage'
import { Button, IconButton, PageStrip, StateTile, StripButton, StripSpace, Tooltip, cx } from '../../ui'
import { Changed, ToolHead } from '../ToolLine'
import { CHANGE_KINDS, splitPath } from './change-kind'
import { useGitPane } from './context'
import { DiffBody, DiffScroll } from './DiffScroll'
import { heightOf, useDiffScroll, type ScrolledFile } from './use-diff-scroll'

interface TurnChangesProps {
  conversationId: string
  checkpoint: TurnCheckpoint
  /** Opening message prefix identifying the turn. */
  label: string | null
  canRestore: boolean
  onRestore: (checkpoint: TurnCheckpoint) => void
  onClose: () => void
}

/**
 * Single-turn changes temporarily replace repository-wide Git view, asking what changed in this
 * turn rather than working directory. Diffs come from snapshots instead of disk rewritten by later
 * turns.
 */
export function TurnChangesView(props: TurnChangesProps) {
  return usePhonePanel() !== null ? <PhoneTurn {...props} /> : <DeskTurn {...props} />
}

function useTurnDiff(conversationId: string, checkpointKey: string, path: string, oldPath: string | null) {
  const { data, error, isPending } = useCheckpointFileDiff(conversationId, checkpointKey, path, oldPath, true)
  const parsed = useMemo(() => (data ? (parseUnifiedDiff(data.patch)[0] ?? null) : null), [data])
  return { data, error, isPending, parsed }
}

/** Beside a page: the files of the turn, and the lines of all of them in one scroll, as before a commit. */
function DeskTurn({ conversationId, checkpoint, label, canRestore, onRestore, onClose }: TurnChangesProps) {
  const t = useTranslate()
  const { openFile } = useGitPane()
  const { added, removed } = sumLines(checkpoint)
  const files = useMemo<ScrolledFile[]>(() => checkpoint.files.map((file) => ({ ...file, id: file.path })), [checkpoint])
  const ids = useMemo(() => files.map((file) => file.id), [files])
  const scrolling = useDiffScroll(ids)
  const { show } = scrolling
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-file' })
  const lines = useCallback((file: ScrolledFile) => <TurnLines conversationId={conversationId} checkpointKey={checkpoint.key} file={file} />, [conversationId, checkpoint.key])
  // The one clicked in the thread comes up.
  const asked = usePanelCheckpointFile()
  useEffect(() => { if (asked && ids.includes(asked.path)) show(asked.path) }, [asked, ids, show])

  return (
    <PanelPage title={t('checkpoint.view.title')}>
      <PageStrip label={t('checkpoint.view.title')} className="git-strip">
        <IconButton size="sm" label={t('checkpoint.view.close')} onClick={onClose}><ArrowLeft size={16} /></IconButton>
        {label ? <span className="git-about" title={label}>{label}</span> : null}
        <StripSpace />
        {canRestore ? <StripButton icon={<Undo2 />} label={t('checkpoint.restore.action')} onClick={() => onRestore(checkpoint)} /> : null}
      </PageStrip>
      <div className="git-body">
        {files.length === 0 ? <StateTile icon={<Undo2 size={22} />} title={t('changes.history.none')} text={t('checkpoint.view.empty')} /> : (
          <div className="git-review">
            <div ref={list} className="git-files" role="group" aria-label={t('checkpoint.view.title')}>
              <ToolHead>
                <span className="truncate">{t(files.length > 1 ? 'changes.files.countMany' : 'changes.files.countOne', { count: files.length })}{checkpoint.truncated ? ` ${t('checkpoint.summary.truncated')}` : ''}</span>
                <span className="flex-1" /><span className="mr-[7px] flex gap-2 font-normal"><Changed added={added} removed={removed} /></span>
              </ToolHead>
              {files.map((file) => <TurnFile key={`${file.path}\0${file.oldPath ?? ''}`} file={file} current={scrolling.reading === file.id} onOpen={() => show(file.id)} />)}
              {checkpoint.excluded > 0 ? <Tooltip label={t('checkpoint.view.excluded.hint')}><p className="tool-say" tabIndex={0}>{t('checkpoint.view.excluded', { count: checkpoint.excluded })}</p></Tooltip> : null}
              {checkpoint.restored ? <p className="tool-say">{t('checkpoint.restored.badge')}</p> : null}
            </div>
            <DiffScroll files={files} label={t('git.changes.lines')} scrolling={scrolling} scope={conversationId} onOpenFile={openFile}>{lines}</DiffScroll>
          </div>
        )}
      </div>
    </PanelPage>
  )
}

function TurnFile({ file, current, onOpen }: { file: ScrolledFile; current: boolean; onOpen: () => void }) {
  const t = useTranslate()
  const kind = CHANGE_KINDS[file.kind]
  return (
    <div className="tool-file" data-path={file.path} data-current={current ? '' : undefined}>
      <Tooltip label={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
        <button type="button" className="tool-file-open" aria-current={current ? 'true' : undefined} onClick={onOpen}>
          <span className={cx('tool-letter', kind.tone)} aria-label={t(kind.label)}>{kind.letter}</span>
          <span className="min-w-0 flex-1 truncate">{splitPath(file.path).name}</span>
          <Changed added={file.added ?? 0} removed={file.removed ?? 0} />
        </button>
      </Tooltip>
    </div>
  )
}

function TurnLines({ conversationId, checkpointKey, file }: { conversationId: string; checkpointKey: string; file: ScrolledFile }) {
  const { data, error, isPending, parsed } = useTurnDiff(conversationId, checkpointKey, file.path, file.oldPath ?? null)
  return <DiffBody path={file.path} loading={isPending} error={error} file={parsed} truncated={data?.truncated} height={heightOf(file)} />
}

/** On a phone, a line per file, whose diff takes the screen. */
function PhoneTurn({ conversationId, checkpoint, label, canRestore, onRestore }: TurnChangesProps) {
  const t = useTranslate()
  const { added, removed } = sumLines(checkpoint)

  return (
    <PanelPage title={t('checkpoint.view.title')} detail={label ? <span className="truncate" title={label}>{label}</span> : null}>
    <div className="flex min-h-0 flex-1 flex-col phone:overflow-y-auto phone:overscroll-contain">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/60 px-2.5 py-1.5 text-[0.6875rem] text-ink-faint">
        <span>
          {checkpoint.files.length > 1
            ? t('changes.files.countMany', { count: checkpoint.files.length })
            : t('changes.files.countOne', { count: checkpoint.files.length })}
        </span>
        {added > 0 ? <span className="font-mono text-positive">+{added}</span> : null}
        {removed > 0 ? <span className="font-mono text-critical">-{removed}</span> : null}
        {checkpoint.excluded > 0 ? (
          <span title={t('checkpoint.view.excluded.hint')}>
            {t('checkpoint.view.excluded', { count: checkpoint.excluded })}
          </span>
        ) : null}
        {checkpoint.truncated ? <span>{t('checkpoint.summary.truncated')}</span> : null}
      </div>

      {checkpoint.files.length === 0 ? (
        <p className="px-2.5 py-2 text-xs text-ink-faint">{t('checkpoint.view.empty')}</p>
      ) : null}

      {checkpoint.files.map((file) => (
        <PhoneFileRow key={`${file.path}\0${file.oldPath ?? ''}`} conversationId={conversationId} checkpointKey={checkpoint.key} file={file} />
      ))}

      {canRestore ? (
        <div className="flex flex-col gap-1.5 border-t border-line/60 p-2.5">
          <Button size="sm" variant="secondary" icon={<Undo2 size={14} />} onClick={() => onRestore(checkpoint)}>
            {t('checkpoint.restore.action')}
          </Button>
          {checkpoint.restored ? (
            <p className="text-[0.6875rem] text-ink-faint">{t('checkpoint.restored.badge')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
    </PanelPage>
  )
}

function PhoneFileRow({ conversationId, checkpointKey, file }: { conversationId: string; checkpointKey: string; file: CheckpointFile }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" data-path={file.path} className="git-file px-3.5"><ChangedFileLine file={file} /></button>
    {open ? <TurnDiffSheet conversationId={conversationId} checkpointKey={checkpointKey} file={file} onClose={() => setOpen(false)} /> : null}
  </>
}

function TurnDiffSheet({ conversationId, checkpointKey, file, onClose }: { conversationId: string; checkpointKey: string; file: CheckpointFile; onClose: () => void }) {
  const t = useTranslate()
  const { openFile } = useGitPane()
  const { data, error, isPending, parsed } = useTurnDiff(conversationId, checkpointKey, file.path, file.oldPath)
  return (
    <DiffSheet path={file.path} hunks={parsed?.hunks ?? []} onClose={onClose} citable
      note={<DiffNote loading={isPending} error={error} empty={data !== undefined && !parsed?.hunks.length} binary={parsed?.status === 'binary'} truncated={data?.truncated} />}
      footer={openFile && file.kind !== 'deleted' ? <Button variant="secondary" className="w-full" onClick={() => { onClose(); openFile(file.path) }}>{t('git.changes.open')}</Button> : undefined} />
  )
}
