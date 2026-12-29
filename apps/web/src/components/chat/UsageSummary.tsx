import type { ClaudeAccountDto } from '@sillage/protocol'
import type { RateLimitState } from '../../lib/chat-fold'
import { formatDateTime } from '../../lib/dates'
import { translate, useTranslate } from '../../lib/i18n'
import { quotaWindowLabel } from '../../lib/usage'
import { usePhoneLayout } from '../../lib/viewport'
import { formatCount, formatTokens, formatUsd } from '../../lib/format'
import { cx } from '../ui'

function formatCountdown(resetsAt: number): string {
  const remaining = resetsAt - Date.now()
  if (remaining <= 0) return translate('usage.quota.reset')

  const hours = Math.floor(remaining / 3_600_000)
  const minutes = Math.round((remaining % 3_600_000) / 60_000)
  return hours > 0
    ? translate('usage.quota.countdown.hours', { hours, minutes })
    : translate('usage.quota.countdown.minutes', { minutes })
}

/**
 * When utilization is absent, window duration alone adds nothing: show actionable time until reset
 * instead.
 */
function describeQuota(rateLimit: RateLimitState): string {
  const window = quotaWindowLabel(rateLimit.type)
  if (rateLimit.utilization !== null) {
    return translate('usage.quota.utilization', {
      window,
      percent: Math.round(rateLimit.utilization * 100),
    })
  }
  return rateLimit.resetsAt === null
    ? window
    : translate('usage.quota.countdownFor', { window, countdown: formatCountdown(rateLimit.resetsAt) })
}

interface UsageSummaryProps {
  account: ClaudeAccountDto | null | undefined
  rateLimit: RateLimitState | null
  costUsd: number
  inputTokens: number
  outputTokens: number
  cacheCreationTokens: number
  cacheReadTokens: number
}

/**
 * Actual conversation consumption. Subscription total_cost_usd is an unbilled API equivalent and
 * showing dollars would imply spending. Show quota, the exhaustible resource; money appears only
 * for usage-billed accounts.
 */
export function UsageSummary({
  account,
  rateLimit,
  costUsd,
  inputTokens,
  outputTokens,
  cacheCreationTokens,
  cacheReadTokens,
}: UsageSummaryProps) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  // Cache dominates actual usage: excluding it would show dozens of tokens instead of tens of thousands.
  const tokens = inputTokens + outputTokens + cacheCreationTokens + cacheReadTokens
  const showCost = account?.billedBySubscription === false && costUsd > 0

  return (
    <>
      {tokens > 0 ? (
        <span
          title={t('usage.tokens.breakdown', {
            input: formatCount(inputTokens),
            output: formatCount(outputTokens),
            cacheWrite: formatCount(cacheCreationTokens),
            cacheRead: formatCount(cacheReadTokens),
          })}
        >
          {t(phone ? 'usage.tokens.total' : 'usage.tokens.full', { count: formatTokens(tokens) })}
        </span>
      ) : null}

      {rateLimit ? (
        <span
          className={cx(
            rateLimit.status === 'rejected' && 'text-critical',
            rateLimit.status === 'allowed_warning' && 'text-caution',
          )}
          title={
            rateLimit.resetsAt === null
              ? t('usage.quota.current')
              : t('usage.quota.resetAt', {
                  date: formatDateTime(rateLimit.resetsAt),
                })
          }
        >
          {describeQuota(rateLimit)}
        </span>
      ) : null}

      {/*
       * What reaching the limit means: billed extra usage, or a session cut short. `false` is
       * stated as plainly as `true`, since a stop is the outcome worth knowing in advance; null
       * (not reported) says nothing rather than guessing.
       */}
      {rateLimit?.overageEnabled === true ? (
        <span title={t('usage.overage.enabledHint')}>{t('usage.overage.enabled')}</span>
      ) : null}
      {rateLimit?.overageEnabled === false ? (
        <span
          className={cx(rateLimit.status !== 'allowed' && 'text-caution')}
          title={t('usage.overage.disabledHint')}
        >
          {t('usage.overage.disabled')}
        </span>
      ) : null}

      {showCost ? <span title={t('usage.billed.perUse')}>{formatUsd(costUsd)}</span> : null}
    </>
  )
}
