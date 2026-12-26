import type { PullRequestDetailDto, PullRequestFileDto, PullRequestFilesDto, PullRequestRef } from '@sillage/protocol'
import { ChevronRight } from 'lucide-react'
import { memo, useMemo } from 'react'
import type { DiffLine } from '../../lib/diff'
import { useTranslate } from '../../lib/i18n'
import { hunksOf, sideOf } from '../../lib/pull-request-inbox'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { RemarkableLines, type Remarking } from '../RemarkableLines'
import { Banner, cx } from '../ui'
import { Thread, type PullThread } from './PullDiscussion'

/** Lines unfolded on arrival: past this, choosing what to read first is the reader's. */
const OPEN_LINES = 400

export function initiallyOpen(files: PullRequestFileDto[]): Set<string> {
  const open = new Set<string>()
  let lines = 0
  for (const file of files) {
    lines += file.added + file.removed
    if (lines > OPEN_LINES && open.size > 0) break
    open.add(file.path)
  }
  return open
}

/** Every changed file, folded or not, with what was said on its lines and what the reader writes. */
export function PullFiles({ pull, refOf, files, open, onToggle, remarking }: {
  pull: PullRequestDetailDto
  refOf: PullRequestRef
  files: PullRequestFilesDto
  open: ReadonlySet<string>
  onToggle: (path: string) => void
  remarking: Remarking
}) {
  const t = useTranslate()
  const threads = useMemo(() => {
    const byPath = new Map<string, PullThread[]>()
    for (const entry of pull.entries) if (entry.kind === 'thread') byPath.set(entry.path, [...byPath.get(entry.path) ?? [], entry])
    return byPath
  }, [pull.entries])
  return (
    <div className="flex flex-col gap-2.5 px-2 pb-6 md:px-6">
      {files.files.map((file) => (
        <File key={file.path} file={file} url={pull.url} refOf={refOf} threads={threads.get(file.path)} open={open.has(file.path)} onToggle={onToggle} remarking={remarking} />
      ))}
      {files.truncated ? <Banner tone="caution">{t('pulls.files.truncated', { count: files.files.length })} <GitHubLink url={`${pull.url}/files`} /></Banner> : null}
    </div>
  )
}

function GitHubLink({ url }: { url: string }) {
  const t = useTranslate()
  return <a href={url} target="_blank" rel="noreferrer" className="font-medium underline">{t('pulls.github')}</a>
}

const File = memo(function File({ file, url, refOf, threads, open, onToggle, remarking }: {
  file: PullRequestFileDto
  url: string
  refOf: PullRequestRef
  threads: PullThread[] | undefined
  open: boolean
  onToggle: (path: string) => void
  remarking: Remarking
}) {
  const t = useTranslate()
  const kind = CHANGE_KINDS[file.kind]
  const { dir, name } = splitPath(file.path)
  const hunks = useMemo(() => (open ? hunksOf(file) : []), [file, open])
  const said = (line: DiffLine) => {
    const here = threads?.filter((thread) => thread.side === sideOf(line) && thread.line === (line.after ?? line.before))
    return here?.length ? (
      <div className="sticky left-0 flex w-[100cqw] flex-col gap-2 border-y border-line bg-canvas p-2">
        {here.map((thread) => <Thread key={thread.id} thread={thread} refOf={refOf} />)}
      </div>
    ) : null
  }
  return (
    <section data-pull-file={file.path} className="scroll-mt-2 overflow-hidden rounded-md border border-line bg-canvas">
      <button type="button" aria-expanded={open} onClick={() => onToggle(file.path)}
        className={cx('surface flex min-h-11 w-full items-center gap-2 px-2.5 text-left font-mono text-xs hover:bg-surface-high md:min-h-9', open && 'border-b border-line')}>
        <ChevronRight size={13} className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')} />
        <span className={cx('w-3 shrink-0 text-center text-[0.625rem] font-semibold', kind.tone)} title={t(kind.label)} aria-label={t(kind.label)}>{kind.letter}</span>
        <span className="min-w-0 flex-1 truncate" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
          <span className="text-ink-faint">{dir}</span><span>{name}</span>
        </span>
        {file.added ? <span className="shrink-0 text-positive">+{file.added}</span> : null}
        {file.removed ? <span className="shrink-0 text-critical">-{file.removed}</span> : null}
      </button>
      {!open ? null : hunks.length > 0
        ? hunks.map((hunk, index) => <RemarkableLines key={index} path={file.path} lines={hunk.lines} remarking={remarking} divided={index > 0} said={threads && said} />)
        : <p className="px-3 py-2 text-xs text-ink-faint">{t(file.kind === 'renamed' && !file.added && !file.removed ? 'pulls.file.renamed' : 'pulls.file.noDiff')} <GitHubLink url={`${url}/files`} /></p>}
    </section>
  )
})
