import { PanelEmptyState } from './PanelEmptyState'
import { ChevronRight, FilePen, FilePlus2, FileX2, History, Loader, Pencil } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { EditTurn, EditedFile } from '../../lib/chat-fold'
import { parseUnifiedDiff } from '../../lib/diff'
import { useEditDiff } from '../../lib/edits'
import { languageFromPath } from '../../lib/highlight'
import { formatTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { DiffHunks } from '../DiffHunks'
import { HighlightedCode } from '../chat/HighlightedCode'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { IconButton, StateTile, Tooltip, cx } from '../ui'
import { CHANGE_KINDS, splitPath } from './git/change-kind'
import { FoldArrow, ToolLine } from './ToolLine'

/** Change-kind icon and tone. */
const ACTIONS: Record<EditedFile['action'], { icon: ReactNode; tone: string }> = {
  created: { icon: <FilePlus2 size={12} />, tone: 'text-positive' },
  modified: { icon: <Pencil size={12} />, tone: 'text-caution' },
  deleted: { icon: <FileX2 size={12} />, tone: 'text-critical' },
}

/**
 * Agent-written changes by turn, derived from the log rather than repository. This is history, not
 * current state: disk may have changed and commits may exist. Git answers the current-state
 * question.
 */
export function HistoryPane({
  conversationId,
  turns,
  onOpenFile,
}: {
  conversationId: string
  turns: EditTurn[]
  /** Switch to Files: opening unseen tabs appears ineffective. */
  onOpenFile: (path: string) => void
}) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null

  if (!phone) {
    return (
      <PanelPage title={t('panel.tab.history')} earlier>
        {turns.length === 0 ? <StateTile icon={<History size={22} />} title={t('changes.history.none')} text={t('changes.history.empty')} /> : (
          // One stop per line: the keys of a file are its own.
          <div className="tool-scroll" data-history>
            {[...turns].reverse().map((turn, index) => <DeskTurn key={turn.id} conversationId={conversationId} turn={turn} first={index === 0} onOpenFile={onOpenFile} />)}
          </div>
        )}
      </PanelPage>
    )
  }

  return (
    <PanelPage title={t('panel.tab.history')} earlier>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto pb-safe">
      {turns.length === 0 ? (
        <PanelEmptyState>
          <p className="text-xs text-ink-faint">{t('changes.history.empty')}</p>
        </PanelEmptyState>
      ) : null}

      {/* Newest first: the turn whose result users just saw. */}
      {[...turns].reverse().map((turn) => (
        <HistoryTurn
          key={turn.id}
          conversationId={conversationId}
          turn={turn}
          onOpenFile={onOpenFile}
        />
      ))}
    </div>
    </PanelPage>
  )
}

const filesOf = (t: ReturnType<typeof useTranslate>, count: number) => t(count > 1 ? 'changes.files.countMany' : 'changes.files.countOne', { count })

/** Beside a page: a line per turn, its files under it, the lines each pass changed under those. */
function DeskTurn({ conversationId, turn, first, onOpenFile }: { conversationId: string; turn: EditTurn; first: boolean; onOpenFile: (path: string) => void }) {
  const t = useTranslate()
  // The turn whose result one just saw is the one asked about.
  const [open, setOpen] = useState(first)
  const label = turn.label || t('activity.turn.noMessage')
  return (
    <section>
      <ToolLine icon={<FoldArrow open={open} />} className="history-turn" open={open} onOpen={() => setOpen((value) => !value)}
        name={<span className="truncate" title={label}>{label}</span>}
        detail={<><time dateTime={new Date(turn.ts).toISOString()}>{formatTime(turn.ts)}</time><span>{filesOf(t, turn.files.length)}</span></>} />
      {open ? turn.files.map((file) => <DeskFile key={file.path} conversationId={conversationId} file={file} onOpenFile={onOpenFile} />) : null}
    </section>
  )
}

const KINDS = { created: CHANGE_KINDS.added, modified: CHANGE_KINDS.modified, deleted: CHANGE_KINDS.deleted } as const

function DeskFile({ conversationId, file, onOpenFile }: { conversationId: string; file: EditedFile; onOpenFile: (path: string) => void }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const kind = KINDS[file.action]
  const { dir, name } = splitPath(file.path)
  const passes = file.toolCallIds.length
  return (
    <>
      <div className="tool-file history-file">
        <Tooltip label={file.path}>
          <button type="button" className="tool-file-open" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            <FoldArrow open={open} />
            <span className={cx('tool-letter', kind.tone)} aria-label={t(kind.label)}>{kind.letter}</span>
            <span className={cx('shrink-0', file.action === 'deleted' && 'line-through')}>{name}</span>
            <span className="min-w-0 flex-1 truncate text-ink-faint">{dir.replace(/\/$/, '')}</span>
            {passes > 1 ? <span className="shrink-0 text-ink-faint">{t('changes.file.passes', { count: passes })}</span> : null}
          </button>
        </Tooltip>
        {/* Deleted, it has nothing to open. */}
        {file.action === 'deleted' ? null : <span className="tool-file-keys"><IconButton size="sm" label={t('changes.file.open')} onClick={() => onOpenFile(file.path)}><FilePen size={16} /></IconButton></span>}
      </div>
      {open ? file.toolCallIds.map((id, index) => <EditDiff key={id} conversationId={conversationId} toolCallId={id} path={file.path} rank={passes > 1 ? index + 1 : null} />) : null}
    </>
  )
}

