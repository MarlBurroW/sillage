import type { ScheduleRunStatus, ScheduledRunDto, ScheduledTaskDto } from '@sillage/protocol'
import { cronToHuman } from '../../lib/cron'
import { formatDuration } from '../../lib/format'
import { locale, translate, type MessageKey } from '../../lib/i18n'
import { describeCadence } from '../../lib/schedules'

/** A run in one word, the same in a square's tooltip and in the list of runs. */
export const RUN_WORDS: Record<ScheduleRunStatus, MessageKey> = {
  checking: 'automations.run.checking',
  running: 'automations.run.running',
  succeeded: 'automations.run.succeeded',
  failed: 'automations.run.failed',
  timed_out: 'automations.run.timed_out',
  skipped: 'automations.run.skipped',
  notified: 'automations.run.notified',
}

/** Why it was skipped, cut off or failed. A check that found nothing to do is no anomaly, unlike an overlap. */
export function runReason(run: ScheduledRunDto): string | null {
  return run.error ?? (run.status === 'skipped' && run.check ? translate('automations.run.nothing') : null)
}

export const runLength = (run: ScheduledRunDto) => (run.finishedAt === null ? null : formatDuration(Math.max(0, run.finishedAt - run.startedAt)))

/** Which service calls it, when its settings say so. */
export function webhookService({ template, verification, conditions }: Pick<NonNullable<ScheduledTaskDto['webhook']>, 'template' | 'verification' | 'conditions'>): 'github' | 'gitlab' | null {
  const header = verification.kind === 'none' ? '' : verification.header
  const says = (service: string) => template?.startsWith(service) || header.includes(service) || conditions.rules.some((rule) => rule.path.startsWith(`headers.x-${service}`))
  return says('gitlab') ? 'gitlab' : says('github') || header.startsWith('x-hub-') ? 'github' : null
}

export function webhookWords(webhook: NonNullable<ScheduledTaskDto['webhook']>): string {
  const service = webhookService(webhook)
  return translate(service ? `automations.webhook.${service}` : 'automation.badge.webhook')
}

/** When an automation starts, in one sentence. */
export const taskCadence = (task: ScheduledTaskDto) =>
  task.webhook ? webhookWords(task.webhook) : describeCadence(task.cadence, (expression) => cronToHuman(expression, locale()))
