import { useState } from 'react'
import { agentConfigSchema, configAccount, defaultConfigFor, effortOf, impliedExecutionPolicy, withEffort, type AgentConfig, type ApiExecutionPolicy, type ApiTokenDto } from '@sillage/protocol'
import { ApiExecutionPolicyEditor } from './ApiExecutionPolicyEditor'
import { Banner, Button, InfoHint, Select } from './ui'
import { agentLabel } from '../lib/agent-identities'
import { useAgentModels, effortLabel, effortsFor, useConversationAgent } from '../lib/agents'
import { useCatalogAccount } from '../lib/agent-accounts'
import { useUpdateApiTokenPermissions } from '../lib/api-tokens'
import { useTranslate } from '../lib/i18n'

/** Editing limits keeps the secret and preserves unrelated CLI safeguards. */
export function ApiTokenPermissionsEditor({ token, onDone }: { token: ApiTokenDto; onDone: () => void }) {
  const t = useTranslate()
  const update = useUpdateApiTokenPermissions()
  const [policy, setPolicy] = useState<ApiExecutionPolicy>(() => token.executionPolicy ?? impliedExecutionPolicy(token.agent))
  const [config, setConfig] = useState(() => agentConfigSchema.parse(token.config))
  const { usable } = useConversationAgent(config.agent)
  const { data: catalog } = useAgentModels(config.agent, usable, useCatalogAccount(config.agent, configAccount(config)))
  const rule = policy.agents.find((entry) => entry.agent === config.agent)
  const models = catalog?.models ?? []
  const modelValues = rule?.models ?? models.map((entry) => entry.value)
  const efforts = effortsFor(models, config.model)
  const effortValues = rule?.efforts ?? efforts.map((entry) => entry.value)
  const effort = effortOf(config)
  const fit = (base: AgentConfig, next: ApiExecutionPolicy) => {
    const allowed = next.agents.find((entry) => entry.agent === base.agent) ?? next.agents[0]
    if (!allowed) return base
    let result = base.agent === allowed.agent ? { ...base } : { ...defaultConfigFor(allowed.agent) }
    if (allowed.models && !allowed.models.includes(result.model)) result.model = allowed.models[0] ?? ''
    if (allowed.efforts && !allowed.efforts.includes(effortOf(result))) result = withEffort(result, allowed.efforts[0] ?? '')
    return result
  }
  // Shown in a settings window, whose title carries the explanation of when changes apply.
  return <form className="flex flex-col gap-5" onSubmit={(event) => {
    event.preventDefault()
    update.mutate({ id: token.id, executionPolicy: policy, agent: config.agent, config }, { onSuccess: onDone })
  }}>
    <ApiExecutionPolicyEditor value={policy} onChange={(next) => { setPolicy(next); setConfig(fit(config, next)) }} />
    <fieldset className="min-w-0 space-y-3">
      <legend className="flex items-center gap-0.5 text-sm font-semibold">
        {t('apiTokens.defaults.title')}
        <InfoHint label={t('apiTokens.defaults.title')} size={13}>{t('apiTokens.defaults.hint')}</InfoHint>
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={t('apiTokens.agent.label')} value={config.agent} options={policy.agents.map((entry) => ({ value: entry.agent, label: agentLabel(entry.agent) }))}
          onChange={(agent) => setConfig(fit(agent === token.agent ? agentConfigSchema.parse(token.config) : defaultConfigFor(agent), policy))} />
        <Select label={t('apiTokens.model.label')} value={config.model} onChange={(model) => setConfig({ ...config, model })}
          options={[...(!rule?.models ? [{ value: '', label: t('apiTokens.model.default') }] : []), ...[...new Set([...modelValues, ...(config.model ? [config.model] : [])])].map((value) => ({ value, label: models.find((model) => model.value === value)?.displayName ?? value }))]} />
        <Select label={t('apiTokens.effort.label')} value={effort} onChange={(value) => setConfig(withEffort(config, value))}
          options={[...(!rule?.efforts && config.agent !== 'claude' ? [{ value: '', label: t('apiTokens.effort.default') }] : []), ...[...new Set([...effortValues, ...(effort ? [effort] : [])])].map((value) => ({ value, label: effortLabel(t, efforts.find((entry) => entry.value === value) ?? { value, label: value, hint: null }) }))]} />
      </div>
    </fieldset>
    {update.error ? <Banner>{update.error.message}</Banner> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" variant="ghost" onClick={onDone}>{t('common.cancel')}</Button>
      <Button type="submit" size="sm" disabled={update.isPending || !policy.agents.length || policy.agents.some((entry) => entry.models?.length === 0 || entry.efforts?.length === 0)}>{t('apiTokens.edit.save')}</Button>
    </div>
  </form>
}
