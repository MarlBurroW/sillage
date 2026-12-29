import { ShowOnDiskButton } from '../../NativeFiles'
import { Loader } from 'lucide-react'
import { requestReveal } from '../../../lib/editor-reveal'
import { fileIconUrl } from '../../../lib/file-icons'
import { useTranslate } from '../../../lib/i18n'
import { useDebounced } from '../../../lib/search'
import { useContentSearch, useFileSearch } from '../../../lib/tree'
import { usePhoneLayout } from '../../../lib/viewport'
import { EntryRow } from './EntryRow'
import type { Actions } from './shared'

/**
 * Lines containing the query, grouped by file. Each opens its file at the line, the match
 * selected. Plain buttons rather than tree rows: they are places in files, not entries.
 */
export function ContentResults({ scope, query, actions }: { scope: string; query: string; actions: Actions }) {
  const t = useTranslate()
  // Searching contents costs more than names: wait for a longer pause in typing.
  const settled = useDebounced(query, 250)
  const { data, isPending, error } = useContentSearch(scope, settled)

  if (error) {
    return <p className="tree-say px-2 py-1.5 text-xs sg-notice sg-notice-critical sg-notice-message">{error instanceof Error ? error.message : t('filetree.search.error')}</p>
  }
  if (isPending) {
    return (
      <p className="tree-say flex items-center gap-1.5 px-2 py-1.5 text-xs text-ink-faint phone:px-3.5 phone:type-14">
        <Loader size={11} className="animate-spin" />
        {t('filetree.search.loading')}
      </p>
    )
  }
  if (data.files.length === 0) return <p className="tree-say px-2 py-1.5 text-xs text-ink-faint phone:px-3.5 phone:type-14">{t('filetree.content.empty')}</p>

  return (
    <ul aria-label={t('filetree.content.results')}>
      {data.files.map((file) => {
        const slash = file.path.lastIndexOf('/')
        return (
          <li key={file.path} className="pb-1 roomy:pb-0">
            <div className="tree-source flex min-w-0 items-center gap-1.5 px-2 pt-1 text-xs phone:px-3.5 phone:pt-3 phone:type-14" title={file.path}>
              <img src={fileIconUrl(file.path.slice(slash + 1), false)} alt="" aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 truncate text-ink-soft">{file.path.slice(slash + 1)}</span>
              <span className="min-w-0 flex-1 truncate font-normal text-ink-faint">{slash > 0 ? file.path.slice(0, slash) : ''}</span>
              <ShowOnDiskButton path={file.path} scope={scope} />
            </div>
            <ul>
              {file.matches.map((match) => (
                <li key={match.line}>
                  <button
                    type="button"
                    aria-label={t('filetree.content.match', { line: match.line, path: file.path })}
                    onClick={() => {
                      requestReveal(scope, file.path, { line: match.line, column: match.column, length: match.length })
                      actions.open(file.path, true)
                    }}
                    className="tree-line flex w-full min-w-0 items-baseline gap-2 py-0.5 pr-2 pl-7 text-left font-mono text-xs phone:min-h-11 phone:items-center phone:pl-3.5 phone:type-14 hover:bg-surface-high focus-visible:-outline-offset-2"
                  >
                    <span className="w-7 shrink-0 text-right text-ink-faint">{match.line}</span>
                    <span className="min-w-0 truncate whitespace-pre text-ink-soft">
                      {match.text.slice(0, match.from)}
                      <mark className="rounded-sm bg-accent-wash text-ink">{match.text.slice(match.from, match.from + match.length)}</mark>
                      {match.text.slice(match.from + match.length)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </li>
        )
      })}
      {data.truncated ? <li className="tree-say px-2 py-1.5 text-11 text-ink-faint">{t('filetree.content.truncated')}</li> : null}
    </ul>
  )
}

/** Flat search results: full paths explain file origins better than indentation. */
export function SearchResults({
  scope,
  query,
  actions,
}: {
  scope: string
  query: string
  actions: Actions
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  // One search per pause in typing rather than per letter.
  const settled = useDebounced(query, 150)
  const { data, isPending, error } = useFileSearch(scope, settled, { keepPrevious: true })

  if (error) {
    return (
      <p className="tree-say px-2 py-1.5 text-xs sg-notice sg-notice-critical sg-notice-message">
        {error instanceof Error ? error.message : t('filetree.search.error')}
      </p>
    )
  }

  if (isPending) {
    return (
      <p className="tree-say flex items-center gap-1.5 px-2 py-1.5 text-xs text-ink-faint phone:px-3.5 phone:type-14">
        <Loader size={11} className="animate-spin" />
        {t('filetree.search.loading')}
      </p>
    )
  }

  if (data.entries.length === 0) {
    return <p className="tree-say px-2 py-1.5 text-xs text-ink-faint phone:px-3.5 phone:type-14">{t('filetree.search.empty')}</p>
  }

  return (
    <ul role="tree" aria-label={t('filetree.title')} aria-multiselectable>
      {data.entries.map((entry) => (
        <li key={entry.path} role="none">
          <EntryRow entry={entry} actions={actions}>
            {phone ? <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
              <span className="truncate text-ink-soft type-16">{entry.name}</span>
              <span className="truncate text-ink-faint type-13">{entry.path}</span>
            </span> : <>
              <span className="tree-name max-w-3/5 shrink-0 truncate text-ink-soft">{entry.name}</span>
              <span className="min-w-0 flex-1 truncate text-ink-faint" title={entry.path}>{entry.path.slice(0, Math.max(0, entry.path.length - entry.name.length - 1))}</span>
            </>}
          </EntryRow>
        </li>
      ))}

      {data.truncated ? (
        <li role="none" className="tree-say px-2 py-1.5 text-11 text-ink-faint">
          {t('filetree.search.truncated')}
        </li>
      ) : null}
    </ul>
  )
}
