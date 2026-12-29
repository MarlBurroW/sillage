import { FilePen, Loader } from 'lucide-react'
import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { DiffFile } from '../../../lib/diff'
import { useTranslate } from '../../../lib/i18n'
import { useRovingIn } from '../../../lib/roving-focus'
import { useScrollMemory } from '../../../lib/scroll-memory'
import { DiffHunks } from '../../DiffHunks'
import { ShowOnDiskButton } from '../../NativeFiles'
import { IconButton, cx } from '../../ui'
import { Changed } from '../ToolLine'
import { CHANGE_KINDS, splitPath } from './change-kind'
import { heightOf, type DiffScrolling, type ScrolledFile } from './use-diff-scroll'
import './desk-git.css'

/**
 * Every changed file in one scroll, each under its own head: one reads down the whole change. Lines
 * are read, and drawn, as their file comes near: a change of three hundred files opens as fast as
 * one of three.
 */
export function DiffScroll({ files, label, scrolling, memory, scope, onOpenFile, before, children }: {
  files: ScrolledFile[]
  label: string
  scrolling: DiffScrolling
  /** Where it was left is where it is found again. */
  memory?: string
  /** The folder the files are in, to show them there. Absent for what is no longer on disk. */
  scope?: string
  onOpenFile?: (path: string) => void
  /** Scrolls away with the first file: what the change is about. */
  before?: ReactNode
  /** The lines of one of them (`DiffBody`). The same function from one render to the next: a long change is not drawn again at each letter of its message. */
  children: (file: ScrolledFile) => ReactNode
}) {
  const { pane, follow } = scrolling
  useScrollMemory(pane, memory, 'always')
  // The numbers one picks lines with are one stop, ↑ ↓ from line to line and through the heads.
  useRovingIn(pane, { rows: '.diff-lines tr:has(button)', others: true })
  return (
    <div ref={pane} onScroll={follow} role="group" aria-label={label} tabIndex={0} data-selectable className="diff-scroll">
      <div className="diff-scroll-in">
        {before}
        {files.map((file) => <Section key={file.id} file={file} root={pane} scope={scope} onOpenFile={onOpenFile}>{children}</Section>)}
      </div>
    </div>
  )
}

const Section = memo(function Section({ file, root, scope, onOpenFile, children }: {
  file: ScrolledFile
  root: RefObject<HTMLElement | null>
  scope?: string
  onOpenFile?: (path: string) => void
  children: (file: ScrolledFile) => ReactNode
}) {
  const t = useTranslate()
  const section = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const node = section.current
    if (!node || near) return
    const watch = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setNear(true) }, { root: root.current, rootMargin: '100% 0px' })
    watch.observe(node)
    return () => watch.disconnect()
  }, [near, root])
  const kind = CHANGE_KINDS[file.kind]
  const { dir, name } = splitPath(file.path)
  const onDisk = file.kind !== 'deleted'
  return (
    <section ref={section} data-diff-file={file.id} aria-label={file.path} className="diff-file">
      <header className="diff-file-head">
        <span className={cx('tool-letter', kind.tone)} title={t(kind.label)} aria-label={t(kind.label)}>{kind.letter}</span>
        <span className="max-w-[60%] shrink-0 truncate" title={file.path}>{name}</span>
        <span className="min-w-0 flex-1 truncate text-ink-faint" title={file.oldPath ?? file.path}>
          {dir.replace(/\/$/, '')}{file.oldPath ? `${dir ? ' · ' : ''}${t('git.changes.renamedFrom', { path: file.oldPath })}` : null}
        </span>
        <Changed added={file.added ?? 0} removed={file.removed ?? 0} />
        {onDisk && scope ? <ShowOnDiskButton path={file.path} scope={scope} /> : null}
        {onDisk && onOpenFile ? <IconButton size="sm" label={t('git.changes.open')} onClick={() => onOpenFile(file.path)}><FilePen size={16} /></IconButton> : null}
      </header>
      {near ? children(file) : <div aria-hidden="true" style={{ height: heightOf(file) }} />}
    </section>
  )
})

/** The lines of a file, or why there are none. */
export function DiffBody({ path, loading, error, file, truncated, height }: {
  path: string
  loading: boolean
  error: Error | null
  file: DiffFile | null
  truncated?: boolean
  /** Held while they are read: what is under them does not jump. */
  height?: number
}) {
  const t = useTranslate()
  if (loading) return <div style={{ minHeight: height }}><p role="status" className="tool-say diff-say"><Loader size={14} className="motion-safe:animate-spin" />{t('git.changes.diffLoading')}</p></div>
  if (error) return <p role="alert" className="tool-say diff-say text-critical">{error.message || t('changes.diff.error')}</p>
  return (
    <>
      {file && file.hunks.length > 0 ? <DiffHunks hunks={file.hunks} path={path} citable />
        : <p className="tool-say diff-say">{t(file?.status === 'binary' ? 'changes.file.binary' : 'git.changes.diffEmpty')}</p>}
      {truncated ? <p className="tool-say diff-say text-caution">{t('changes.diff.truncated')}</p> : null}
    </>
  )
}
