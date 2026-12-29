import { TooltipButton } from '../ui/Tooltip'
import { Check, Copy, Download, MoreHorizontal, WrapText } from 'lucide-react'
import { memo, useState, type ReactNode } from 'react'
import { useCopy } from '../../lib/clipboard'
import { downloadText } from '../../lib/download'
import { translate, useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { ContextMenu, ContextMenuItem, Menu, MenuItem, cx, useFinePointer } from '../ui'
import { HighlightedCode } from './HighlightedCode'

/**
 * Download extensions by language. Language IDs differ from extensions, such as python to py; list
 * only differences and otherwise use the language name.
 */
const EXTENSIONS: Record<string, string> = {
  typescript: 'ts',
  javascript: 'js',
  python: 'py',
  markdown: 'md',
  bash: 'sh',
  shell: 'sh',
  rust: 'rs',
  ruby: 'rb',
  kotlin: 'kt',
  yaml: 'yml',
  plaintext: 'txt',
  dockerfile: 'Dockerfile',
}

function filenameFor(language: string): string {
  if (!language) return translate('code.filename.default')
  const extension = EXTENSIONS[language] ?? language
  return extension === 'Dockerfile' ? 'Dockerfile' : translate('code.filename', { extension })
}

export function ToolbarButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string
  active?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <TooltipButton
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx(
        'flex size-6 shrink-0 items-center justify-center rounded transition-colors pointer-coarse:h-10 pointer-coarse:w-11',
        active ? 'bg-accent-wash text-ink' : 'text-ink-faint hover:bg-surface-high hover:text-ink',
      )}
    >
      {children}
    </TooltipButton>
  )
}

/**
 * Code block with highlighting, wrapping, copy, and download. Wrapping is per block: long shell
 * commands benefit while aligned data tables prefer horizontal scrolling.
 */
export const CodeBlock = memo(function CodeBlock({ language, code }: { language: string; code: string }) {
  const [wrap, setWrap] = useState(false)
  const { state, copy } = useCopy()
  const t = useTranslate()
  const fine = useFinePointer()
  const phone = usePhoneLayout()
  const wrapLabel = wrap ? t('code.wrap.disable') : t('code.wrap.enable')
  const toggleWrap = () => setWrap((value) => !value)
  const download = () => downloadText(filenameFor(language), code, 'text/plain')

  const copyLabel = state === 'failed' ? t('code.copy.failed') : t('code.copy')

  // The code alone, as wide as the thread. Copying keeps a corner of it; the rest is what a held
  // finger asks of the block.
  if (phone) {
    return (
      <ContextMenu
        trigger={
          <div className="sg-code-ground relative overflow-hidden rounded-xl bg-sunken">
            <HighlightedCode code={code} language={language} wrap={wrap} className="px-3.5 py-3 font-mono type-13 leading-[1.7]" />
            <button type="button" aria-label={copyLabel} onClick={() => copy(code)} className="sg-code-copy absolute top-0 right-0 grid size-11 place-items-center text-ink-faint">
              {state === 'copied' ? <Check size={15} className="text-positive" /> : <Copy size={15} className={state === 'failed' ? 'text-critical' : undefined} />}
            </button>
          </div>
        }
      >
        <ContextMenuItem icon={<Copy size={16} />} onSelect={() => copy(code)}>{t('code.copy')}</ContextMenuItem>
        <ContextMenuItem icon={<WrapText size={16} />} onSelect={toggleWrap}>{wrapLabel}</ContextMenuItem>
        <ContextMenuItem icon={<Download size={16} />} onSelect={download}>{t('code.download')}</ContextMenuItem>
      </ContextMenu>
    )
  }

  return (
    <div className="overflow-hidden rounded-md border border-line bg-sunken">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1 pointer-coarse:gap-0 pointer-coarse:py-0 pointer-coarse:pr-0">
        <span className="min-w-0 flex-1 truncate font-mono text-[0.6875rem] text-ink-faint">
          {language || t('code.language.plain')}
        </span>

        {fine ? (
          <>
            <ToolbarButton label={wrapLabel} active={wrap} onClick={toggleWrap}>
              <WrapText size={13} className="roomy:size-3.5" />
            </ToolbarButton>
            <ToolbarButton label={t('code.download')} onClick={download}>
              <Download size={13} className="roomy:size-3.5" />
            </ToolbarButton>
          </>
        ) : (
          // Three buttons side by side are too narrow for a fingertip: Copy keeps its place.
          <Menu trigger={<button type="button" aria-label={t('code.more')} className="flex h-10 w-11 shrink-0 items-center justify-center text-ink-faint hover:text-ink"><MoreHorizontal size={16} /></button>}>
            <MenuItem icon={<WrapText size={14} />} onSelect={toggleWrap}>{wrapLabel}</MenuItem>
            <MenuItem icon={<Download size={14} />} onSelect={download}>{t('code.download')}</MenuItem>
          </Menu>
        )}
        <ToolbarButton
          label={copyLabel}
          onClick={() => copy(code)}
        >
          {state === 'copied' ? (
            <Check size={13} className="text-positive roomy:size-3.5" />
          ) : (
            <Copy size={13} className={cx('roomy:size-3.5', state === 'failed' && 'text-critical')} />
          )}
        </ToolbarButton>
      </div>

      <HighlightedCode
        code={code}
        language={language}
        wrap={wrap}
        className="p-3 font-mono text-[0.8125rem] leading-relaxed"
      />
    </div>
  )
})
