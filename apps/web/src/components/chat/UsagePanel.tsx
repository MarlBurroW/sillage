import { ArrowRight, Loader, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useState } from 'react'
import { isAcpAgent, type AgentKind, type UsageResetCredits, type UsageResetOutcome } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { useConversationAgent } from '../../lib/agents'
import { formatDate, formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useAgentUsage, useConsumeUsageReset, useRefreshUsage } from '../../lib/usage'
import { useCliSignInLabel } from '../../lib/account-name'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { Banner, Button, ConfirmDialog, IconButton, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { UsageBar, readAge } from './UsageBar'

/**
 * Account usage equivalent to /usage. Assume no known windows: display CLI inventory in reported
 * order. This let Fable gauges appear without specific code and supports future ones too.
 */

/**
 * Free quota resets (Codex). Spending one is irreversible and lifts every window at once, so the
 * button only opens a confirmation that says so. The CLI's own login belongs to the admin, like
 * the server's rule; an additional account to its owner, who is the only one shown it.
 */
function ResetCredits({ agent, account, credits }: { agent: AgentKind; account: string | null; credits: UsageResetCredits }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const consume = useConsumeUsageReset(agent, account)
  const [confirming, setConfirming] = useState(false)
  const [outcome, setOutcome] = useState<{ outcome: UsageResetOutcome; resumed: number } | null>(null)
  const allowed = account !== null || user?.isAdmin === true
  const expires = credits.nextExpiresAt === null
    ? null
    : formatDate(credits.nextExpiresAt, { day: 'numeric', month: 'long' })
  // API errors arrive already translated from their code.
  const error = consume.error ? consume.error.message || t('usage.error') : null

  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3" data-usage-resets>
      <div className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate text-ink">{t('usage.resets.title')}</span>
        <span className="shrink-0 text-[0.6875rem] text-ink-faint">{t('usage.resets.count', { count: credits.available })}</span>
      </div>
      {credits.description || expires ? (
        <p className="text-[0.6875rem] text-ink-faint">
          {[credits.description, expires ? t('usage.resets.expires', { date: expires }) : null].filter(Boolean).join(' ')}
        </p>
      ) : null}
      {outcome ? (
        <p role="status" className="text-xs text-ink-soft">
          {outcome.outcome === 'reset' && outcome.resumed > 0
            ? t('usage.resets.outcome.resumed')
            : t(`usage.resets.outcome.${outcome.outcome}`)}
        </p>
      ) : null}
      {error ? <Banner>{error}</Banner> : null}
      {allowed ? (
        <Button variant="secondary" size="sm" className="self-start" onClick={() => { setOutcome(null); setConfirming(true) }}>
          {t('usage.resets.use')}
        </Button>
      ) : (
        <p className="text-[0.6875rem] text-ink-faint">{t('usage.resets.adminOnly')}</p>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('usage.resets.confirm.title')}
        confirmLabel={t('usage.resets.confirm.action')}
        busy={consume.isPending}
        onConfirm={() => {
          consume.mutate(undefined, {
            onSuccess: (result) => setOutcome(result),
            onSettled: () => setConfirming(false),
          })
        }}
      >
        <p className="text-sm text-ink-soft">{t('usage.resets.confirm.body')}</p>
      </ConfirmDialog>
    </div>
  )
}

/**
 * Radix portals mount on open and unmount on close, guaranteeing usage refetch without client
 * freshness timers. Server caching guards actual CLI-process cost. Keep previous readings visible
 * during refetch rather than blanking the panel.
 */
function UsageContent({ agent, account, accountLabel, onClose }: { agent: AgentKind; account: string | null; accountLabel: string | null; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const ownLogin = useCliSignInLabel(agent)
  const { refusal, usable } = useConversationAgent(agent)
  const { data: usage, error, isPending, isFetching } = useAgentUsage(agent, usable, account)
  const refresh = useRefreshUsage(agent, account)
  const [refreshing, setRefreshing] = useState(false)

  const reload = async () => {
    setRefreshing(true)
    try {
      await refresh()
    } finally {
      setRefreshing(false)
    }
  }

  const busy = refreshing || isFetching

  return (
    <>
      <Sheet.Header title={phone ? t('usage.title', { agent: agentLabel(agent) }) : t('conversation.usage.title')} detail={phone ? accountLabel : undefined}>
        <IconButton label={t('usage.refresh')} onClick={() => void reload()} disabled={busy || !usable}>
          <RefreshCw size={16} className={cx(busy && 'animate-spin')} />
        </IconButton>
      </Sheet.Header>

      <Sheet.Body className={phone ? 'px-4' : 'flex flex-col gap-4'}>
        {phone ? null : (
          <div className="facts-head">
            <AgentIcon agent={agent} size={20} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-ink">{accountLabel ?? (account === null ? ownLogin : agentLabel(agent))}</p>
              <p className="text-xs text-ink-faint">{usage?.plan ? t('usage.account.plan', { agent: agentLabel(agent), plan: usage.plan }) : agentLabel(agent)}</p>
            </div>
          </div>
        )}
        {isPending && !refusal ? (
          <div className="flex items-center justify-center py-10 text-ink-faint">
            <Loader size={22} className="animate-spin roomy:size-5" aria-label={t('usage.loading')} />
          </div>
        ) : null}

        {refusal || error ? (
          <Banner>{refusal ?? (error instanceof Error ? error.message : t('usage.error'))}</Banner>
        ) : null}

        {usage ? (
          <div className="flex flex-col gap-4">
            {usage.plan && phone ? (
              <p className="text-xs text-ink-soft">
                {t('usage.plan')} <span className="font-medium text-ink">{usage.plan}</span>
              </p>
            ) : null}

            {!usage.limitsAvailable ? (
              <p className="text-sm text-ink-faint">
                {isAcpAgent(agent) ? t('acp.usage.notReported', { agent: agentLabel(agent) }) : t(usage.limitsUnread ? 'usage.limitsUnread' : 'usage.noLimits')}
              </p>
            ) : (
              <div className="flex flex-col gap-3.5">
                {usage.windows.map((window) => (
                  <UsageBar key={window.id} window={window} />
                ))}
              </div>
            )}

            {usage.credits ? (
              <div className="flex flex-col gap-1 border-t border-line pt-3">
                <div className="flex items-baseline gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-ink">{usage.credits.label}</span>
                  <span className="shrink-0 text-[0.6875rem] text-ink-faint">
                    {usage.credits.enabled ? t('usage.credits.enabled') : t('usage.credits.disabled')}
                  </span>
                </div>
                {usage.credits.detail ? (
                  <p className="text-[0.6875rem] text-ink-faint">{usage.credits.detail}</p>
                ) : null}
              </div>
            ) : null}

            {usage.resetCredits ? <ResetCredits agent={agent} account={account} credits={usage.resetCredits} /> : null}

            <p
              className="text-[0.6875rem] text-ink-faint"
              title={formatDateTime(usage.fetchedAt)}
            >
              {t('usage.readAt', { age: readAge(usage.fetchedAt) })}
            </p>
          </div>
        ) : null}
        {phone ? null : <Link to="/consumption" onClick={onClose} className="facts-more">{t('usage.all')}<ArrowRight size={14} aria-hidden="true" /></Link>}
      </Sheet.Body>
    </>
  )
}

export function UsagePanel({
  agent,
  account = null,
  accountLabel = null,
  open,
  onOpenChange,
}: {
  agent: AgentKind
  /** Conversation's additional Claude account, whose usage replaces CLI-login usage. */
  account?: string | null
  /** Shown under the title where nothing around says which account this is (the wall's band). */
  accountLabel?: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width="26rem">
        <UsageContent agent={agent} account={account} accountLabel={accountLabel} onClose={() => onOpenChange(false)} />
      </Sheet.Content>
    </Sheet.Root>
  )
}
