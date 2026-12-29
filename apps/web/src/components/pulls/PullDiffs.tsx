import type { PullRequestDetailDto, PullRequestFileDto, PullRequestFilesDto } from '@sillage/protocol'
import { ChevronsDownUp, ChevronsUpDown, ChevronRight } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { hunksOf } from '../../lib/pull-request-inbox'
import type { PullThread } from '../../lib/pull-request-comment'
import { useRovingFocus, useRovingIn } from '../../lib/roving-focus'
import { useScrollMemory } from '../../lib/scroll-memory'
import { CHANGE_KINDS, splitPath } from '../panel/git/change-kind'
import { digitsOf, RemarkLines } from '../RemarkLines'
import type { Remarking } from '../RemarkableLines'
import { Count, IconButton, Tooltip, cx } from '../ui'
import { remarkCounts, RemarkCount } from './PullTalk'

/** Where the discussion or a guide sends: a file, or one line of it. */
export interface DiffTarget { path: string; line?: Pick<PullThread, 'line' | 'side'> }

/** A file is the one being read once its head has come to the top, or nearly. */
const READING_PX = 40

/**
 * Every changed file in one scroll, the list of them at its left: one reads down the whole change, and
 * the list follows. Narrower, the list stands above and keeps to its share of the page.
 */
export function PullDiffs({ id, labelledBy, memory, pull, files, open, onToggle, onFoldAll, remarking, target, onReached }: {
  id: string
  labelledBy?: string
  memory: string
  pull: PullRequestDetailDto
  files: PullRequestFilesDto
  open: ReadonlySet<string>
  onToggle: (path: string) => void
  onFoldAll: (fold: boolean) => void
  remarking: Remarking
  target: DiffTarget | null
  onReached: () => void
}) {
  const t = useTranslate()
  const pane = useRef<HTMLDivElement>(null)
  const [reading, setReading] = useState<string | undefined>(files.files[0]?.path)
  const counts = useMemo(() => remarkCounts(pull, remarking.remarks), [pull, remarking.remarks])
  const names = useMemo(() => {
    const seen = new Map<string, number>()
    for (const { path } of files.files) { const { name } = splitPath(path); seen.set(name, (seen.get(name) ?? 0) + 1) }
    return seen
  }, [files])
  const list = useRovingFocus<HTMLUListElement>()
  // One stop for the whole change: ↑ ↓ from line to line, through the heads of the files.
  useRovingIn(pane, { rows: '.remark-line[role=button]', others: true })
  useScrollMemory(pane, memory)
  const folded = files.files.every((file) => !open.has(file.path))

  const sectionOf = (path: string) => pane.current?.querySelector<HTMLElement>(`[data-pull-file="${CSS.escape(path)}"]`)
  const show = ({ path, line }: DiffTarget) => {
    const section = sectionOf(path)
    if (!section || !pane.current) return
    pane.current.scrollTop = section.offsetTop
    setReading(path)
    const place = line?.line ? section.querySelector<HTMLElement>(line.side === 'old' ? `[data-line-before="${line.line}"]` : `[data-line="${line.line}"]`) : null
    if (place) {
      place.scrollIntoView({ block: 'center', inline: 'nearest' })
      giveFocus(place)
    }
  }
  const latest = useRef(show)
  latest.current = show
  // The file asked for is unfolded in the same render: it is there to scroll to.
  useEffect(() => {
    if (!target) return
    latest.current(target)
    onReached()
  }, [target, onReached])

  const follow = () => {
    const node = pane.current
    if (!node) return
    const sections = [...node.querySelectorAll<HTMLElement>('[data-pull-file]')]
    const end = node.scrollTop + node.clientHeight >= node.scrollHeight - 2 && node.scrollTop > 0
    // At the very end, a short last file never comes to the top.
    if (end && sections.some((section) => section.dataset.pullFile === reading && section.offsetTop > node.scrollTop)) return
    const at = sections.findLast((section) => section.offsetTop <= node.scrollTop + READING_PX)
    if (at) setReading(at.dataset.pullFile)
  }

  return (
    <div id={id} role="tabpanel" aria-labelledby={labelledBy} className="@container/pull-files flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 grid-cols-[15.5rem_minmax(0,1fr)] @max-[47.5rem]/pull-files:grid-cols-1 @max-[47.5rem]/pull-files:grid-rows-[auto_minmax(0,1fr)]">
        <nav aria-label={t('pulls.files')} className="flex min-h-0 min-w-0 flex-col border-r border-line @max-[47.5rem]/pull-files:max-h-[40cqh] @max-[47.5rem]/pull-files:border-r-0 @max-[47.5rem]/pull-files:border-b">
          <div className="flex h-9 shrink-0 items-center gap-2 pr-3 pl-4 text-xs font-medium text-ink-soft">
            {t('pulls.files')}<Count>{files.files.length}</Count><span className="flex-1" />
            <IconButton size="sm" label={t(folded ? 'pulls.files.unfoldAll' : 'pulls.files.foldAll')} onClick={() => onFoldAll(!folded)}>{folded ? <ChevronsUpDown size={16} /> : <ChevronsDownUp size={16} />}</IconButton>
          </div>
          <ul ref={list} className="scroll-y min-h-0 flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]">
            {files.files.map((file) => {
              const kind = CHANGE_KINDS[file.kind]
              const { dir, name } = splitPath(file.path)
              return (
                <li key={file.path}>
                  <Tooltip label={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path} side="right">
                    <button type="button" aria-current={file.path === reading ? 'true' : undefined} onClick={() => show({ path: file.path })}
                      className={cx('flex h-8 w-full items-center gap-2 border-l-2 pr-4 pl-3.5 text-left text-xs outline-offset-[-2px] pointer-coarse:h-11',
                        file.path === reading ? 'border-accent bg-accent-wash/55 text-ink' : 'border-transparent text-ink-soft hover:bg-surface-high')}>
                      <span aria-label={t(kind.label)} className={cx('w-2.5 shrink-0 text-center font-mono text-11 font-medium', kind.tone)}>{kind.letter}</span>
                      <span className="min-w-0 flex-1 truncate">{name}{(names.get(name) ?? 0) > 1 && dir ? <span className="ml-1.5 text-ink-faint">{dir.split('/').at(-2)}</span> : null}</span>
                      <RemarkCount count={counts.get(file.path)} />
                      <Changed file={file} />
                    </button>
                  </Tooltip>
                </li>
              )
            })}
          </ul>
        </nav>
        <div ref={pane} onScroll={follow} aria-label={t('pulls.files')} role="group" className="@container relative min-w-0 overflow-auto [scrollbar-width:thin]">
          {files.files.map((file) => <Section key={file.path} file={file} url={pull.url} open={open.has(file.path)} onToggle={onToggle} remarking={remarking} />)}
        </div>
      </div>
    </div>
  )
}

