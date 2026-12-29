import { CircleCheck, CircleX, Plus, X } from 'lucide-react'
import { useId, useMemo, useRef } from 'react'
import { MAX_AUTOMATION_RULES, VALUELESS_OPERATORS, valueText, type AutomationConditions, type AutomationEvent, type AutomationRule, type RuleResult } from '@sillage/protocol'
import { OPERATOR_LABELS } from '../../lib/automations'
import { useTranslate } from '../../lib/i18n'
import { Button, IconButton, Input, ListCard, NothingHere, Segmented, Select, cx } from '../ui'
import { leafPaths } from './payload'

/** One field, what it is expected to be, and what it is on the call of the bench: the line says at once whether it holds. */
export function ConditionLines({ conditions, results, event, onChange }: {
  conditions: AutomationConditions
  results: readonly RuleResult[]
  event: AutomationEvent
  onChange: (conditions: AutomationConditions) => void
}) {
  const t = useTranslate()
  const id = useId()
  const lines = useRef<HTMLUListElement>(null)
  const { rules, mode } = conditions
  const full = rules.length >= MAX_AUTOMATION_RULES
  const paths = useMemo(() => leafPaths(event), [event])
  const setRule = (index: number, rule: AutomationRule) => onChange({ ...conditions, rules: rules.map((entry, at) => (at === index ? rule : entry)) })
  const add = () => {
    onChange({ ...conditions, rules: [...rules, { path: 'payload.action', op: 'equals', value: '' }] })
    // Its field is a guess, to be written over.
    requestAnimationFrame(() => lines.current?.querySelector<HTMLInputElement>('.hook-rule:last-child > .hook-rule-path input')?.select())
  }
  return (
    <ListCard aria-label={t('automation.conditions.title')} title={t('automations.hook.launchIf')} content={rules.length === 0 ? 'rows' : 'bare'}
      aside={<Segmented<AutomationConditions['mode']> low label={t('automations.hook.launchIf.mode')} value={mode} onChange={(next) => onChange({ ...conditions, mode: next })} options={[
        { value: 'all', label: t('automation.conditions.all') },
        { value: 'any', label: t('automation.conditions.any') },
      ]} />}
      action={<Button size="low" variant="ghost" icon={<Plus size={14} />} disabled={full} data-hook-add-condition="" onClick={add}>{full ? t('automations.hook.condition.max', { max: MAX_AUTOMATION_RULES }) : t('automation.conditions.add')}</Button>}>
      {rules.length === 0 ? <NothingHere>{t('automation.conditions.empty')}</NothingHere> : <>
        <ul ref={lines} className="hook-rules">
          {rules.map((rule, index) => (
            <li key={index} className="hook-rule" data-hook-rule={rule.path}>
              <span className="hook-rule-path"><Input kind="code" list={id} className="font-mono text-xs" value={rule.path} aria-label={t('automation.conditions.path')} onChange={(change) => setRule(index, { ...rule, path: change.target.value })} /></span>
              <Select className="hook-rule-op" placeholder={t('automations.hook.condition.operator')} value={rule.op} onChange={(op) => setRule(index, { ...rule, op })} options={OPERATOR_LABELS.map((entry) => ({ value: entry.value, label: t(entry.label) }))} />
              {VALUELESS_OPERATORS.includes(rule.op) ? null : (
                <span className="hook-rule-value"><Input kind="code" className="font-mono text-xs" value={rule.value} aria-label={t('automation.conditions.value')} placeholder={rule.op === 'in' ? t('automation.conditions.inPlaceholder') : undefined} onChange={(change) => setRule(index, { ...rule, value: change.target.value })} /></span>
              )}
              <RuleSays result={results[index]} />
              <IconButton size="sm" className="hook-rule-out" label={t('automation.conditions.remove')} onClick={() => onChange({ ...conditions, rules: rules.filter((_, at) => at !== index) })}><X size={16} /></IconButton>
            </li>
          ))}
        </ul>
        <datalist id={id}>{paths.map((path) => <option key={path} value={path} />)}</datalist>
      </>}
    </ListCard>
  )
}

function RuleSays({ result }: { result: RuleResult | undefined }) {
  const t = useTranslate()
  if (!result) return <span className="hook-rule-says" />
  const actual = valueText(result.actual)
  const Mark = result.ok ? CircleCheck : CircleX
  return (
    <span className="hook-rule-says" data-ok={result.ok}>
      <Mark size={16} role="img" aria-label={t(result.ok ? 'automation.conditions.passes' : 'automation.conditions.fails')} className={cx('shrink-0', result.ok ? 'text-positive' : 'text-critical')} />
      <span className="truncate">{result.error ?? (actual ? t('automation.conditions.actual', { value: actual }) : t('automations.hook.condition.absent'))}</span>
    </span>
  )
}
