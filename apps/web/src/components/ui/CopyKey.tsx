import { Check, Copy, X } from 'lucide-react'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { IconButton } from './Button'

/**
 * The key at the end of a line that copies something of it, on larger screens. It says in its own
 * place that it did, or could not: the line keeps its width.
 */
export function CopyKey({ text, label, copied, failed, className, ...data }: {
  /** What is copied; a function where it must first be asked for, a secret the server keeps. */
  text: string | ((copy: (text: string) => void) => void)
  /** What it copies: its name as long as nothing happened. */
  label: string
  /** Other words than « Copied » and « Failed », where there is more to say. */
  copied?: string
  failed?: string
  className?: string
} & Record<`data-${string}`, string | undefined>) {
  const t = useTranslate()
  const { state, copy } = useCopy()
  const said = state === 'idle' ? null : state === 'copied' ? copied ?? t('common.copied') : failed ?? t('common.failed')
  return (
    <>
      <IconButton {...data} type="button" size="sm" label={said ?? label} className={className} onClick={() => (typeof text === 'string' ? copy(text) : text(copy))}>
        {state === 'copied' ? <Check size={16} className="text-positive" /> : state === 'failed' ? <X size={16} className="text-critical" /> : <Copy size={16} />}
      </IconButton>
      {/* Beside the key: what is inside a button is only read as its name. */}
      {said ? <span role="status" className="sr-only">{said}</span> : null}
    </>
  )
}
