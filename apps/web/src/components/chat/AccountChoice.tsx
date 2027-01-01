import { Fragment, useState, type CSSProperties } from 'react'
import { configAccount, type AgentConfig, type AgentUsage, type UsageWindow } from '@sillage/protocol'
import { useCliSignInLabel } from '../../lib/account-name'
import { ACCOUNT_SOURCES, isExtraAccountAgent, useAgentAccounts, withAccount, type AccountSummary } from '../../lib/agent-accounts'
import { useAgentCapabilities } from '../../lib/agents'
import { upperFirst } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { busiestWindows, shortWindowLabel, useAccountsUsage } from '../../lib/usage'
import { radioKeys } from '../start/radio-keys'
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

/** Keep the account name legible even when a CLI gives the plan's full commercial name. */
function Plan({ usage, className }: { usage?: AgentUsage; className?: string }) {
  if (!usage?.plan) return null
  const label = upperFirst(usage.plan)
  return <small className={cx('max-w-[40%] shrink-0 truncate text-ink-faint', className)} title={label}>{label}</small>
}

/** On a phone, and beside the smaller words of a chip. */
const RINGS = { 40: { radius: 17, stroke: 3.5 }, 32: { radius: 13.5, stroke: 3 } }

/**
 * One ring for the most loaded window, its percentage in the middle. Nested rings for every window
 * were tried and read poorly: the eye had to match each circle to its window. The other windows
 * are spelled out beside it.
 */
