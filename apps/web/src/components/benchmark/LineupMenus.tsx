import { ALargeSmall, ArrowDownWideNarrow, ArrowUpDown, ArrowUpNarrowWide, Coins, Copy, Gauge, Group, Hand, ListPlus, OctagonAlert, Star, Swords, Timer, TriangleAlert, Equal } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { configAccount, defaultConfigFor, shortModelName } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { effortLabel, startRefusal, useAgentModels } from '../../lib/agents'
import { formatListRates, newRowKey, withCatalogModel, type ArrangeKey, type LineupRow } from '../../lib/benchmark-lineup'
import { locale, useTranslate } from '../../lib/i18n'
import { ARRANGE_LABELS, type Lineup, type LineupSource } from '../../lib/use-lineup'
import { AgentIcon } from '../AgentIcon'
import { KeyTip, Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub, Tooltip } from '../ui'

const ARRANGE_ICONS: Record<ArrangeKey, ReactNode> = {
  priceAsc: <ArrowUpNarrowWide size={16} />, priceDesc: <ArrowDownWideNarrow size={16} />, effortAsc: <Gauge size={16} />, cli: <Group size={16} />, name: <ALargeSmall size={16} />,
  reverse: <ArrowUpDown size={16} />, ratingAsc: <Star size={16} />, durationAsc: <Timer size={16} />, costAsc: <Coins size={16} />,
}
/** Models named one by one under « Ajouter »: past them, the window that searches. */
const NAMED = 8

/** One-shot sorts: the order is what gets frozen, so a sort rewrites it, and can be undone. */
export function ArrangeMenu({ lineup, trigger }: { lineup: Lineup; trigger: ReactElement }) {
  const t = useTranslate()
  const { priced, measuredKey, arrange } = lineup
  const item = (key: ArrangeKey, disabled = false) => <MenuItem key={key} icon={ARRANGE_ICONS[key]} disabled={disabled} hint={disabled ? t('benchmark.lineup.price.unknown') : undefined} onSelect={() => arrange(key)}>{t(ARRANGE_LABELS[key])}</MenuItem>
  const results: ArrangeKey[] = [...(measuredKey('rating') ? ['ratingAsc' as const] : []), ...(measuredKey('durationMs') ? ['durationAsc' as const] : []), ...(measuredKey('costUsd') ? ['costAsc' as const] : [])]
  return (
    <Menu trigger={trigger}>
      {item('priceAsc', !priced)}{item('priceDesc', !priced)}{item('effortAsc')}{item('cli')}{item('name')}{item('reverse')}
      {results.length ? <><MenuSeparator /><MenuLabel>{t('benchmark.lineup.arrange.results')}</MenuLabel>{results.map((key) => item(key))}</> : null}
    </Menu>
  )
}

/**
 * What a variant can be made from: another model of the CLI the last one runs, another CLI, or many
 * models at once.
 */
