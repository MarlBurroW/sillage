import { Maximize2 } from 'lucide-react'
import { lazy, Suspense, useMemo, useState, type MouseEvent } from 'react'
import { diffPreview, type DiffHunk } from '../../lib/diff'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { DiffHunks } from '../DiffHunks'
import { ClampedBlock } from '../ui'

const DiffSheet = lazy(() => import('../phone/DiffSheet').then((module) => ({ default: module.DiffSheet })))

/** What a call shows of a change before its reader asks for all of it. */
const PREVIEW_LINES = 12

/**
 * What an edit changed in one file, line by line. In a box of its own on a large screen. On a phone,
 * the first lines that changed: a tap anywhere on them opens the whole of it in a sheet, where there
 * is room to read code.
 */
export function EditDiff({ path, hunks }: { path: string; hunks: DiffHunk[] }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const preview = useMemo(() => phone ? diffPreview(hunks, PREVIEW_LINES) : null, [hunks, phone])
  const [open, setOpen] = useState(false)

  if (!preview) {
    // The box scrolls both ways: a bar of the hunk's own would sit under its last line.
    return <ClampedBlock max="20rem" title={path} className="rounded-md border border-line bg-sunken *:min-w-fit *:overflow-visible!">
      <DiffHunks hunks={hunks} path={path} />
    </ClampedBlock>
  }

  const show = (event: MouseEvent) => {
    // Lifting the finger after selecting a word of it is no tap.
    if (event.defaultPrevented || !window.getSelection()?.isCollapsed) return
    setOpen(true)
  }
  return <>
    <div className="sg-code-ground relative overflow-hidden rounded-xl bg-sunken py-2 type-12 leading-[1.6] active:brightness-95" onClick={show}>
      <DiffHunks hunks={preview.hunks} path={path} wrap />
      {preview.rest > 0 ? (
        <button type="button" data-diff-open className="flex min-h-9 w-full items-center gap-1.5 px-3 pt-1.5 text-left type-13 text-ink-faint">
          <Maximize2 size={13} className="shrink-0 roomy:size-3.5" />
          {t(preview.rest > 1 ? 'tool.diff.more.other' : 'tool.diff.more.one', { count: preview.rest })}
        </button>
      ) : (
        // All of it is here: the sheet only adds room, and the way to the file.
        <button type="button" data-diff-open aria-label={t('tool.diff.open')} className="absolute top-0 right-0 grid size-11 place-items-center text-ink-faint">
          <span className="grid size-6 place-items-center rounded-md bg-sunken/85"><Maximize2 size={13} className="roomy:size-3.5" /></span>
        </button>
      )}
    </div>
    {open ? <Suspense><DiffSheet path={path} hunks={hunks} onClose={() => setOpen(false)} /></Suspense> : null}
  </>
}
