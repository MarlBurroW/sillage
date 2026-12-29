import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { useCopy } from '../../lib/clipboard'
import { lineTarget, type RevealTarget } from '../../lib/editor-reveal'
import { splitLines, useCurrentFileText, useMessageTurn, useTurnFileText } from '../../lib/file-excerpt'
import { useTranslate } from '../../lib/i18n'
import { decodeScope, type WorkspaceScope } from '../../lib/workspace-scope'
import { cx } from '../ui/cx'
import { Hint } from '../ui/InfoHint'
import { ToolbarButton } from './CodeBlock'
import { ExcerptLines, excerptHeight } from './ExcerptLines'

/** Long ranges fold here; the reader unfolds the rest in place. */
const FOLDED_LINES = 40

/**
 * Lines of a file shown in the thread because a message cited their range on a line of its own.
 * Read from the turn's end-of-turn capture when there is one, so the agent's line numbers keep
 * meaning what they meant even after later edits; the current file is compared to say so, and is
 * the fallback (still running turn, no git repository, path outside the capture).
 */
export function CodeExcerpt({ scope, path, spec, onOpen }: {
  scope: WorkspaceScope | null
  path: string
  spec: string
  onOpen: (path: string, target: RevealTarget) => void
}) {
  const t = useTranslate()
  const [unfolded, setUnfolded] = useState(false)
  const { state: copyState, copy } = useCopy()
  const turn = useMessageTurn()
  const conversationId = scope && decodeScope(scope).kind === 'conversation' ? scope : null
  const target = lineTarget(spec)

  const wantCapture = turn?.status === 'ready' && turn.key !== null && conversationId !== null
  const captured = useTurnFileText(conversationId, turn?.key ?? null, path, wantCapture)
  const current = useCurrentFileText(scope, path)
  // Wait for the capture when it may exist rather than flash the current file first.
  const awaitingCapture = wantCapture && captured.isPending
  const source = captured.data ?? (captured.isError || !awaitingCapture ? current.data : undefined)
  const fromCapture = captured.data !== undefined

  const start = target?.line ?? 1
  const end = target?.endLine ?? start
  const lines = source === undefined ? null : splitLines(source)
  const range = lines && start <= lines.length ? lines.slice(start - 1, Math.min(end, lines.length)) : null
  const shown = range && !unfolded ? range.slice(0, FOLDED_LINES) : range
  const hidden = range && shown ? range.length - shown.length : 0

  // Compare only the cited lines: edits elsewhere in the file do not make this excerpt stale.
  const currentRange = current.data === undefined ? null : splitLines(current.data).slice(start - 1, end).join('\n')
  const modified = fromCapture && range !== null && (current.isError || (currentRange !== null && currentRange !== range.join('\n')))
  // Said only inside a thread turn: a file preview obviously shows the file as it is.
  const live = !fromCapture && turn !== null && turn.status !== 'pending'
  const failed = range === null && (source !== undefined || (current.isError && !awaitingCapture))

  const state = modified
    ? { label: t('code.excerpt.modified'), hint: t('code.excerpt.modifiedHint') }
    : live ? { label: t('code.excerpt.live'), hint: t('code.excerpt.liveHint') } : null

  return (
    <div className="overflow-hidden rounded-md border border-line bg-sunken" data-code-excerpt="">
      <div className="flex min-h-8 items-center gap-2 border-b border-line px-2">
        <button
          type="button"
          onClick={() => target && onOpen(path, target)}
          className="min-w-0 flex-1 truncate text-left font-mono text-[0.6875rem] text-ink-soft hover:text-ink hover:underline"
          dir="rtl"
          title={t('code.ref.open')}
        >
          {/* Cut from the left so the file name and range stay visible. */}
          <bdi>{`${path}:${spec}`}</bdi>
        </button>
        {state ? (
          <Hint label={state.label} content={state.hint}>
            <button type="button" className="shrink-0 text-[0.6875rem] text-ink-faint underline decoration-dotted underline-offset-2 hover:text-ink">
              {state.label}
            </button>
          </Hint>
        ) : null}
        {range ? (
          <ToolbarButton label={copyState === 'failed' ? t('code.copy.failed') : t('code.copy')} onClick={() => copy(range.join('\n'))}>
            {copyState === 'copied' ? <Check size={13} className="text-positive roomy:size-3.5" /> : <Copy size={13} className={cx('roomy:size-3.5', copyState === 'failed' && 'text-critical')} />}
          </ToolbarButton>
        ) : null}
      </div>
      {shown ? (
        <ExcerptLines path={path} lines={shown} first={start} />
      ) : failed ? (
        <p className="px-3 py-2 text-xs text-ink-faint">{t('code.ref.unavailable')}</p>
      ) : (
        <div style={{ height: excerptHeight(Math.min(end - start + 1, 6)) }} />
      )}
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setUnfolded(true)}
          className="min-h-8 w-full border-t border-line px-3 text-left text-[0.6875rem] text-ink-faint hover:bg-surface-high hover:text-ink"
        >
          {t(hidden === 1 ? 'code.excerpt.more.one' : 'code.excerpt.more.many', { count: hidden })}
        </button>
      ) : null}
    </div>
  )
}