export function AddVariantItems({ source, lineup, onModels, onDuel, copies = false }: {
  source: LineupSource
  lineup: Lineup
  onModels: () => void
  onDuel?: () => void
  /** Offers to copy any of them, where their own line has no room for it. */
  copies?: boolean
}) {
  const t = useTranslate()
  const { rows, onRowsChange, availability, defaults, firstAgent, canAdd } = source
  const last = [...rows].reverse().find((row) => row.config)
  const agent = last?.agent ?? firstAgent()
  const base = last?.config ?? defaults(agent) ?? defaultConfigFor(agent)
  const { data: catalog } = useAgentModels(agent, lineup.installed(agent), configAccount(base))
  const used = new Set(rows.filter((row) => row.agent === agent).map((row) => row.config?.model))
  const models = (catalog?.models ?? []).filter((model) => !model.isDefault && !used.has(model.value)).slice(0, NAMED)
  const others = (availability?.agents ?? []).filter((entry) => entry.installed && entry.enabled && entry.agent !== agent)
  return <>
    {models.length ? <MenuLabel>{agentLabel(agent)}</MenuLabel> : null}
    {models.map((model) => (
      <MenuItem key={model.value} icon={<AgentIcon agent={agent} size={16} />} disabled={!canAdd} hint={model.listPrice ? formatListRates(model.listPrice, locale()) : undefined}
        onSelect={() => onRowsChange([...rows, { key: newRowKey(), agent, config: withCatalogModel(base, model), label: null }])}>
        <span className="block max-w-64 truncate">{model.publicName ? shortModelName(model.publicName) : model.displayName}</span>
      </MenuItem>
    ))}
    {others.length ? <>
      {models.length ? <MenuSeparator /> : null}
      <MenuLabel>{t('benchmark.lineup.otherCli')}</MenuLabel>
      {others.map((entry) => <MenuItem key={entry.agent} icon={<AgentIcon agent={entry.agent} size={16} />} disabled={!canAdd} onSelect={() => lineup.addOf(entry.agent)}>{agentLabel(entry.agent)}</MenuItem>)}
    </> : null}
    {models.length || others.length ? <MenuSeparator /> : null}
    {copies ? (
      <MenuSub icon={<Copy size={16} />} label={t('benchmark.lineup.copyOf')}>
        {rows.map((row, index) => <MenuItem key={row.key} icon={<AgentIcon agent={row.agent} size={16} />} disabled={!canAdd || !row.config} onSelect={() => lineup.duplicate(index)}>{lineup.titles.get(row.key)}</MenuItem>)}
      </MenuSub>
    ) : null}
    <MenuItem icon={<ListPlus size={16} />} disabled={!canAdd} onSelect={onModels}>{t('benchmark.lineup.several')}</MenuItem>
    {onDuel ? <MenuItem icon={<Swords size={16} />} disabled={rows.length < 2} onSelect={onDuel}>{t('benchmark.lineup.duels.add')}</MenuItem> : null}
  </>
}

/** What stands in the way of a variant, or deserves a look: a word for its card, a sentence for whoever asks. */
export interface VariantIssue { tone: 'critical' | 'caution'; word: string; text: string; icon: ReactNode }

/** The worst thing to say of a variant that did not run yet, null when there is nothing. */
export function useVariantIssue(source: LineupSource, lineup: Lineup) {
  const t = useTranslate()
  return (row: LineupRow): VariantIssue | null => {
    if (!row.config) return { tone: 'critical', word: t('benchmark.variant.unreadable'), text: t('benchmark.lineup.invalid'), icon: <OctagonAlert size={14} /> }
    const refusal = startRefusal(source.availability, row.agent)
    if (refusal) return { tone: 'critical', word: t('benchmark.variant.cannotStart'), text: refusal, icon: <OctagonAlert size={14} /> }
    if (lineup.facts.get(row.key)?.unlisted) return { tone: 'caution', word: t('benchmark.variant.unlisted'), text: t('benchmark.lineup.unlisted'), icon: <TriangleAlert size={14} /> }
    const same = lineup.sameAs.get(row.key)
    if (same) return { tone: 'caution', word: t('benchmark.lineup.sameAs', { n: same }), text: t('benchmark.lineup.sameAs', { n: same }), icon: <Equal size={14} /> }
    return null
  }
}

/** « Effort moyen », in the words of the composer. */
export function useEffortWords(lineup: Lineup) {
  const t = useTranslate()
  return (row: LineupRow) => {
    const effort = lineup.facts.get(row.key)?.effort
    return effort ? t('benchmark.variant.effort', { effort: effortLabel(t, { value: effort, label: effort, hint: null }).toLocaleLowerCase(locale()) }) : t('benchmark.variant.effortDefault')
  }
}

/** Unattended, a run that asks waits for somebody. */
export function AsksMark({ className }: { className?: string }) {
  const t = useTranslate()
  return (
    <Tooltip label={<KeyTip label={t('benchmark.variant.asks')} detail={t('benchmark.variant.asksDetail')} />}>
      <span role="img" aria-label={t('benchmark.lineup.mayAsk')} className={className} data-lineup-may-ask=""><Hand size={14} aria-hidden="true" className="text-caution" /></span>
    </Tooltip>
  )
}
