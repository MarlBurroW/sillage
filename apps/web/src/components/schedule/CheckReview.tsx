import { FlaskConical, ShieldCheck } from 'lucide-react'
import type { ScheduleCheckResultDto, ScheduleCheckVerdict, ScheduledTaskDto } from '@sillage/protocol'
import { Badge, Banner, Button, ClampedBlock, ConfirmDialog } from '../ui'
import { formatDuration } from '../../lib/format'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { useApproveScheduleCheck, useTestScheduleCheck } from '../../lib/schedules'

/*
 * Reviewing a check script, apart from the form that edits it (CheckSection): the approval dialog
 * opens from tool calls in every thread, and importing it from the form pulled the script editor,
 * and CodeMirror with it, into the main bundle. A review shows the text in a <pre>.
 */
const VERDICT_LABELS: Record<ScheduleCheckVerdict, MessageKey> = {
  launch: 'schedule.check.verdict.launch',
  skip: 'schedule.check.verdict.skip',
  notify: 'schedule.check.verdict.notify',
  error: 'schedule.check.verdict.error',
}

const VERDICT_TONES: Record<ScheduleCheckVerdict, 'positive' | 'neutral' | 'critical'> = {
  launch: 'positive',
  skip: 'neutral',
  notify: 'positive',
  error: 'critical',
}

/** Trial verdict and both outputs unchanged. */
export function CheckResult({ result }: { result: ScheduleCheckResultDto }) {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3" data-check-result={result.verdict}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-faint">
        <Badge tone={VERDICT_TONES[result.verdict]}>{t(VERDICT_LABELS[result.verdict])}</Badge>
        <span>
          {result.timedOut
            ? t('schedule.check.timedOut')
            : t('schedule.check.exitCode', { code: result.exitCode ?? '—' })}
        </span>
        <span>· {formatDuration(result.durationMs)}</span>
      </div>
      <Output label={t('schedule.check.stdout')} text={result.stdout} empty={t('schedule.check.emptyOutput')} />
      {result.stderr.trim() ? <Output label={t('schedule.check.stderr')} text={result.stderr} /> : null}
    </div>
  )
}

function Output({ label, text, empty }: { label: string; text: string; empty?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      <ClampedBlock max="12rem" title={label} className="rounded bg-sunken px-2.5 py-2 font-mono text-xs text-ink-soft">
        <pre className="[font:inherit] whitespace-pre-wrap">{text.trim() ? text : <span className="text-ink-faint">{empty}</span>}</pre>
      </ClampedBlock>
    </div>
  )
}

/** Agent-proposed script to review and test before approval. */
function CheckReview({
  projectId,
  taskId,
  script,
  timeoutSeconds,
}: {
  projectId: string | null
  taskId: string
  script: string
  timeoutSeconds: number
}) {
  const t = useTranslate()
  const test = useTestScheduleCheck(projectId)
  return (
    <div className="flex flex-col gap-2">
      <ClampedBlock max="16rem" title={t('schedule.fact.check')} className="rounded bg-sunken px-2.5 py-2 font-mono text-xs text-ink"><pre className="[font:inherit] whitespace-pre-wrap">{script}</pre></ClampedBlock>
      <div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={<FlaskConical size={14} />}
          disabled={test.isPending}
          onClick={() => test.mutate({ script, timeoutSeconds, taskId })}
        >
          {t(test.isPending ? 'schedule.check.testing' : 'schedule.check.test')}
        </Button>
      </div>
      {test.isError ? <Banner>{test.error.message}</Banner> : null}
      {test.data ? <CheckResult result={test.data} /> : null}
      <p className="flex items-start gap-1.5 text-xs text-ink-faint">
        <ShieldCheck size={13} className="mt-0.5 shrink-0" />
        {t('schedule.check.reviewHint')}
      </p>
    </div>
  )
}

/**
 * Agent script approval: text, trial, and a button approving exactly that text. Opened from task
 * cards or schedule_task calls in conversations.
 */
export function CheckApprovalDialog({
  task,
  open,
  onOpenChange,
}: {
  task: ScheduledTaskDto
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslate()
  const approve = useApproveScheduleCheck()
  const check = task.check
  if (!check) return null
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('schedule.check.reviewTitle', { name: task.name })}
      confirmLabel={t('schedule.check.approve')}
      busy={approve.isPending}
      onConfirm={() => approve.mutate({ id: task.id, script: check.script }, { onSuccess: () => onOpenChange(false) })}
    >
      <CheckReview projectId={task.projectId} taskId={task.id} script={check.script} timeoutSeconds={check.timeoutSeconds} />
      {approve.isError ? <Banner>{approve.error.message}</Banner> : null}
    </ConfirmDialog>
  )
}
