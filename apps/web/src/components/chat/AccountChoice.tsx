import { useAntigravityAccounts } from '../../lib/antigravity-accounts'
import { useCliSignInLabel } from '../../lib/account-name'
import type { CSSProperties } from 'react'
import { configAccount, type AgentConfig, type AgentUsage, type UsageWindow } from '@sillage/protocol'
import { useClaudeAccounts } from '../../lib/claude-accounts'
import { useCodexAccounts } from '../../lib/codex-accounts'
import { useGrokAccounts } from '../../lib/grok-accounts'
import { useCopilotAccounts } from '../../lib/copilot-accounts'
import { useTranslate } from '../../lib/i18n'
import { busiestWindows, useAccountsUsage } from '../../lib/usage'
import { cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { UsageBar, readAge, toneText } from './UsageBar'

/**
 * Account selection before the first message, each account showing its quota. The composer
 * already hides the choice among settings, but approaching subscription limits makes it central
 * when starting sessions: these cards are the draft's only usage display. Without additional
 * accounts there is nothing to choose, so the CLI sign-in shows as a plain card, and only once its
 * quota is readable: cold probes take seconds and the draft exists for typing.
 */

/** CLI-login display value: null cannot be an option value. */
const CLI_ACCOUNT = 'cli'

/** gauged means readable subscription usage: a Claude subscription token, Antigravity with OAuth. */
type Account = { id: string; label: string; kind: 'apiKey' | 'chatgpt' | 'grok' | 'gauged' }

/** The selected account is worth an alternative once this loaded… */
const CROWDED_AT = 0.75
/** …and another account is at least this much freer. */
const ROOM_MARGIN = 0.2

type Row = {
  value: string
  label: string
  /** Quota windows, or the line explaining why there are none. */
  usage: AgentUsage | undefined
  note: string | undefined
  /** Most loaded readable window, for comparing accounts. */
  peak: number | null
}

/** Peak utilization of an account, null when nothing is readable. */
function peakOf(usage: AgentUsage | undefined): number | null {
  const [busiest] = usage && usage.limitsAvailable ? busiestWindows(usage, 1) : []
  return busiest ? busiest.utilization : null
}

/** Readable windows, most loaded first: the first one is what blocks the account. */
function rankedWindows(usage: AgentUsage | undefined): UsageWindow[] {
  return usage?.limitsAvailable ? busiestWindows(usage, usage.windows.length) : []
}

/** CLIs report plans in lower case (`max`, `plus`). */
function planLabel(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}

const RING_RADIUS = 17
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/**
 * One ring for the most loaded window, its percentage in the middle. Nested rings for every window
 * were tried and read poorly: the eye had to match each circle to its window. The other windows
 * are spelled out beside it.
 */
function Ring({ peak }: { peak: number | null }) {
  return (
    <span className="relative size-10 shrink-0">
      <svg viewBox="0 0 40 40" className="size-10 -rotate-90" aria-hidden>
        <circle cx="20" cy="20" r={RING_RADIUS} fill="none" strokeWidth="3.5" className="stroke-line" strokeDasharray={peak === null ? '3 4' : undefined} />
        {peak !== null ? (
          <circle cx="20" cy="20" r={RING_RADIUS} fill="none" strokeWidth="3.5" strokeLinecap="round" stroke="currentColor"
            className={toneText(peak)} strokeDasharray={`${RING_LENGTH * Math.min(peak, 1)} ${RING_LENGTH}`} />
        ) : null}
      </svg>
      {peak !== null ? (
        // Hidden from screen readers: the text beside it reads the same percentage with its window.
        <span aria-hidden className="absolute inset-0 grid place-items-center text-[0.6875rem] font-semibold tabular-nums text-ink">{Math.round(peak * 100)}</span>
      ) : null}
    </span>
  )
}

/** Every window as a progress bar with its reset, for the tooltip and touch screens. */
function Details({ usage, className }: { usage: AgentUsage; className?: string }) {
  const t = useTranslate()
  return (
    <span className={cx('flex flex-col gap-2.5', className)}>
      {rankedWindows(usage).map((window) => <UsageBar key={window.id} window={window} />)}
      <span className="text-[0.6875rem] text-ink-faint">{t('usage.readAt', { age: readAge(usage.fetchedAt) })}</span>
    </span>
  )
}

function AccountCard({ row, selected, roomy, onSelect }: { row: Row; selected: boolean; roomy: boolean; onSelect?: () => void }) {
  const t = useTranslate()
  const windows = rankedWindows(row.usage)
  const body = (
    <>
      <Ring peak={row.peak} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="truncate text-[0.8125rem] font-semibold text-ink">{row.label}</span>
          {row.usage?.plan ? <span className="shrink-0 text-xs text-ink-faint">{planLabel(row.usage.plan)}</span> : null}
        </span>
        <span className="block truncate text-xs text-ink-faint">
          {windows.length > 0
            ? windows.map((window, index) => (
                <span key={window.id}>
                  {index > 0 ? ' · ' : null}
                  {/* Colour only where it runs hot: the ring already says which window leads. */}
                  <span className={cx('tabular-nums', toneText(window.utilization, ''))}>{window.label} {Math.round((window.utilization ?? 0) * 100)} %</span>
                </span>
              ))
            : row.note}
        </span>
        {roomy ? <span className="block text-xs text-positive">{t('draft.account.moreRoom')}</span> : null}
      </span>
    </>
  )
  const className = cx(
    'flex min-h-16 items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors',
    selected ? 'sg-agent-tile-selected' : 'border-line',
    onSelect && !selected && 'hover:border-line-strong',
  )
  // The tile style reads `--tile-brand`: the accent here, accounts have no vendor colour.
  const style = { '--tile-brand': 'var(--sg-accent)' } as CSSProperties
  const card = onSelect ? (
    <button type="button" role="radio" aria-checked={selected} title={roomy ? t('draft.account.moreRoomHint') : undefined}
      onClick={onSelect} className={className} style={style}>{body}</button>
  ) : (
    <div role="group" aria-label={t('draft.account.legend')} className={className} style={style}>{body}</div>
  )
  if (!row.usage || windows.length === 0) return card
  return <Tooltip label={<Details usage={row.usage} className="w-60 py-1" />}>{card}</Tooltip>
}

export function AccountChoice({
  config,
  onChange,
  enabled,
}: {
  config: AgentConfig
  onChange: (config: AgentConfig) => void
  enabled: boolean
}) {
  const t = useTranslate()
  const isClaude = config.agent === 'claude'
  const isCodex = config.agent === 'codex'
  const isAntigravity = config.agent === 'antigravity'
  const { data: antigravityList } = useAntigravityAccounts(isAntigravity)
  const isGrok = config.agent === 'grok'
  const { data: claudeList } = useClaudeAccounts(isClaude)
  const { data: codexList } = useCodexAccounts(isCodex)
  const { data: grokList } = useGrokAccounts(isGrok)
  const isCopilot = config.agent === 'copilot'
  const { data: copilotList } = useCopilotAccounts(isCopilot)

  const accounts: Account[] = isClaude
    ? (claudeList?.accounts ?? []).map((account) => ({
        id: account.id,
        label: account.label,
        kind: account.kind === 'oauth' ? ('gauged' as const) : account.kind,
      }))
    : isCodex
      ? (codexList?.accounts ?? [])
          // Do not offer disconnected homes that would reject turns.
          .filter((account) => account.status === 'ready')
          // API keys have no subscription: preview with prose like Claude.
          .map((account) => ({
            id: account.id,
            label: account.label,
            kind: account.authMode === 'apiKey' ? ('apiKey' as const) : ('chatgpt' as const),
          }))
      : isGrok
        ? (grokList?.accounts ?? [])
            // Same rule as Codex: omit disconnected homes; API keys have no credit allowance to probe.
            .filter((account) => account.status === 'ready')
            .map((account) => ({
              id: account.id,
              label: account.label,
              kind: account.authMode === 'apiKey' ? ('apiKey' as const) : ('grok' as const),
            }))
        : isCopilot
          // Every Copilot account has a plan budget, read from its own last turn.
          ? (copilotList?.accounts ?? []).filter((account) => account.status === 'ready').map((account) => ({ id: account.id, label: account.label, kind: 'gauged' as const }))
        : isAntigravity ? (antigravityList?.accounts ?? []).filter((account) => account.status === 'ready').map((account) => ({ id: account.id, label: account.label, kind: account.authMode?.startsWith('oauth-') ? ('gauged' as const) : ('apiKey' as const) })) : []

  const chosen = configAccount(config)
  const cliSignIn = useCliSignInLabel(config.agent)
  // CLI login then accounts. API keys have no plan: probing returns nothing, so use prose previews.
  const probed: (string | null)[] = [
    null,
    ...accounts.filter((account) => account.kind !== 'apiKey').map((account) => account.id),
  ]
  const usages = useAccountsUsage(config.agent, probed, enabled && config.agent !== 'opencode')
  const usageOf = (account: string | null) => usages[probed.indexOf(account)]

  if (config.agent === 'opencode') return null

  const noteFor = (account: Account | null): string | undefined => {
    if (account?.kind === 'apiKey') return t('draft.account.apiKey')
    const query = usageOf(account?.id ?? null)
    if (query?.error) return t('draft.account.unreadable')
    if (query?.isPending) return t('draft.account.reading')
    const usage = query?.data
    if (!usage) return undefined
    // Copilot reports its budget only with a model call: no reading yet is not "no limits".
    if (usage.agent === 'copilot' && !usage.limitsAvailable) return t('draft.account.copilotUnread')
    if (usage.limitsUnread) return t('draft.account.limitsUnread')
    if (!usage.limitsAvailable || peakOf(usage) === null) return t('draft.account.noGauge')
    return undefined
  }
  const rowFor = (value: string, label: string, account: Account | null): Row => {
    const usage = account?.kind === 'apiKey' ? undefined : usageOf(account?.id ?? null)?.data
    return { value, label, usage, note: noteFor(account), peak: peakOf(usage) }
  }

  // Only the CLI sign-in: nothing to choose, so a plain card, shown once its quota is readable.
  if (accounts.length === 0) {
    const row = rowFor(CLI_ACCOUNT, cliSignIn, null)
    if (row.peak === null || !row.usage) return null
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-ink-soft">{t('draft.account.legend')}</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <AccountCard row={row} selected={false} roomy={false} />
        </div>
        <Details usage={row.usage} className="hidden pt-1 pointer-coarse:flex" />
      </div>
    )
  }

  const value = chosen ?? CLI_ACCOUNT
  const rows: Row[] = [rowFor(CLI_ACCOUNT, cliSignIn, null), ...accounts.map((account) => rowFor(account.id, account.label, account))]
  // Explain accounts deleted since being saved as defaults rather than losing them silently.
  if (chosen && !accounts.some((account) => account.id === chosen)) {
    rows.push({ value: chosen, label: t('composer.account.missing'), usage: undefined, note: t('draft.account.missing'), peak: null })
  }

  // Point at a clearly freer account once the selected one runs high: the choice exists for that.
  const selectedPeak = rows.find((row) => row.value === value)?.peak ?? null
  const freest = rows
    .filter((row) => row.value !== value && row.peak !== null)
    .sort((a, b) => (a.peak ?? 0) - (b.peak ?? 0))[0]
  const roomy = selectedPeak !== null && selectedPeak >= CROWDED_AT && freest && (freest.peak ?? 1) <= selectedPeak - ROOM_MARGIN ? freest.value : null

  const selectedRow = rows.find((row) => row.value === value)

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-ink-soft">{t('draft.account.legend')}</span>
      <div role="radiogroup" aria-label={t('draft.account.legend')} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {rows.map((row) => (
          <AccountCard
            key={row.value}
            row={row}
            selected={row.value === value}
            roomy={row.value === roomy}
            onSelect={() => onChange({ ...config, account: row.value === CLI_ACCOUNT ? null : row.value, ...(config.agent === 'antigravity' ? { model: '', reasoningEffort: '' } : {}) })}
          />
        ))}
      </div>
      {/* Touch screens never open the tooltip: the selected account's detail shows below instead. */}
      {selectedRow?.usage && selectedRow.peak !== null ? <Details usage={selectedRow.usage} className="hidden pt-1 pointer-coarse:flex" /> : null}
    </div>
  )
}
