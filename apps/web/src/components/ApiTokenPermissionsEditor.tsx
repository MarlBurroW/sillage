import { withEffort, type ApiTokenDto } from '@sillage/protocol'
import { McpPermissions } from './McpPermissions'
import { ApiExecutionPolicyEditor } from './ApiExecutionPolicyEditor'
import { useKeyLimits } from './settings/api-key-form'
import { Banner, Button, InfoHint, Select } from './ui'
import { agentLabel } from '../lib/agent-identities'
import { effortLabel } from '../lib/agents'
import { useTranslate } from '../lib/i18n'

/** Editing limits keeps the secret and preserves unrelated CLI safeguards. */
export function ApiTokenPermissionsEditor({ token, onDone }: { token: ApiTokenDto; onDone: () => void }) {
  const t = useTranslate()
  const { update, permissions, setPermissions, delegate, policy, changePolicy, config, setConfig, pickAgent, rule, models, modelValues, efforts, effortValues, effort, valid, submit } = useKeyLimits(token, onDone)
  // Shown in a settings window, whose title carries the explanation of when changes apply.
  return <form className="flex flex-col gap-5" onSubmit={(event) => {
    event.preventDefault()
    if (valid) submit()
  }}>
    {permissions && <McpPermissions value={permissions} onChange={setPermissions} disabled={update.isPending} />}
    {delegate && <ApiExecutionPolicyEditor value={policy} onChange={changePolicy} builtinsOnly={!!permissions} />}
    {delegate && policy.agents.length > 0 && <fieldset className="min-w-0 space-y-3">
      <legend className="flex items-center gap-0.5 text-sm font-semibold">
        {t('apiTokens.defaults.title')}
        <InfoHint label={t('apiTokens.defaults.title')} size={13}>{t('apiTokens.defaults.hint')}</InfoHint>
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={t('apiTokens.agent.label')} value={config.agent} options={policy.agents.map((entry) => ({ value: entry.agent, label: agentLabel(entry.agent) }))}
          onChange={pickAgent} />
        <Select label={t('apiTokens.model.label')} value={config.model} onChange={(model) => setConfig({ ...config, model })}
          options={[...(!rule?.models ? [{ value: '', label: t('apiTokens.model.default') }] : []), ...[...new Set([...modelValues, ...(config.model ? [config.model] : [])])].map((value) => ({ value, label: models.find((model) => model.value === value)?.displayName ?? value }))]} />
        <Select label={t('apiTokens.effort.label')} value={effort} onChange={(value) => setConfig(withEffort(config, value))}
          options={[...(!rule?.efforts && config.agent !== 'claude' ? [{ value: '', label: t('apiTokens.effort.default') }] : []), ...[...new Set([...effortValues, ...(effort ? [effort] : [])])].map((value) => ({ value, label: effortLabel(t, efforts.find((entry) => entry.value === value) ?? { value, label: value, hint: null }) }))]} />
      </div>
    </fieldset>}
    {update.error ? <Banner>{update.error.message}</Banner> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" variant="ghost" onClick={onDone}>{t('common.cancel')}</Button>
      <Button type="submit" size="sm" disabled={update.isPending || !valid}>{t('apiTokens.edit.save')}</Button>
    </div>
  </form>
}
