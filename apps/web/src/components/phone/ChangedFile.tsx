import { Loader } from 'lucide-react'
import type { GitChangeKind } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { cx } from '../ui'

/** What a list of changed files needs of one, from the repository, a commit or a turn. */
interface ChangedFile {
  path: string
  oldPath?: string | null
  kind: GitChangeKind
  added: number | null
  removed: number | null
}

/** Name first, then where it is and what happened to it when it is not a plain edit. */
export function ChangedFileLine({ file }: { file: ChangedFile }) {
  const t = useTranslate()
  const { dir, name } = splitPath(file.path)
  const kind = CHANGE_KINDS[file.kind]
  return <>
    <span className="min-w-0 flex-1 leading-[1.3]">
      <span className={cx('block truncate type-16', file.kind === 'deleted' ? 'text-ink-faint line-through' : 'text-ink')}>{name}</span>
      <span className="block truncate type-13 text-ink-faint">
        {file.kind === 'modified' ? null : <span className={kind.tone}>{t(kind.label)} · </span>}
        {file.oldPath ? t('git.changes.renamedFrom', { path: file.oldPath }) : dir ? dir.slice(0, -1) : t('git.changes.root')}
      </span>
    </span>
    {file.added ? <span className="type-14 shrink-0 text-positive tabular-nums">+{file.added}</span> : null}
    {file.removed ? <span className="type-14 shrink-0 text-critical tabular-nums">−{file.removed}</span> : null}
  </>
}

/** In place of lines still being read, or that a diff does not have. */
export function DiffNote({ loading, error, empty, binary, truncated }: { loading: boolean; error: unknown; empty: boolean; binary: boolean; truncated?: boolean }) {
  const t = useTranslate()
  if (loading) return <p className="type-14 flex items-center gap-2 px-4 py-3 text-ink-faint"><Loader size={14} aria-hidden className="motion-safe:animate-spin" />{t('git.changes.diffLoading')}</p>
  if (error) return <p className="sg-notice sg-notice-critical sg-notice-message type-14 px-4 py-3">{error instanceof Error ? error.message : t('changes.diff.error')}</p>
  if (empty) return <p className="type-14 px-4 py-3 text-ink-faint">{t(binary ? 'changes.file.binary' : 'git.changes.diffEmpty')}</p>
  return truncated ? <p className="sg-notice sg-notice-caution sg-notice-message type-13 px-4 py-3">{t('changes.diff.truncated')}</p> : null
}
