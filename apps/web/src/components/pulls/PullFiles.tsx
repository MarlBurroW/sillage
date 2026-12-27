import type { PullRequestDetailDto, PullRequestFileDto, PullRequestFilesDto, PullRequestRef } from '@sillage/protocol'
import { ChevronRight } from 'lucide-react'
import { memo, useMemo, useRef } from 'react'
import { useTranslate } from '../../lib/i18n'
import { hunksOf, sideOf } from '../../lib/pull-request-inbox'
import { usePhoneLayout } from '../../lib/viewport'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { ChangedFileLine } from '../phone/ChangedFile'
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

/** What was already said on a line, wherever the pull request's code shows. */
export function useSaidOnLines(entries: PullRequestDetailDto['entries'] | undefined, refOf: PullRequestRef): NonNullable<Remarking['said']> {
  return useMemo(() => {
    const byPath = new Map<string, PullThread[]>()
    for (const entry of entries ?? []) if (entry.kind === 'thread') byPath.set(entry.path, [...byPath.get(entry.path) ?? [], entry])
    return (path, line) => {
      const here = byPath.get(path)?.filter((thread) => thread.side === sideOf(line) && thread.line === (line.after ?? line.before))
      return here?.length ? (
        <div className="sticky left-0 flex w-[100cqw] flex-col gap-2 border-y border-line bg-canvas p-2 font-sans">
          {here.map((thread) => <Thread key={thread.id} thread={thread} refOf={refOf} />)}
        </div>
      ) : null
    }
  }, [entries, refOf])
}

/** Every changed file, folded or not, with what was said on its lines and what the reader writes. */
export function PullFiles({ pull, files, open, onToggle, remarking }: {
  pull: PullRequestDetailDto
  files: PullRequestFilesDto
  open: ReadonlySet<string>
  onToggle: (path: string) => void
  remarking: Remarking
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2.5 px-2 pb-6 md:px-6 phone:gap-0 phone:px-0">
      {files.files.map((file) => (
        <File key={file.path} file={file} url={pull.url} open={open.has(file.path)} onToggle={onToggle} remarking={remarking} />
      ))}
      {files.truncated ? <Banner tone="caution">{t('pulls.files.truncated', { count: files.files.length })} <GitHubLink url={`${pull.url}/files`} /></Banner> : null}
    </div>
  )
}

function GitHubLink({ url }: { url: string }) {
  const t = useTranslate()
  return <a href={url} target="_blank" rel="noreferrer" className="font-medium underline">{t('pulls.github')}</a>
}

const File = memo(function File({ file, url, open, onToggle, remarking }: {
  file: PullRequestFileDto
  url: string
  open: boolean
  onToggle: (path: string) => void
  remarking: Remarking
}) {
  const t = useTranslate()
  const kind = CHANGE_KINDS[file.kind]
  const { dir, name } = splitPath(file.path)
  const hunks = useMemo(() => (open ? hunksOf(file) : []), [file, open])
  const phone = usePhoneLayout()
  const section = useRef<HTMLElement>(null)
  // Folded from the middle of its lines, a file stays where the finger is rather than leave another one there.
  const fold = () => {
    onToggle(file.path)
    if (open) requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'nearest' }))
  }
  return (
    <section ref={section} data-pull-file={file.path} className="scroll-mt-2 overflow-hidden rounded-md border border-line bg-canvas phone:scroll-mt-0 phone:overflow-visible phone:rounded-none phone:border-x-0 phone:border-b-0 phone:last:border-b">
      {phone ? (
        <button type="button" aria-expanded={open} onClick={fold} className="surface sticky top-0 z-5 flex min-h-14 w-full items-center gap-3 px-4 py-1.5 text-left">
          <ChangedFileLine file={file} />
          <ChevronRight aria-hidden size={16} className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')} />
        </button>
      ) : <button type="button" aria-expanded={open} onClick={() => onToggle(file.path)}
        className={cx('surface flex min-h-11 w-full items-center gap-2 px-2.5 text-left font-mono text-xs hover:bg-surface-high md:min-h-9', open && 'border-b border-line')}>
        <ChevronRight size={13} className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')} />
        <span className={cx('w-3 shrink-0 text-center text-[0.625rem] font-semibold', kind.tone)} title={t(kind.label)} aria-label={t(kind.label)}>{kind.letter}</span>
        <span className="min-w-0 flex-1 truncate" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
          <span className="text-ink-faint">{dir}</span><span>{name}</span>
        </span>
        {file.added ? <span className="shrink-0 text-positive">+{file.added}</span> : null}
        {file.removed ? <span className="shrink-0 text-critical">-{file.removed}</span> : null}
      </button>}
      {!open ? null : hunks.length > 0
        ? hunks.map((hunk, index) => <RemarkableLines key={index} path={file.path} lines={hunk.lines} remarking={remarking} divided={index > 0} />)
        : <p className="px-3 py-2 text-xs text-ink-faint phone:type-14 phone:px-4 phone:py-3">{t(file.kind === 'renamed' && !file.added && !file.removed ? 'pulls.file.renamed' : 'pulls.file.noDiff')} <GitHubLink url={`${url}/files`} /></p>}
    </section>
  )
})
