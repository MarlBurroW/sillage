import { HANDOFF_BUDGETS, conversationPath, type AgentKind } from '@sillage/protocol'
import { useState, type ReactNode } from 'react'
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
type Budget = typeof HANDOFF_BUDGETS[number]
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
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const others = useAgentList().filter((candidate) => candidate !== source.agent)
  const choice = useAgentChoice(source, others, open)
  const { agent, blocked } = choice

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const confirm = async (budget: Budget) => {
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
    <HandoffForm open={open} onOpenChange={onOpenChange} busy={busy} disabled={blocked !== null} error={error}
      origin={null} sourceLabel={agentLabel(source.agent)} targetLabel={agentLabel(agent)}
      agent={agent} options={choice.agentOptions.map(option => ({ ...option, tone: agentMeta(option.value).brand }))}
      onAgent={choice.selectAgent} onConfirm={budget => void confirm(budget)}>
      {blocked ? <Banner>{blocked}</Banner> : null}
      <ModelChoice choice={choice} />
      <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={open && choice.usable} />
    </HandoffForm>
  )
}

/** Both launchers get all choices, labels and availability from their own machine. */
export function HandoffForm({ open, onOpenChange, busy, disabled, error, sourceLabel, targetLabel,
  origin, agent, options, onAgent, onConfirm, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  disabled: boolean
  error?: string | null
  sourceLabel: string
  targetLabel: string
  origin: ReactNode
  agent: AgentKind | null
  options: { value: AgentKind; label: string; icon: ReactNode; hint?: string; tone?: string | null }[]
  onAgent: (next: AgentKind) => void
  onConfirm: (budget: Budget) => void
  children: ReactNode
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [budget, setBudget] = useState<Budget>(DEFAULT_BUDGET)
  const budgetOptions = HANDOFF_BUDGETS.map((value) => ({
    value: String(value),
    label: t('conversation.handoff.budget.option', { count: Math.round(value / 1000) }),
    hint: value === DEFAULT_BUDGET ? t('conversation.handoff.budget.default') : undefined,
  }))

  return (
    <Sheet.Root open={open} onOpenChange={next => { if (!busy) onOpenChange(next) }}>
      <Sheet.Content width={phone ? '28rem' : 'form'} busy={busy}>
        <Sheet.Header title={t('conversation.handoff.title')} busy={busy} hint={<>
          {t('conversation.handoff.description', { agent: sourceLabel })}
          {phone && <p className="mt-2">{t('conversation.handoff.budget.hint')}</p>}
        </>} />
        <Sheet.Body className="flex flex-col gap-3 roomy:gap-4">
          <Sheet.Description className="text-sm text-ink-soft">
            {t('conversation.handoff.short')}
          </Sheet.Description>

          {origin}
          <div className="flex flex-col gap-3 roomy:gap-4" inert={busy}>
            {agent && (phone ? <ChoiceList
              label={t('conversation.handoff.agent')}
              value={agent}
              options={options}
              onChange={onAgent}
            /> : (
              <div>
                <FieldLabel>{t('conversation.handoff.agent')}</FieldLabel>
                <Pills data-first="" label={t('conversation.handoff.agent')} value={agent} onChange={onAgent}
                  pills={options.map((option) => ({ value: option.value, label: option.label, mark: option.icon, tone: option.tone ?? undefined, facts: [option.hint] }))} />
              </div>
            ))}
            {children}
          </div>

          {agent && (phone ? <Select
            label={t('conversation.handoff.budget.label')}
            value={String(budget)}
            options={budgetOptions}
            onChange={(value) => setBudget(Number(value) as Budget)}
          /> : (
            <div>
              <FieldLabel hint={t('conversation.handoff.budget.hint')}>{t('conversation.handoff.budget.label')}</FieldLabel>
              <Segmented fill label={t('conversation.handoff.budget.label')} value={String(budget)} onChange={(value) => setBudget(Number(value) as Budget)}
                options={budgetOptions.map(({ value, label, hint }) => ({ value, label: hint ? `${label}, ${hint}` : label, text: `${Math.round(Number(value) / 1000)}k` }))} />
            </div>
          ))}

          {error ? <Banner tone="critical">{error}</Banner> : null}

        </Sheet.Body>
        <Sheet.Footer>
          <Sheet.Close asChild>
            <Button variant="ghost">{t('dialog.cancel')}</Button>
          </Sheet.Close>
          {/* A long name is cut here, whole in the list above: it would push Cancel out of the window. */}
          {agent && <Button variant="primary" className="min-w-0" disabled={busy || disabled} onClick={() => onConfirm(budget)}>
            <span className="truncate">{busy ? t('conversation.handoff.running') : t('conversation.handoff.action', { agent: targetLabel })}</span>
          </Button>}
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
