import { useMemo } from 'react'
import { builtinAgentSchema, type AgentConfig, type AgentKind } from '@sillage/protocol'
import { agentMeta } from '../lib/agent-identities'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { AccountChoice } from './chat/AccountChoice'
import { ModelChoice, useAgentChoice } from './chat/agent-choice'
import { FormDialog } from './settings/SettingsKit'
import { Banner, Button, ChoiceList, PageNotice } from './ui'
import * as Sheet from './ui/Sheet'

/** Who reads the change. Always asked: writing a guide spends quota, so nothing starts one on its own. */
export function ReviewLaunchDialog({ projectId, preferred, error, busy, onLaunch, onClose }: {
  projectId: string | null
  /** The CLI offered first. */
  preferred: AgentKind | null
  error: Error | null
  busy: boolean
  onLaunch: (config: AgentConfig) => void
  onClose: () => void
}) {
  const t = useTranslate()
  // Not an agent an administrator added, which nothing keeps from writing.
  const agents = useMemo(() => [...builtinAgentSchema.options].sort((a, b) => Number(b === preferred) - Number(a === preferred)), [preferred])
  const choice = useAgentChoice({ projectId }, agents, true)

  if (!usePhoneLayout()) return (
    <FormDialog open onOpenChange={(next) => { if (!next) onClose() }} title={t('review.title')} submitLabel={t('review.launch.action')}
      busy={busy} submitDisabled={choice.blocked !== null} onSubmit={() => onLaunch(choice.launchConfig)}>
      {/* Six names, side by side: what each is needs no line here, why one cannot serve does. */}
      <ChoiceList across wrapHints label={t('review.launch.agent')} explain={t('review.launch.hint')} value={choice.agent} onChange={choice.selectAgent}
        options={choice.agentOptions.map((option) => (option.hint === agentMeta(option.value).blurb ? { ...option, hint: undefined } : option))} />
      {choice.blocked ? <PageNotice box>{choice.blocked}</PageNotice> : null}
      <ModelChoice choice={choice} />
      <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={choice.usable} />
      {error ? <PageNotice box tone="critical">{error.message}</PageNotice> : null}
    </FormDialog>
  )
  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content width="28rem">
        <Sheet.Header title={t('review.title')} hint={t('review.launch.hint')} />
        <Sheet.Body className="flex flex-col gap-3">
          <ChoiceList label={t('review.launch.agent')} value={choice.agent} options={choice.agentOptions} onChange={choice.selectAgent} />
          {choice.blocked ? <Banner>{choice.blocked}</Banner> : null}
          <ModelChoice choice={choice} />
          <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={choice.usable} />

          {error ? <Banner tone="critical">{error.message}</Banner> : null}
        </Sheet.Body>
        <Sheet.Footer>
          <Sheet.Close asChild>
            <Button variant="ghost">{t('dialog.cancel')}</Button>
          </Sheet.Close>
          <Button
            variant="primary"
            busy={busy}
            disabled={choice.blocked !== null}
            onClick={() => onLaunch(choice.launchConfig)}
          >
            {t('review.launch.action')}
          </Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
