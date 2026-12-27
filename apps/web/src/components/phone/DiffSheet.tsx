import { FileText, WrapText } from 'lucide-react'
import { useContext, useMemo, useState, type ReactNode } from 'react'
import type { DiffHunk } from '../../lib/diff'
import { useOpenPanelFile } from '../../lib/editor-focus'
import { FileLinkContext, useKnownFiles } from '../../lib/file-links'
import { useTranslate } from '../../lib/i18n'
import { DiffHunks } from '../DiffHunks'
import { Button, IconButton } from '../ui'
import * as Sheet from '../ui/Sheet'

/** The whole of a change to one file, at the height of the screen. */
export function DiffSheet({ path, hunks, onClose, note, footer, citable }: {
  path: string
  hunks: DiffHunk[]
  onClose: () => void
  /** Under the lines, or in their place: still reading, nothing to show, cut short. */
  note?: ReactNode
  /** What else can be done with the file, `null` for nothing. Without it, opening it where the conversation may. */
  footer?: ReactNode
  /** Its lines can be quoted in the message. */
  citable?: boolean
}) {
  const t = useTranslate()
  const [wrap, setWrap] = useState(true)
  const scope = useContext(FileLinkContext)
  const known = useKnownFiles(useMemo(() => new Set([path]), [path])).has(path)
  const openFile = useOpenPanelFile()
  const name = path.split('/').pop() || path
  const counts = useMemo(() => {
    const lines = hunks.flatMap((hunk) => hunk.lines)
    return { added: lines.filter((line) => line.kind === 'added').length, removed: lines.filter((line) => line.kind === 'removed').length }
  }, [hunks])

  return <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
    <Sheet.Content size="full" dirty={false} aria-describedby={undefined}>
      <Sheet.Header title={name} detail={<span role="img" aria-label={t('tool.edit.counts', counts)} className="tabular-nums">
        <span className="text-positive">+{counts.added}</span> <span className="text-critical">−{counts.removed}</span>
        {path === name ? null : <span className="ml-2 text-ink-faint">{path.slice(0, -name.length - 1)}</span>}
      </span>}>
        <IconButton label={t(wrap ? 'code.wrap.disable' : 'code.wrap.enable')} aria-pressed={wrap} onClick={() => setWrap(!wrap)} className={wrap ? 'text-accent' : undefined}>
          <WrapText size={18} />
        </IconButton>
      </Sheet.Header>
      {/* The sheet's own margin would only narrow the code. */}
      <Sheet.Body className="px-0! pb-3 type-12 leading-[1.6]">
        <DiffHunks hunks={hunks} path={path} wrap={wrap} citable={citable} />
        {note}
      </Sheet.Body>
      {/* Only a file that is still there, and that this conversation may open. */}
      {footer ? <Sheet.Footer>{footer}</Sheet.Footer> : footer === undefined && scope && known ? <Sheet.Footer>
        <Button variant="secondary" className="w-full" onClick={() => { onClose(); openFile(scope, path) }}>
          <FileText size={16} />{t('mockup.open')}
        </Button>
      </Sheet.Footer> : null}
    </Sheet.Content>
  </Sheet.Root>
}