function Ring({ peak, size = 40 }: { peak: number | null; size?: keyof typeof RINGS }) {
  const { radius, stroke } = RINGS[size]
  const length = 2 * Math.PI * radius
  const circle = { cx: size / 2, cy: size / 2, r: radius, fill: 'none', strokeWidth: stroke }
  const box = size === 40 ? 'size-10' : 'size-8'
  return (
    <span className={cx('relative shrink-0', box)}>
      <svg viewBox={`0 0 ${size} ${size}`} className={cx('-rotate-90', box)} aria-hidden>
        <circle {...circle} className="stroke-line" strokeDasharray={peak === null ? '3 4' : undefined} />
        {peak !== null ? (
          <circle {...circle} strokeLinecap="round" stroke="currentColor"
            className={toneText(peak)} strokeDasharray={`${length * Math.min(peak, 1)} ${length}`} />
        ) : null}
      </svg>
      {peak !== null ? (
        // Hidden from screen readers: the text beside it reads the same percentage with its window.
        <span aria-hidden className="absolute inset-0 grid place-items-center text-11 phone:leading-[inherit] font-semibold tabular-nums text-ink">{Math.round(peak * 100)}</span>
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
      <span className="text-11 phone:leading-[inherit] text-ink-faint">{t('usage.readAt', { age: readAge(usage.fetchedAt) })}</span>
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
          <span className="truncate text-13 phone:leading-[inherit] font-semibold text-ink">{row.label}</span>
          <Plan usage={row.usage} className="text-xs" />
        </span>
        <span className="block truncate text-xs text-ink-faint">
          <Windows row={row} />
        </span>
        {roomy ? <span className="block text-xs text-positive">{t('draft.account.moreRoom')}</span> : null}
      </span>
    </>
  )
  const className = cx(
    'account-card flex min-h-16 items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors',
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

export interface Accounts {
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

  return hasAccounts ? draftAccountRows(config, accounts, cliSignIn, usageOf, t) : null
}

type ReadyAccount = Pick<AccountSummary, 'id' | 'label' | 'kind'>
type Reading = { data?: AgentUsage; isPending?: boolean; error?: unknown; empty?: boolean }

/** Both editors supply the selected host's accounts. No local login or query in the views below. */
export function draftAccountRows(
  config: AgentConfig, accounts: ReadyAccount[], cliSignIn: string,
  usageOf: (account: string | null) => Reading | undefined, t: ReturnType<typeof useTranslate>,
): Accounts | null {
  if (!('account' in config)) return null
  const chosen = configAccount(config)
  const { quotaFromTurns } = ACCOUNT_SOURCES[config.agent]

  const noteFor = (account: ReadyAccount | null): string | undefined => {
    if (account?.kind === 'apiKey') return t('draft.account.apiKey')
    const query = usageOf(account?.id ?? null)
    if (query?.error) return t('draft.account.unreadable')
    if (query?.isPending) return t('draft.account.reading')
    if (query?.empty) return t('machines.lastQuota')
    const usage = query?.data
    if (!usage) return undefined
    // A quota read from model calls (Copilot's budget): no reading yet is not "no limits".
    if (quotaFromTurns && !usage.limitsAvailable) return t('draft.account.copilotUnread')
    if (usage.limitsUnread) return t('draft.account.limitsUnread')
    if (!usage.limitsAvailable || peakOf(usage) === null) return t('draft.account.noGauge')
    return undefined
  }
  const rowFor = (value: string, label: string, account: ReadyAccount | null): Row => {
    const usage = account?.kind === 'apiKey' ? undefined : usageOf(account?.id ?? null)?.data
    return { value, label, usage, note: noteFor(account), peak: peakOf(usage) }
  }

  // Only the CLI sign-in: nothing to choose, so a plain card, shown once its quota is readable.
  if (accounts.length === 0 && !chosen) {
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

type AccountView = Omit<AccountChoiceProps, 'enabled'> & { accounts: Accounts | null }

export function AccountChoice({ enabled, ...props }: AccountChoiceProps) {
  const accounts = useAccountRows(props.config, enabled)
  return <AccountCards {...props} accounts={accounts} />
}

export function AccountCards({ config, onChange, accounts, untitled = false }: AccountView) {
  const t = useTranslate()
  // The second test only narrows the type, as in `useAccountRows`.
  if (!accounts || !('account' in config)) return null
  const { rows, value, roomy } = accounts

  if (value === null) {
    const [row] = rows
    if (!row?.usage) return null
    return (
      <div className="flex flex-col gap-1.5">
        {untitled ? null : <span className="text-xs font-medium text-ink-soft roomy:text-sm roomy:text-ink">{t('draft.account.legend')}</span>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 roomy:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
          <AccountCard row={row} selected={false} roomy={false} />
        </div>
        <Details usage={row.usage} className="hidden pt-1 pointer-coarse:flex" />
      </div>
    )
  }

  const selectedRow = rows.find((row) => row.value === value)

  return (
    <div className="flex flex-col gap-1.5">
      {untitled ? null : <span className="text-xs font-medium text-ink-soft roomy:text-sm roomy:text-ink">{t('draft.account.legend')}</span>}
      <div role="radiogroup" aria-label={t('draft.account.legend')} className="grid grid-cols-1 gap-2 sm:grid-cols-3 roomy:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
        {rows.map((row) => (
          <AccountCard
            key={row.value}
            row={row}
            selected={row.value === value}
            roomy={row.value === roomy}
            onSelect={() => onChange(row.value === value ? config : withAccount(config, row.value === CLI_ACCOUNT ? null : row.value))}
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
export function AccountGlance({ enabled, ...props }: AccountChoiceProps) {
  const accounts = useAccountRows(props.config, enabled)
  return <AccountGlanceView {...props} accounts={accounts} />
}

export function AccountGlanceView({ config, onChange, accounts, disabled }: AccountView & { disabled?: boolean }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { rows, value, roomy } = accounts ?? { rows: [], value: null, roomy: null }
  const row = rows.find((one) => one.value === (value ?? CLI_ACCOUNT))
  if (!row) return null
  const freer = rows.find((one) => one.value === roomy)

  return (
    <Sheet.Root open={open} onOpenChange={setOpen}>
      <Sheet.Trigger asChild>
        <button type="button" data-account-glance className="account-glance" disabled={disabled}>
          <Ring peak={row.peak} />
          <span className="flex min-w-0 flex-col text-left">
            <span className="flex items-baseline gap-1.5">
              <span className="type-15 truncate font-medium text-ink">{row.label}</span>
              <Plan usage={row.usage} className="type-13" />
            </span>
            <span className="type-13 truncate text-ink-soft"><Windows row={row} /></span>
            {freer ? <span className="type-13 truncate text-positive">{t('draft.account.freer', { account: freer.label })}</span> : null}
          </span>
        </button>
      </Sheet.Trigger>
      <Sheet.Content dirty={false} aria-describedby={undefined} data-draft-sheet="account">
        <Sheet.Header title={t('draft.account.legend')} />
        <Sheet.Body className="px-4 pt-1">
          <AccountCards untitled config={config} accounts={accounts} onChange={(next) => { setOpen(false); onChange(next) }} />
        </Sheet.Body>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/**
 * The same under the field of a starting page: one chip per account, every window of each of them in
 * words. Nothing to open and nothing to point at: the choice is made on what is left. The tooltip
 * adds when each window starts again; on touch, the chosen account says it under the line.
 */
export function AccountChips({ enabled, ...props }: Omit<AccountChoiceProps, 'untitled'>) {
  const accounts = useAccountRows(props.config, enabled)
  return <AccountChipsView {...props} accounts={accounts} />
}

export function AccountChipsView({ config, onChange, accounts }: AccountView) {
  const t = useTranslate()
  // The second test only narrows the type, as in `useAccountRows`.
  if (!accounts || !('account' in config)) return null
  const { rows, value, roomy } = accounts
  const chosen = rows.find((row) => row.value === (value ?? CLI_ACCOUNT))
  const choose = (next: string) => {
    if (next !== value) onChange(withAccount(config, next === CLI_ACCOUNT ? null : next))
  }
  const label = t('draft.account.legend')
  return (
    <div className="start-accounts">
      <div
        className="start-account-line"
        data-count={Math.min(rows.length, 5)}
        {...(value === null ? null : { role: 'radiogroup', 'aria-label': label, onKeyDown: radioKeys(rows.map((row) => row.value), choose) })}
      >
        {rows.map((row) => {
          const own = { row, freer: row.value === roomy }
          return value === null
            ? <AccountChip key={row.value} {...own} label={label} />
            : <AccountChip key={row.value} {...own} chosen={row.value === value} onSelect={() => choose(row.value)} />
        })}
      </div>
      {chosen?.usage && chosen.peak !== null ? <Details usage={chosen.usage} className="start-account-touch" /> : null}
    </div>
  )
}

function AccountChip({ row, freer, chosen = false, label, onSelect }: { row: Row; freer: boolean; chosen?: boolean; label?: string; onSelect?: () => void }) {
  const t = useTranslate()
  const windows = rankedWindows(row.usage)
  const body = <>
    <Ring peak={row.peak} size={32} />
    <span className="start-account-words">
      <span className="start-account-name">
        <span className="truncate">{row.label}</span>
        <Plan usage={row.usage} />
      </span>
      <span className="start-account-windows">
        {windows.length === 0 ? row.note : windows.map((window, index) => (
          <Fragment key={window.id}>
            {/* Colour only where it runs hot: the ring already says which window leads. */}
            <span className={toneText(window.utilization, '')}>{shortWindowLabel(window)} {Math.round((window.utilization ?? 0) * 100)}{'\u00a0'}%</span>
            {index < windows.length - 1 ? ' ' : null}
          </Fragment>
        ))}
      </span>
    </span>
    {freer ? <span className="start-account-roomy">{t('draft.account.moreRoom')}</span> : null}
  </>
  const chip = onSelect
    // As on the pills of the agents: a press leaves the caret in the message.
    ? <button type="button" role="radio" aria-checked={chosen} tabIndex={chosen ? 0 : -1} data-choice={row.value} onMouseDown={(event) => event.preventDefault()} onClick={onSelect} className="start-account">{body}</button>
    : <div role="group" aria-label={label} className="start-account">{body}</div>
  // Keep the focused radio mounted when the first reading adds a tooltip.
  const details = windows.length ? row.usage : undefined
  return (
    <Tooltip side="bottom" disabled={!details} label={details && (
      <span className="flex w-56 flex-col gap-2.5 px-1 py-1.5">
        <span className="font-semibold">{row.label}</span>
        <Details usage={details} />
        {freer ? <span className="text-positive">{t('draft.account.moreRoomHint')}</span> : null}
      </span>
    )}>{chip}</Tooltip>
  )
}