function HistoryTurn({
  conversationId,
  turn,
  onOpenFile,
}: {
  conversationId: string
  turn: EditTurn
  onOpenFile: (path: string) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  return (
    <div className="shrink-0 border-b border-line/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left hover:bg-surface-high phone:min-h-[52px] phone:gap-2.5 phone:px-3.5"
      >
        <ChevronRight
          size={12}
          className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')}
        />
        <span className="shrink-0 font-mono text-[0.625rem] text-ink-faint phone:type-12">
          {formatTime(turn.ts)}
        </span>
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink-soft phone:type-16 phone:text-ink" title={turn.label || t('activity.turn.noMessage')}>
          {turn.label || t('activity.turn.noMessage')}
        </span>
        <span className="shrink-0 text-[0.625rem] text-ink-faint phone:type-12">
          {turn.files.length > 1
            ? t('changes.files.countMany', { count: turn.files.length })
            : t('changes.files.countOne', { count: turn.files.length })}
        </span>
      </button>

      {open ? (
        <ul className="border-t border-line/60 py-0.5">
          {turn.files.map((file) => (
            <li key={file.path}>
              <HistoryFile conversationId={conversationId} file={file} onOpenFile={onOpenFile} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * Past-turn file expandable to changes. Git cannot provide historical tool state after further disk
 * changes; reconstruct native call payloads, limited by EditDiffDto but the only faithful source
 * for that moment.
 */
function HistoryFile({
  conversationId,
  file,
  onOpenFile,
}: {
  conversationId: string
  file: EditedFile
  onOpenFile: (path: string) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 py-1 pr-2 pl-5 text-left hover:bg-surface-high phone:min-h-11 phone:gap-2.5 phone:px-3.5"
      >
        <ChevronRight
          size={11}
          className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')}
        />
        <span className={cx('shrink-0', ACTIONS[file.action].tone)}>
          {ACTIONS[file.action].icon}
        </span>
        <span
          className={cx(
            'min-w-0 flex-1 truncate text-[0.75rem] phone:type-14',
            file.action === 'deleted' ? 'text-ink-faint line-through' : 'text-ink-soft',
          )}
          title={file.path}
        >
          {file.path}
        </span>
        {/* Count only multiple passes; repeated ones add no information. */}
        {file.toolCallIds.length > 1 ? (
          <span className="shrink-0 text-[0.625rem] text-ink-faint">
            {t('changes.file.passes', { count: file.toolCallIds.length })}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="border-y border-line/60 bg-sunken/40">
          {file.toolCallIds.map((toolCallId, index) => (
            <EditDiff
              key={toolCallId}
              conversationId={conversationId}
              toolCallId={toolCallId}
              path={file.path}
              rank={file.toolCallIds.length > 1 ? index + 1 : null}
            />
          ))}

          {/* Deleted files have nothing to open: omit actions instead of opening failing tabs. */}
          {file.action === 'deleted' ? null : (
            <button
              type="button"
              onClick={() => onOpenFile(file.path)}
              className="px-2.5 py-1.5 text-[0.6875rem] text-ink-faint underline hover:text-ink phone:type-14 phone:min-h-11 phone:px-3.5"
            >
              {t('changes.file.open')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** An edit reconstructed from its call payload. */
function EditDiff({
  conversationId,
  toolCallId,
  path,
  rank,
}: {
  conversationId: string
  toolCallId: string
  path: string
  /** Pass number when files are edited repeatedly in one turn. */
  rank: number | null
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data, error, isPending } = useEditDiff(conversationId, toolCallId, path)
  const files = useMemo(() => (data?.kind === 'patch' ? parseUnifiedDiff(data.patch) : []), [data])

  if (!phone) {
    const about = [rank === null ? null : t('changes.edit.pass', { rank }), data?.partial ? t('changes.edit.partial') : null, data?.reason].filter(Boolean).join(' · ')
    return (
      <>
        {about ? <p className="history-pass">{about}</p> : null}
        {isPending ? <p role="status" className="tool-say history-say"><Loader size={13} className="motion-safe:animate-spin" />{t('changes.edit.loading')}</p>
          : error || !data ? <p role="alert" className="tool-say history-say text-critical">{error instanceof Error ? error.message : t('changes.edit.error')}</p>
            : <div className="tool-change">
                {files.map((entry) => <DiffHunks key={entry.path} hunks={entry.hunks} path={path} />)}
                {data.kind === 'content' ? <HighlightedCode code={data.content} language={languageFromPath(path)} className="px-4 py-2 font-mono text-xs/5 text-ink" /> : null}
              </div>}
      </>
    )
  }

  if (isPending) {
    return (
      <p className="flex items-center gap-1.5 px-2.5 py-1.5 text-[0.6875rem] text-ink-faint">
        <Loader size={11} className="animate-spin" />
        {t('changes.edit.loading')}
      </p>
    )
  }

  if (error || !data) {
    return (
      <p className="px-2.5 py-1.5 text-[0.6875rem] sg-notice sg-notice-critical sg-notice-message">
        {error instanceof Error ? error.message : t('changes.edit.error')}
      </p>
    )
  }

  return (
    <div>
      {rank === null && !data.partial && data.kind === 'patch' ? null : (
        <p className="px-2.5 pt-1.5 text-[0.625rem] text-ink-faint">
          {[
            rank === null ? null : t('changes.edit.pass', { rank }),
            data.partial ? t('changes.edit.partial') : null,
            data.reason,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}

      {files.map((entry) => (
        <DiffHunks key={entry.path} hunks={entry.hunks} path={path} />
      ))}

      {/* Written content is still code and receives highlighting without a comparison diff. */}
      {data.kind === 'content' ? (
        <HighlightedCode
          code={data.content}
          language={languageFromPath(path)}
          className="px-2.5 py-1.5 font-mono text-[0.6875rem] text-ink-soft"
        />
      ) : null}
    </div>
  )
}