function Changed({ file }: { file: PullRequestFileDto }) {
  return <>
    {file.added ? <span className="shrink-0 text-positive tabular-nums">+{file.added}</span> : null}
    {file.removed ? <span className="shrink-0 text-critical tabular-nums">−{file.removed}</span> : null}
  </>
}

const Section = memo(function Section({ file, url, open, onToggle, remarking }: {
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
  const section = useRef<HTMLElement>(null)
  // Folded from the middle of its lines, a file stays under the pointer rather than leave another one there.
  const fold = () => {
    onToggle(file.path)
    if (open) requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }
  return (
    <section ref={section} data-pull-file={file.path} style={{ '--remark-digits': digitsOf(hunks.flatMap((hunk) => hunk.lines)) } as CSSProperties} className="group/file w-max min-w-full border-b border-line">
      <button type="button" aria-expanded={open} onClick={fold}
        className="surface sticky top-0 left-0 z-1 flex h-9 w-[100cqw] items-center gap-2 border-b border-line pr-3 pl-4 text-left text-xs text-ink outline-offset-[-2px] hover:bg-surface-high group-has-[[aria-expanded=false]:first-child]/file:border-b-0 pointer-coarse:h-11">
        <ChevronRight size={14} aria-hidden="true" className={cx('mr-1 shrink-0 text-ink-faint transition-transform', open && 'rotate-90')} />
        <span title={t(kind.label)} aria-label={t(kind.label)} className={cx('shrink-0 font-mono text-11 font-medium', kind.tone)}>{kind.letter}</span>
        <span className="shrink-0">{name}</span>
        <span className="min-w-0 flex-1 truncate text-ink-faint" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>{dir.replace(/\/$/, '')}</span>
        <Changed file={file} />
      </button>
      {!open ? null : hunks.length > 0
        ? hunks.map((hunk, index) => <RemarkLines key={index} within path={file.path} lines={hunk.lines} remarking={remarking} />)
        : <p className="sticky left-0 w-[100cqw] px-4 py-3 text-xs text-ink-faint">{t(file.kind === 'renamed' && !file.added && !file.removed ? 'pulls.file.renamed' : 'pulls.file.noDiff')} <a href={`${url}/files`} target="_blank" rel="noreferrer" className="rounded-xs text-accent hover:underline">{t('pulls.github')}</a></p>}
    </section>
  )
})
