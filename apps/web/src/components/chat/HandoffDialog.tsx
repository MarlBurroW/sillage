import { conversationPath } from '@sillage/protocol'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { ConversationDto } from '@sillage/protocol'
import { agentLabel, agentMeta, useAgentList } from '../../lib/agent-identities'
import { handoffConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Pills } from '../start/Pills'
import { Banner, Button, ChoiceList, FieldLabel, Segmented, Select } from '../ui'
import * as Sheet from '../ui/Sheet'
import { AccountChoice } from './AccountChoice'
import { ModelChoice, useAgentChoice } from './agent-choice'
import { queryKeys } from '../../lib/query-keys'

/**
 * Continue with another CLI using draft-equivalent CLI/model/account choices. Omit current CLI
 * because forking serves that purpose. Configure transfer extent only here when users know whether
 * continuation needs the whole thread or just its end.
 */

/** Token budgets with default centered and server bounds at ends. */
const BUDGETS = [8_000, 16_000, 32_000, 64_000] as const
const DEFAULT_BUDGET = 16_000

export function HandoffDialog({
  open,
  onOpenChange,
  source,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: ConversationDto
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const others = useAgentList().filter((candidate) => candidate !== source.agent)
  const choice = useAgentChoice(source, others, open)
  const { agent, blocked } = choice

  const [budget, setBudget] = useState<number>(DEFAULT_BUDGET)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const budgetOptions = BUDGETS.map((value) => ({
    value: String(value),
    label: t('conversation.handoff.budget.option', { count: Math.round(value / 1000) }),
    hint: value === DEFAULT_BUDGET ? t('conversation.handoff.budget.default') : undefined,
  }))

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      const created = await handoffConversation(source.id, {
        agent,
        config: choice.launchConfig,
        budgetTokens: budget,
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      onOpenChange(false)
      navigate(conversationPath(created))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('conversation.handoff.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width={phone ? '28rem' : 'form'} busy={busy}>
        <Sheet.Header title={t('conversation.handoff.title')} busy={busy} hint={phone ? undefined : t('conversation.handoff.description', { agent: agentLabel(source.agent) })} />
        <Sheet.Body className="flex flex-col gap-3 roomy:gap-4">
          <Sheet.Description className="text-sm text-ink-soft">
            {phone ? t('conversation.handoff.description', { agent: agentLabel(source.agent) }) : t('conversation.handoff.short')}
          </Sheet.Description>

          {phone ? <ChoiceList
            label={t('conversation.handoff.agent')}
            value={agent}
            options={choice.agentOptions}
            onChange={choice.selectAgent}
          /> : (
            <div>
              <FieldLabel>{t('conversation.handoff.agent')}</FieldLabel>
              <Pills data-first="" label={t('conversation.handoff.agent')} value={agent} onChange={choice.selectAgent}
                pills={choice.agentOptions.map((option) => ({ value: option.value, label: option.label, mark: option.icon, tone: agentMeta(option.value).brand ?? undefined, facts: [option.hint] }))} />
            </div>
          )}
          {blocked ? <Banner>{blocked}</Banner> : null}

          <ModelChoice choice={choice} />

          <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={open && choice.usable} />

          {phone ? <><Select
            label={t('conversation.handoff.budget.label')}
            value={String(budget)}
            options={budgetOptions}
            onChange={(value) => setBudget(Number(value))}
          />
          <p className="text-xs text-ink-faint">{t('conversation.handoff.budget.hint')}</p></> : (
            <div>
              <FieldLabel hint={t('conversation.handoff.budget.hint')}>{t('conversation.handoff.budget.label')}</FieldLabel>
              <Segmented fill label={t('conversation.handoff.budget.label')} value={String(budget)} onChange={(value) => setBudget(Number(value))}
                options={budgetOptions.map(({ value, label, hint }) => ({ value, label: hint ? `${label}, ${hint}` : label, text: `${Math.round(Number(value) / 1000)}k` }))} />
            </div>
          )}

          {error ? <Banner tone="critical">{error}</Banner> : null}

        </Sheet.Body>
        <Sheet.Footer>
          <Sheet.Close asChild>
            <Button variant="ghost">{t('dialog.cancel')}</Button>
          </Sheet.Close>
          {/* A long name is cut here, whole in the list above: it would push Cancel out of the window. */}
          <Button variant="primary" className="min-w-0" disabled={busy || blocked !== null} onClick={() => void confirm()}>
            <span className="truncate">{busy ? t('conversation.handoff.running') : t('conversation.handoff.action', { agent: agentLabel(agent) })}</span>
          </Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
