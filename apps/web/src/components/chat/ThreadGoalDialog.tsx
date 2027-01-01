import { useId, useState } from 'react'
import { GOAL_OBJECTIVE_LIMIT, type ThreadGoalBody, type ThreadGoalDto } from '@sillage/protocol'
import { goalUsage } from '../../lib/chat-fold'
import { useThreadGoal } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { Button, ConfirmDialog, Field, FieldLabel, InfoHint, PageNotice, TextArea, inputClass } from '../ui'
import * as Sheet from '../ui/Sheet'

export interface GoalProps {
  conversationId: string
  threadId: string
  onClose: () => void
}

interface Draft {
  key: string
  objective: string
  budget: string
}

export function ThreadGoalDialog({ conversationId, threadId, onClose }: GoalProps) {
  const t = useTranslate()
  const { query, change } = useThreadGoal(conversationId, threadId)
  const goal = query.data
  const error = query.error ?? change.error
  const [draft, setDraft] = useState<Draft | null>(null)
  // Saving leaves the dialog open. Only edits to the current goal can be discarded,
  // and a failed request must not lose the objective when reloading the same state.
  const key = goal ? [goal.createdAt, goal.status, goal.tokenBudget, goal.objective].join('/') : 'new'
  const budget = goal?.tokenBudget?.toString() ?? ''
  const fields = draft?.key === key ? draft : { key, objective: '', budget }
  const dirty = Boolean(fields.objective.trim()) || fields.budget.trim() !== budget
  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open && !change.isPending) onClose() }}>
      <Sheet.Content width="form" busy={change.isPending} dirty={dirty}>
        <Sheet.Header title={t('goal.title')} hint={t('goal.hint')} busy={change.isPending} />
        {error ? (
          <Sheet.Body>
            <PageNotice box tone="critical" action={<Button size="low" variant="secondary" busy={query.isFetching}
              onClick={() => { change.reset(); void query.refetch() }}>{t('goal.reload')}</Button>}>
              {error.message}
            </PageNotice>
          </Sheet.Body>
        ) : goal === undefined ? (
          <Sheet.Body><span role="status" className="text-sm text-ink-soft">{t('goal.loading')}</span></Sheet.Body>
        ) : (
          <GoalEditor key={key} threadId={threadId} goal={goal} fields={fields} edit={setDraft}
            save={body => change.mutate(body, { onSuccess: () => setDraft(null) })} busy={change.isPending} />
        )}
      </Sheet.Content>
    </Sheet.Root>
  )
}

function GoalEditor({ threadId, goal, fields, edit, save, busy }: {
  fields: Draft
  edit: (fields: Draft) => void
  threadId: string
  goal: ThreadGoalDto | null
  save: (body: Exclude<ThreadGoalBody, { action: 'get' }>) => void
  busy: boolean
}) {
  const t = useTranslate()
  const id = useId()
  const { objective, budget } = fields
  const [confirm, setConfirm] = useState<'clear' | 'unlimited' | null>(null)
  const active = goal?.status === 'active'
  const editable = !active && goal?.status !== 'complete'
  const tokenBudget = budget.trim() === '' ? null : Number(budget)
  const problem = tokenBudget === null ? undefined
    : !/^\d+$/.test(budget.trim()) || !Number.isSafeInteger(tokenBudget) || tokenBudget < 1 ? t('goal.invalidBudget')
    : goal && tokenBudget <= goal.tokensUsed ? t('error.goal_budget_spent') : undefined
  const resume = t(goal?.tokensUsed ? 'goal.resume' : 'goal.start')
  const submit = () => {
    if (!goal) save({ action: 'create', threadId, objective: objective.trim(), tokenBudget })
    else if (active) save({ action: 'pause', expected: goal })
    else if (tokenBudget === null) setConfirm('unlimited')
    else save({ action: 'resume', expected: goal, tokenBudget })
  }

  return <>
    <Sheet.Body className="flex flex-col gap-4">
      {goal ? (
        <div className="flex flex-col gap-2">
          <div className="whitespace-pre-wrap text-sm text-ink [overflow-wrap:anywhere]">{goal.objective}</div>
          <div role="status" className="flex flex-wrap justify-between gap-2 text-xs text-ink-soft">
            <span className="first-letter:uppercase">{t(`codex.goal.status.${goal.status}`)}</span>
            <span className="tabular-nums">{goalUsage(goal.tokensUsed, goal.tokenBudget)}</span>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={id}>{t('goal.objective')}</FieldLabel>
          <TextArea autoFocus id={id} rows={4} maxLength={GOAL_OBJECTIVE_LIMIT} disabled={busy}
            value={objective} onChange={(event) => edit({ ...fields, objective: event.target.value })} phoneClassName={inputClass + ' w-full py-2'} />
        </div>
      )}
      {editable ? (
        <Field kind="number" label={t('goal.budget')} optional={t('common.optional')}
          trailing={<InfoHint label={t('goal.budget')}>{t('goal.budgetHint')}</InfoHint>}
          placeholder={t('goal.unlimited')} value={budget} error={problem} disabled={busy}
          onChange={(event) => edit({ ...fields, budget: event.target.value })} />
      ) : null}
    </Sheet.Body>
    <Sheet.Footer>
      {goal && !active ? (
        <Button variant="danger" disabled={busy} onClick={() => setConfirm('clear')}>{t('goal.clear')}</Button>
      ) : null}
      {editable || active ? (
        <Button busy={busy} disabled={editable && (!!problem || (!goal && !objective.trim()))} onClick={submit}>
          {!goal ? t('goal.create') : active ? t('goal.pause') : resume}
        </Button>
      ) : <Sheet.Close asChild><Button variant="secondary">{t('common.close')}</Button></Sheet.Close>}
    </Sheet.Footer>
    {confirm && goal ? (
      <ConfirmDialog open onOpenChange={(open) => { if (!open) setConfirm(null) }} busy={busy}
        title={t(confirm === 'clear' ? 'goal.clearTitle' : 'goal.unlimitedTitle')}
        tone={confirm === 'clear' ? 'critical' : 'accent'}
        confirmLabel={confirm === 'clear' ? t('goal.clear') : resume}
        onConfirm={() => save(confirm === 'clear'
          ? { action: 'clear', expected: goal }
          : { action: 'resume', expected: goal, tokenBudget: null })}>
        {t(confirm === 'clear' ? 'goal.clearHint' : 'goal.unlimitedHint')}
      </ConfirmDialog>
    ) : null}
  </>
}
