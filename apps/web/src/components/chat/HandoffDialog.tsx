import { conversationPath } from '@sillage/protocol'
import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  agentKindSchema,
  type ConversationDto,
} from '@sillage/protocol'
import { AGENT_LABELS } from '../AgentIcon'
import { handoffConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { Banner, Button, ChoiceList, IconButton, Select, cx } from '../ui'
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
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const others = agentKindSchema.options.filter((candidate) => candidate !== source.agent)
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
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          className={cx(
            'surface fixed top-1/2 left-1/2 z-50 max-h-[85dvh] w-[min(28rem,92vw)] -translate-x-1/2 -translate-y-1/2',
            'flex flex-col gap-3 overflow-y-auto rounded-lg border border-line p-4 shadow-pop',
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="text-[0.9375rem] font-semibold tracking-tight">
              {t('conversation.handoff.title')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label={t('common.close')}><X size={18} /></IconButton>
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-ink-soft">
            {t('conversation.handoff.description', { agent: AGENT_LABELS[source.agent] })}
          </Dialog.Description>

          <ChoiceList
            label={t('conversation.handoff.agent')}
            value={agent}
            options={choice.agentOptions}
            onChange={choice.selectAgent}
          />
          {blocked ? <Banner>{blocked}</Banner> : null}

          <ModelChoice choice={choice} />

          <AccountChoice config={choice.config} onChange={choice.setConfig} enabled={open && choice.usable} />

          <Select
            label={t('conversation.handoff.budget.label')}
            value={String(budget)}
            options={budgetOptions}
            onChange={(value) => setBudget(Number(value))}
          />
          <p className="text-xs text-ink-faint">{t('conversation.handoff.budget.hint')}</p>

          {error ? <Banner tone="critical">{error}</Banner> : null}

          <div className="mt-1 flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="ghost">{t('dialog.cancel')}</Button>
            </Dialog.Close>
            <Button variant="primary" disabled={busy || blocked !== null} onClick={() => void confirm()}>
              {busy ? t('conversation.handoff.running') : t('conversation.handoff.action', { agent: AGENT_LABELS[agent] })}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
