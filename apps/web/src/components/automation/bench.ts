import { conversationPath, type AutomationDeliveryDto, type AutomationTemplateId, type DeliveryVerdict } from '@sillage/protocol'
import { automationSamples } from '../../lib/automation-samples'
import { relativeDate } from '../../lib/dates'
import type { MessageKey, useTranslate } from '../../lib/i18n'
import type { WebhookEditorModel } from './use-webhook-editor'

type Translate = ReturnType<typeof useTranslate>
type VerdictTone = 'neutral' | 'accent' | 'positive' | 'caution' | 'critical'

/** What became of a call: its word and how much it matters. */
export const VERDICTS: Record<DeliveryVerdict, { label: MessageKey; tone: VerdictTone }> = {
  launched: { label: 'automation.verdict.launched', tone: 'positive' },
  queued: { label: 'automation.verdict.queued', tone: 'accent' },
  coalesced: { label: 'automation.verdict.coalesced', tone: 'neutral' },
  busy: { label: 'automation.verdict.busy', tone: 'neutral' },
  filtered: { label: 'automation.verdict.filtered', tone: 'neutral' },
  script_skipped: { label: 'automation.verdict.scriptSkipped', tone: 'neutral' },
  script_error: { label: 'automation.verdict.scriptError', tone: 'critical' },
  duplicate: { label: 'automation.verdict.duplicate', tone: 'neutral' },
  unauthorized: { label: 'automation.verdict.unauthorized', tone: 'critical' },
  chain_refused: { label: 'automation.verdict.chainRefused', tone: 'caution' },
  circuit_open: { label: 'automation.verdict.circuitOpen', tone: 'critical' },
  disabled: { label: 'automation.verdict.disabled', tone: 'neutral' },
  launch_failed: { label: 'automation.verdict.launchFailed', tone: 'critical' },
}

/** A refused call was not kept: there is nothing of it to put on the bench, nor to send again. */
export const refusedCall = (row: AutomationDeliveryDto) => row.verdict === 'unauthorized'

export const callName = (row: AutomationDeliveryDto, t: Translate) => row.summary ?? t('automation.deliveries.unnamed')

export const callSession = (row: AutomationDeliveryDto, projectId: string | null) =>
  row.conversationId ? conversationPath({ projectId, id: row.conversationId }) : null

/** What the bench can hold: the last calls received, then the examples, the template's own first. */
export function benchChoices(deliveries: AutomationDeliveryDto[], template: AutomationTemplateId | null, t: Translate): { value: string; label: string }[] {
  const samples = automationSamples()
  const own = (sample: (typeof samples)[number]) => Boolean(template && sample.templates.includes(template))
  return [
    ...deliveries.filter((row) => !refusedCall(row)).slice(0, 15).map((row) => ({
      value: `delivery:${row.id}`,
      label: t('automation.bench.received', { summary: callName(row, t), when: relativeDate(row.receivedAt) }),
    })),
    ...[...samples.filter(own), ...samples.filter((sample) => !own(sample))].map((sample) => ({ value: `sample:${sample.id}`, label: t('automation.bench.example', { name: t(sample.label) }) })),
  ]
}

/** The call on the bench as one value of that list, and how to change it: choosing the same one again gives it back as it came. */
export function benchChoice({ bench, loadSample, loadDelivery }: Pick<WebhookEditorModel, 'bench' | 'loadSample' | 'loadDelivery'>) {
  const value = `${bench.source.kind}:${bench.source.id}`
  const choose = (next: string) => {
    const [kind, id] = next.split(':') as ['sample' | 'delivery', string]
    if (kind === 'sample') loadSample(id)
    else loadDelivery(id)
  }
  return { value, choose }
}

/** Variables the call has no value for: still written as they are in what the session would read. */
export const missingPaths = (prompt: string) => [...new Set([...prompt.matchAll(/\{\{\s*([\w.*-]+)\s*\}\}/g)].map((match) => match[1]!))]
