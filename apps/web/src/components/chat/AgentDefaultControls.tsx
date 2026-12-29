import { Bookmark, BookmarkCheck, Check, X } from 'lucide-react'
import type { AgentConfig } from '@sillage/protocol'
import { useAgentDefault, useAgentDefaultOffer } from '../../lib/agent-defaults'
import { agentLabel } from '../../lib/agent-identities'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, Hint, IconButton, InfoHint, cx } from '../ui'
import { TooltipButton } from '../ui/Tooltip'
import { ThreadStrip } from './StepLine'

/**
 * Settings panel footer: saves what the composer shows as the CLI's account defaults, or says
 * they already are. Always at hand so a seasoned user changes defaults without leaving the thread.
 */
export function SaveAgentDefault({ config, projectId, disabled }: { config: AgentConfig; projectId?: string | null; disabled?: boolean }) {
  const t = useTranslate()
  const state = useAgentDefault(config, projectId)
  const phone = usePhoneLayout()
  const label = agentLabel(config.agent)
  // The line keeps its place until it knows what to say: the panel stands on its foot, and all of it would move.
  if (!state.ready) return phone ? <span /> : <span className="set-opt" aria-hidden="true" />
  const details = (
    <>
      {t('composer.defaults.scope', { label })}
      {state.projectOverride ? <> {t('composer.defaults.projectOverride', { label })}</> : null}
    </>
  )
  if (!phone) return (
    <Hint label={t('composer.defaults.current', { label })} content={details}>
      {/* The same button before and after: pressed, it keeps the focus. */}
      <button type="button" disabled={disabled} aria-disabled={state.isDefault || state.saving || undefined} onClick={state.isDefault || state.saving ? undefined : state.save} className="set-opt">
        <span className="set-icon">{state.isDefault ? <Check size={16} className="text-accent" /> : <Bookmark size={16} />}</span>
        <span className={cx('set-name', state.failed && !state.isDefault && 'text-critical')}>{t(state.isDefault ? 'composer.defaults.current' : state.failed ? 'composer.defaults.failed' : 'composer.defaults.save', { label })}</span>
      </button>
    </Hint>
  )
  if (state.isDefault) {
    return (
      <Hint label={t('composer.defaults.current', { label })} content={details}>
        <button type="button" className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-md px-1 text-xs text-ink-faint focus-visible:outline-2 focus-visible:outline-accent">
          <Check size={13} className="shrink-0 text-accent roomy:size-3.5" />
          <span className="truncate">{t('composer.defaults.current', { label })}</span>
        </button>
      </Hint>
    )
  }
  return (
    <Hint label={t('composer.defaults.save', { label })} content={details}>
      <button type="button" disabled={disabled || state.saving} onClick={state.save}
        className={cx('flex min-h-11 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium hover:bg-surface-high',
          'focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-45',
          state.failed ? 'text-critical' : 'text-ink-soft')}
      >
        <BookmarkCheck size={14} className="shrink-0 text-accent" />
        <span className="truncate">{state.failed ? t('composer.defaults.failed') : t('composer.defaults.save', { label })}</span>
      </button>
    </Hint>
  )
}

/**
 * Asked once per CLI right after a first session starts with tuned settings: users set
 * permissions, model and effort, then find the next session back on the old ones.
 */
export function AgentDefaultOfferBar({ conversationId }: { conversationId: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const offer = useAgentDefaultOffer(conversationId)
  if (!offer) return null
  const label = agentLabel(offer.agent)
  if (!phone) return (
    <div className="mb-2">
      <ThreadStrip role="status" tone="accent" icon={<BookmarkCheck size={16} />} action={<>
        <InfoHint label={t('composer.defaults.offer.info')}>{t('composer.defaults.scope', { label })}</InfoHint>
        <Button type="button" size="low" variant="secondary" disabled={offer.saving} onClick={offer.accept}>{t('composer.defaults.offer.accept')}</Button>
        <IconButton size="sm" label={t('composer.defaults.offer.decline')} disabled={offer.saving} onClick={offer.decline}><X size={14} /></IconButton>
      </>}>{t('composer.defaults.offer', { label })}</ThreadStrip>
    </div>
  )
  return (
    // Actions wrap under the question on phones rather than squeezing it into a narrow column.
    <div role="status" className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm">
      <span className="flex min-w-[12rem] flex-1 items-center gap-2 text-ink">
        <BookmarkCheck size={16} className="shrink-0 text-accent" />
        {t('composer.defaults.offer', { label })}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <InfoHint label={t('composer.defaults.offer.info')}>
          {t('composer.defaults.scope', { label })}
        </InfoHint>
        <button type="button" disabled={offer.saving} onClick={offer.accept}
          className="min-h-11 shrink-0 rounded-md px-3 text-xs font-medium sg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-45 md:min-h-8">
          {t('composer.defaults.offer.accept')}
        </button>
        <TooltipButton type="button" aria-label={t('composer.defaults.offer.decline')} title={t('composer.defaults.offer.decline')}
          disabled={offer.saving} onClick={offer.decline}
          className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent md:size-8">
          <X size={15} className="roomy:size-4" />
        </TooltipButton>
      </span>
    </div>
  )
}
