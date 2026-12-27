import { Copy, Ellipsis } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { CommitDto } from '@sillage/protocol'
import { useCommitDiff } from '../../lib/commits'
import { formatDateTime } from '../../lib/dates'
import { parseUnifiedDiff, type DiffFile } from '../../lib/diff'
import { useTranslate } from '../../lib/i18n'
import { Menu, Screen, ScreenButton, ScreenHeader, ScrollArea } from '../ui'
import { ChangedFileLine, DiffNote } from './ChangedFile'
import { DiffSheet } from './DiffSheet'

const KINDS = { added: 'added', removed: 'deleted', renamed: 'renamed', modified: 'modified', binary: 'modified' } as const

/** A commit on a phone: what it says, who made it, and its files, each read in a sheet of its own. */
export function CommitPage({ commit, refs, menu, scope, onBack, onCopy }: {
  commit: CommitDto
  /** The branches and tags on it. */
  refs: ReactNode
  menu: ReactNode
  scope: string
  onBack: () => void
  onCopy: () => void
}) {
  const t = useTranslate()
  const { data, error, isPending } = useCommitDiff(scope, commit.hash, true)
  const files = useMemo(() => (data ? parseUnifiedDiff(data.patch) : []), [data])
  const [reading, setReading] = useState<DiffFile | null>(null)
  const sum = (side: 'added' | 'removed') => data?.files.reduce((total, file) => total + file[side], 0) ?? 0

  return (
    <Screen>
      <ScreenHeader title={t('git.graph.details')} back={{ label: t('common.back'), go: onBack }}
        actions={<Menu trigger={<ScreenButton label={t('git.commits.actions', { hash: commit.shortHash })}><Ellipsis aria-hidden /></ScreenButton>}>{menu}</Menu>} />
      <ScrollArea>
        <div className="px-3.5 pt-1.5 pb-2">
          <h2 data-selectable className="type-20 leading-[1.3] font-bold tracking-[-0.01em] text-ink [overflow-wrap:anywhere]">{commit.subject}</h2>
          <p className="type-14 mt-1.5 text-ink-soft">{commit.author} <span className="text-ink-faint">· {formatDateTime(commit.ts)}</span></p>
          {commit.parents.length > 1 ? <p className="type-13 mt-1 text-ink-faint">{t('git.graph.merge', { count: commit.parents.length })}</p> : null}
          <div className="mt-1 flex flex-wrap items-center gap-x-2">
            <button type="button" onClick={onCopy} aria-label={t('git.commits.copyHash')} className="type-14 flex min-h-11 items-center gap-1.5 pr-2 text-ink-soft">
              <code>{commit.shortHash}</code><Copy size={15} aria-hidden className="text-ink-faint" />
            </button>
            {refs}
          </div>
        </div>
        {files.length > 0 ? (
          <h2 className="list-heading px-3.5!">
            <span>{t(files.length === 1 ? 'changes.files.countOne' : 'changes.files.countMany', { count: files.length })}</span>
            <span className="type-14 ml-auto flex gap-1.5 font-normal tabular-nums"><span className="text-positive">+{sum('added')}</span><span className="text-critical">−{sum('removed')}</span></span>
          </h2>
        ) : null}
        {files.map((file) => (
          <button key={file.path} type="button" aria-haspopup="dialog" onClick={() => setReading(file)} data-path={file.path} className="git-file px-3.5">
            <ChangedFileLine file={{ ...file, kind: KINDS[file.status] }} />
          </button>
        ))}
        {/* Said here rather than in the sheet: a cut may have left whole files out of the list. */}
        {data && files.length === 0 ? <p className="type-14 px-3.5 py-3 text-ink-faint">{t('changes.commits.diffEmpty')}</p>
          : <DiffNote loading={isPending} error={error} empty={false} binary={false} truncated={data?.truncated} />}
      </ScrollArea>
      {/* No way to the file itself: what is on the disk is no longer what the commit holds. */}
      {reading ? <DiffSheet path={reading.path} hunks={reading.hunks} onClose={() => setReading(null)} footer={null}
        note={<DiffNote loading={false} error={null} empty={reading.hunks.length === 0} binary={reading.status === 'binary'} />} /> : null}
    </Screen>
  )
}
