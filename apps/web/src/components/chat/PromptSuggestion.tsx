import { Lightbulb, X } from 'lucide-react'
import { useState } from 'react'
import { prefillComposer } from '../../lib/composer-ref'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { IconButton, Tooltip } from '../ui'

/**
 * Predicted next message below the thread above input. Tapping creates a draft, never sends. Fold
 * resets clear suggestions on the next turn; dismiss only hides this one sooner, not future
 * suggestions.
 */
export function PromptSuggestion({ text, disabled }: { text: string; disabled: boolean }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [dismissed, setDismissed] = useState<string | null>(null)

  if (dismissed === text) return null

  if (!phone) return (
    <div data-prompt-suggestion="" className="thread-hint">
      <Lightbulb size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
      <Tooltip label={t('suggestion.use')}>
        <button type="button" disabled={disabled} onClick={() => prefillComposer(text)} className="min-w-0 flex-1 rounded-xs text-left hover:text-ink disabled:pointer-events-none disabled:opacity-60 roomy:disabled:opacity-45">
          <span className="block text-xs text-ink-faint">{t('suggestion.label')}</span>
          <span className="line-clamp-3 break-words whitespace-pre-wrap">{text}</span>
        </button>
      </Tooltip>
      <IconButton size="sm" label={t('suggestion.dismiss')} onClick={() => setDismissed(text)}><X size={14} /></IconButton>
    </div>
  )

  return (
    <div className="flex items-start gap-2 rounded-lg border border-dashed border-line bg-surface/40 px-3 py-2">
      <Lightbulb size={14} className="mt-1 shrink-0 text-accent" />
      <button
        type="button"
        disabled={disabled}
        onClick={() => prefillComposer(text)}
        title={t('suggestion.use')}
        className="min-w-0 flex-1 text-left text-sm text-ink-soft hover:text-ink disabled:pointer-events-none disabled:opacity-60 roomy:disabled:opacity-45"
      >
        <span className="block text-[0.6875rem] text-ink-faint">{t('suggestion.label')}</span>
        <span className="line-clamp-3 whitespace-pre-wrap break-words">{text}</span>
      </button>
      <IconButton label={t('suggestion.dismiss')} onClick={() => setDismissed(text)}>
        <X size={14} />
      </IconButton>
    </div>
  )
}
