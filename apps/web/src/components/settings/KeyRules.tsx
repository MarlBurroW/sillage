import type { AgentKind, ApiAgentPermission, ApiExecutionPolicy } from '@sillage/protocol'
import { ChevronDown, Plus } from 'lucide-react'
import { useState } from 'react'
import { agentLabel, useAgentList } from '../../lib/agent-identities'
import { effortLabel, useAgentModels, useConversationAgent } from '../../lib/agents'
import { TOKEN_AGENTS } from '../../lib/api-tokens'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { hasWords, typedWords } from '../../lib/typed-words'
import { AgentIcon } from '../AgentIcon'
import { Button, CheckBox, FieldLabel, Popover, StripSearch } from '../ui'
import { unrestrictedAgent } from './api-key-form'

/** Which CLIs a key may start, a line each, with the models and the efforts it may ask of them. */
export function KeyRules({ value, onChange, builtinsOnly }: { value: ApiExecutionPolicy; builtinsOnly?: boolean; onChange: (value: ApiExecutionPolicy) => void }) {
  const t = useTranslate()
  // A rule outlives its agent: one that was removed stays listed while the key allows it.
  const added = [...new Set<AgentKind>([...TOKEN_AGENTS, ...useAgentList(), ...value.agents.map((rule) => rule.agent)])].slice(TOKEN_AGENTS.length)
  const line = (agent: AgentKind) => {
    const rule = value.agents.find((entry) => entry.agent === agent)
    return (
      <div key={agent} className="desk-rule">
        <CheckBox checked={rule !== undefined} onChange={(on) => onChange({ agents: on ? [...value.agents, unrestrictedAgent(agent)] : value.agents.filter((entry) => entry.agent !== agent) })}>
          <span className="flex min-w-0 items-center gap-2"><AgentIcon agent={agent} size={16} /><span className="truncate">{agentLabel(agent)}</span></span>
        </CheckBox>
        {rule ? <Limits rule={rule} onChange={(next) => onChange({ agents: value.agents.map((entry) => entry.agent === agent ? next : entry) })} /> : null}
      </div>
    )
  }
  return (
    <>
      <div role="group" aria-label={t('apiTokens.policy.title')}>
        <FieldLabel hint={t('apiTokens.policy.hint')}>{t('apiTokens.policy.title')}</FieldLabel>
        <div className="desk-rules">{TOKEN_AGENTS.map(line)}</div>
      </div>
      {!builtinsOnly && added.length > 0 ? (
        <div role="group" aria-label={t('acp.agents.others')}>
          <FieldLabel hint={t('acp.tokens.others.hint', { scope: t('apiTokens.scopeLabel.autonomous') })}>{t('acp.agents.others')}</FieldLabel>
          <div className="desk-rules">{added.map(line)}</div>
        </div>
      ) : null}
    </>
  )
}

function Limits({ rule, onChange }: { rule: ApiAgentPermission; onChange: (rule: ApiAgentPermission) => void }) {
  const t = useTranslate()
  const { refusal, usable } = useConversationAgent(rule.agent)
  const { data: catalog, isPending, error } = useAgentModels(rule.agent, usable)
  const models = catalog?.models ?? []
  const efforts = [...new Map(models.filter((model) => !rule.models || rule.models.includes(model.value)).flatMap((model) => model.efforts).map((effort) => [effort.value, effort])).values()]
  const note = refusal ?? (isPending ? t('apiTokens.policy.loading') : error ? t('apiTokens.policy.unavailable') : null)
  return <>
    <Allowed name={`${t('apiTokens.policy.models')}, ${agentLabel(rule.agent)}`} all={t('apiTokens.policy.allModels')} many={(count) => t('apiKeys.models', { count })} note={note}
      value={rule.models} options={models.map((model) => ({ value: model.value, label: model.displayName }))} onChange={(value) => onChange({ ...rule, models: value })} />
    <Allowed name={`${t('apiTokens.policy.efforts')}, ${agentLabel(rule.agent)}`} all={t('apiTokens.policy.allEfforts')} many={(count) => t('apiKeys.efforts', { count })} note={note}
      value={rule.efforts} options={efforts.map((effort) => ({ value: effort.value, label: effortLabel(t, effort) }))} onChange={(value) => onChange({ ...rule, efforts: value })} />
  </>
}

/**
 * All of them, or those ticked: a list one searches, a gateway having hundreds of models. What is
 * typed may be an identifier the catalogue lacks. Unticking the last one allows them all again: a
 * CLI without a model would be a CLI refused.
 */
function Allowed({ name, all, many, note, value, options, onChange }: {
  name: string
  all: string
  many: (count: number) => string
  note: string | null
  value: string[] | null
  options: { value: string; label: string }[]
  onChange: (value: string[] | null) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const list = useRovingFocus<HTMLDivElement>({ items: '[role=checkbox], button' })
  const known = [...options, ...(value ?? []).filter((entry) => !options.some((option) => option.value === entry)).map((entry) => ({ value: entry, label: entry }))]
  const typed = text.trim()
  const shown = known.filter((option) => hasWords(typedWords(typed), option.label, option.value))
  const said = value === null ? all : value.length === 1 ? known.find((option) => option.value === value[0])?.label ?? value[0]! : many(value.length)
  const toggle = (entry: string) => {
    const next = value?.includes(entry) ? value.filter((other) => other !== entry) : [...value ?? [], entry]
    onChange(next.length > 0 ? next : null)
  }
  const isNew = typed !== '' && !known.some((option) => option.value === typed || option.label.toLocaleLowerCase() === typed.toLocaleLowerCase())
  const add = () => { toggle(typed); setText('') }
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setText('') }} side="bottom" label={name} className="w-72"
      trigger={<Button type="button" size="low" variant="ghost" className="min-w-0 max-w-full justify-self-start" aria-label={`${name} : ${said}`}><span className="truncate">{said}</span><ChevronDown size={14} className="shrink-0" /></Button>}>
      <div className="shrink-0 p-2">
        <StripSearch className="w-full!" label={t('apiKeys.search')} value={text} onChange={setText}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown') { event.preventDefault(); event.currentTarget.closest('[data-radix-popper-content-wrapper]')?.querySelector<HTMLElement>('[data-allowed] [tabindex="0"], [data-allowed] button')?.focus() }
            // Never the form behind: Enter takes what was typed, when it is not in the list.
            if (event.key === 'Enter') { event.preventDefault(); if (isNew && shown.length === 0) add(); else if (typed && shown.length === 1) { toggle(shown[0]!.value); setText('') } }
          }} />
      </div>
      <div ref={list} data-allowed="" role="group" aria-label={name} className="flex max-h-72 flex-col overflow-y-auto px-2 pb-2">
        {typed ? null : <CheckBox className="desk-allowed" checked={value === null} onChange={() => onChange(null)}>{all}</CheckBox>}
        {shown.map((option) => <CheckBox key={option.value} className="desk-allowed" checked={value?.includes(option.value) ?? false} onChange={() => toggle(option.value)}><span className="block truncate">{option.label}</span></CheckBox>)}
        {isNew ? <button type="button" className="desk-check desk-allowed" onClick={add}><Plus size={16} aria-hidden="true" className="shrink-0 text-ink-faint" /><span className="min-w-0 truncate">{t('apiKeys.allow', { id: typed })}</span></button> : null}
        {note ? <p className="px-2 py-1.5 text-xs text-ink-faint">{note}</p> : null}
      </div>
    </Popover>
  )
}
