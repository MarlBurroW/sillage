import { useCliSignInLabel } from '../../lib/account-name'
import { useState, type CSSProperties } from 'react'
import { configAccount, type AgentConfig, type AgentUsage, type UsageWindow } from '@sillage/protocol'
import { ACCOUNT_SOURCES, isExtraAccountAgent, useAgentAccounts, withAccount, type AccountSummary } from '../../lib/agent-accounts'
import { useAgentCapabilities } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { busiestWindows, useAccountsUsage } from '../../lib/usage'
import { cx } from '../ui'
import * as Sheet from '../ui/Sheet'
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

/** Every window with its percentage, or why there is none. */
function Windows({ row }: { row: Row }) {
  const windows = rankedWindows(row.usage)
  if (windows.length === 0) return row.note
  return windows.map((window, index) => (
    <span key={window.id}>
      {index > 0 ? ' · ' : null}
      {/* Colour only where it runs hot: the ring already says which window leads. */}
      <span className={cx('tabular-nums', toneText(window.utilization, ''))}>{window.label} {Math.round((window.utilization ?? 0) * 100)} %</span>
    </span>
  ))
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
          <Windows row={row} />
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

interface Accounts {
  /** Every account that can take the conversation, or the CLI sign-in alone. */
  rows: Row[]
  /** The value of the chosen row; null when there is nothing to choose. */
  value: string | null
  /** The value of a clearly freer account, once the chosen one runs high. */
  roomy: string | null
}

/** What a draft says of its CLI's accounts; null when it has nothing to say. */
function useAccountRows(config: AgentConfig, enabled: boolean): Accounts | null {
  const t = useTranslate()
  const { summaries } = useAgentAccounts(isExtraAccountAgent(config.agent) ? config.agent : null)
  // Do not offer disconnected homes that would reject turns. API keys have no subscription: they
  // preview with prose.
  const accounts: AccountSummary[] = (summaries ?? []).filter((account) => account.ready)

  const chosen = configAccount(config)
  const cliSignIn = useCliSignInLabel(config.agent)
  // CLI login then accounts. API keys have no plan: probing returns nothing, so use prose previews.
  const probed: (string | null)[] = [
    null,
    ...accounts.filter((account) => account.kind !== 'apiKey').map((account) => account.id),
  ]
  // A CLI without Sillage accounts has nothing to choose. OpenCode, the only one, has no quota of
  // its own to show either: each model provider bills apart.
  const { accounts: hasAccounts } = useAgentCapabilities(config.agent)
  const usages = useAccountsUsage(config.agent, probed, enabled && hasAccounts)
  const usageOf = (account: string | null) => usages[probed.indexOf(account)]

  // The second test only narrows the type: a CLI with accounts names one in its configuration
  // (a protocol test holds them together).
  if (!hasAccounts || !('account' in config)) return null
  const { quotaFromTurns } = ACCOUNT_SOURCES[config.agent]

  const noteFor = (account: AccountSummary | null): string | undefined => {
    if (account?.kind === 'apiKey') return t('draft.account.apiKey')
    const query = usageOf(account?.id ?? null)
    if (query?.error) return t('draft.account.unreadable')
    if (query?.isPending) return t('draft.account.reading')
    const usage = query?.data
    if (!usage) return undefined
    // A quota read from model calls (Copilot's budget): no reading yet is not "no limits".
    if (quotaFromTurns && !usage.limitsAvailable) return t('draft.account.copilotUnread')
    if (usage.limitsUnread) return t('draft.account.limitsUnread')
    if (!usage.limitsAvailable || peakOf(usage) === null) return t('draft.account.noGauge')
    return undefined
  }
  const rowFor = (value: string, label: string, account: AccountSummary | null): Row => {
    const usage = account?.kind === 'apiKey' ? undefined : usageOf(account?.id ?? null)?.data
    return { value, label, usage, note: noteFor(account), peak: peakOf(usage) }
  }

  // Only the CLI sign-in: nothing to choose, so a plain card, shown once its quota is readable.
  if (accounts.length === 0) {
    const row = rowFor(CLI_ACCOUNT, cliSignIn, null)
    return row.peak === null || !row.usage ? null : { rows: [row], value: null, roomy: null }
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

  return { rows, value, roomy }
}

interface AccountChoiceProps {
  config: AgentConfig
  onChange: (config: AgentConfig) => void
  enabled: boolean
  /** Its place already says what it is about. */
  untitled?: boolean
}

export function AccountChoice({ config, onChange, enabled, untitled = false }: AccountChoiceProps) {
  const t = useTranslate()
  const accounts = useAccountRows(config, enabled)
  // The second test only narrows the type, as in `useAccountRows`.
  if (!accounts || !('account' in config)) return null
  const { rows, value, roomy } = accounts

  if (value === null) {
    const [row] = rows
    if (!row?.usage) return null
    return (
      <div className="flex flex-col gap-1.5">
        {untitled ? null : <span className="text-xs font-medium text-ink-soft">{t('draft.account.legend')}</span>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <AccountCard row={row} selected={false} roomy={false} />
        </div>
        <Details usage={row.usage} className="hidden pt-1 pointer-coarse:flex" />
      </div>
    )
  }

  const selectedRow = rows.find((row) => row.value === value)

  return (
    <div className="flex flex-col gap-1.5">
      {untitled ? null : <span className="text-xs font-medium text-ink-soft">{t('draft.account.legend')}</span>}
      <div role="radiogroup" aria-label={t('draft.account.legend')} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {rows.map((row) => (
          <AccountCard
            key={row.value}
            row={row}
            selected={row.value === value}
            roomy={row.value === roomy}
            onSelect={() => onChange(withAccount(config, row.value === CLI_ACCOUNT ? null : row.value))}
          />
        ))}
      </div>
      {/* Touch screens never open the tooltip: the selected account's detail shows below instead. */}
      {selectedRow?.usage && selectedRow.peak !== null ? <Details usage={selectedRow.usage} className="hidden pt-1 pointer-coarse:flex" /> : null}
    </div>
  )
}

/**
 * The same, for a page with no room for the cards: the account the conversation will use and what is
 * left of its plan, read without touching anything. A press opens the choice.
 */
export function AccountGlance({ config, onChange, enabled }: AccountChoiceProps) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const accounts = useAccountRows(config, enabled)
  const { rows, value, roomy } = accounts ?? { rows: [], value: null, roomy: null }
  const row = rows.find((one) => one.value === (value ?? CLI_ACCOUNT))
  if (!row) return null
  const freer = rows.find((one) => one.value === roomy)

  return (
    <>
      <button type="button" aria-haspopup="dialog" data-account-glance className="account-glance" onClick={() => setOpen(true)}>
        <Ring peak={row.peak} />
        <span className="flex min-w-0 flex-col text-left">
          <span className="flex items-baseline gap-1.5">
            <span className="type-15 truncate font-medium text-ink">{row.label}</span>
            {row.usage?.plan ? <span className="type-13 shrink-0 text-ink-faint">{planLabel(row.usage.plan)}</span> : null}
          </span>
          <span className="type-13 truncate text-ink-soft"><Windows row={row} /></span>
          {freer ? <span className="type-13 truncate text-positive">{t('draft.account.freer', { account: freer.label })}</span> : null}
        </span>
      </button>
      <Sheet.Root open={open} onOpenChange={setOpen}>
        <Sheet.Content dirty={false} aria-describedby={undefined} data-draft-sheet="account">
          <Sheet.Header title={t('draft.account.legend')} />
          <Sheet.Body className="px-4 pt-1">
            <AccountChoice untitled config={config} enabled={enabled} onChange={(next) => { setOpen(false); onChange(next) }} />
          </Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
    </>
  )
}
