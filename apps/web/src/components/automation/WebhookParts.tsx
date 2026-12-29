import { Bot, Braces, Eye, EyeOff, Gauge, Hourglass, IdCard, KeyRound, Layers, Link as LinkIcon, MessageCircleQuestion, RefreshCw, ShieldCheck, Stamp, Tag as TagIcon, Target, TextCursorInput, Timer } from 'lucide-react'
import { useId, useState } from 'react'
import {
  MAX_AUTOMATION_RUNS_PER_HOUR,
  MAX_DECISION_HOURS,
  MAX_SCHEDULE_DURATION_MINUTES,
  MIN_SCHEDULE_DURATION_MINUTES,
  type ScheduleOverlapPolicy,
  type WebhookVerification,
} from '@sillage/protocol'
import { useConversationAgent } from '../../lib/agents'
import { startingConfig } from '../../lib/card-launch'
import { useTranslate } from '../../lib/i18n'
import { useUserSettings } from '../../lib/user-settings'
import { AgentSelect } from '../AgentSelect'
import { useAgentSettings } from '../chat/agent-settings'
import { SettingLine } from '../schedule/GroupField'
import { webhookService } from '../schedule/run-words'
import { settingOrder } from '../schedule/setting-order'
import { mayWaitForSomeone } from '../schedule/waits'
import { Button, ConfirmDialog, CopyKey, FieldError, FieldRow, IconButton, Input, ListCard, ListCards, ListRow, NumberField, RowBelow, RowCause, Segmented, Select, Switch, TextArea } from '../ui'
import { ConditionLines } from './ConditionLines'
import { ScriptEditor } from './ScriptEditor'
import { useWebhookAddress } from './use-webhook-address'
import type { WebhookEditorModel } from './use-webhook-editor'

/** The parts of a webhook's settings, each one under its tab of the strip. */
interface PartProps { editor: WebhookEditorModel }


export function ConnectionPart({ editor }: PartProps) {
  const t = useTranslate()
  const { webhook, patch } = editor
  const { url, verification, setKind, secret, reveal, hide, take, revealing, rotate, rotating, error } = useWebhookAddress(editor)
  const [asking, setAsking] = useState(false)
  const service = webhookService({ ...webhook, verification })
  return (
    <ListCards>
      <ListCard title={t(`automations.hook.at.${service ?? 'other'}`)}>
        <ListRow icon={<LinkIcon size={16} />} title={t('automations.hook.address')} hint={t(service === 'github' ? 'automation.address.githubHelp' : 'automation.step.connectHint')}
          value={<code data-hook-url="" data-selectable="" className="hook-value">{url}</code>}
          trailing={<CopyKey label={t('automations.hook.address.copy')} text={url} />} />
        {verification.kind === 'none' ? null : (
          <ListRow icon={<KeyRound size={16} />} title={t('automation.address.secret')}
            value={<code data-hook-secret={secret ? 'shown' : 'hidden'} data-selectable="" className="hook-value">{secret ?? '•'.repeat(12)}</code>}
            trailing={<>
              <IconButton size="sm" label={t(secret ? 'automations.hook.secret.hide' : 'automation.address.reveal')} disabled={revealing} onClick={secret ? hide : reveal}>{secret ? <EyeOff size={16} /> : <Eye size={16} />}</IconButton>
              <CopyKey label={t('automation.address.copySecret')} text={take} />
            </>} />
        )}
        <ListRow icon={<RefreshCw size={16} />} title={t('automation.address.rotate')} detail={t('automations.hook.rotate.detail')}
          trailing={<Button size="sm" variant="secondary" data-hook-rotate="" onClick={() => setAsking(true)}>{t('automations.hook.rotate')}</Button>} />
        {error ? <RowBelow><RowCause live tone="critical">{error.message}</RowCause></RowBelow> : null}
      </ListCard>
      <ListCard title={t('automation.address.verification')}>
        <FieldRow icon={<ShieldCheck size={16} />} label={t('automations.hook.method')}>
          <Select<WebhookVerification['kind']> value={verification.kind} onChange={setKind} options={[
            { value: 'hmac', label: t('automation.verification.hmac'), hint: t('automation.verification.hmacHint') },
            { value: 'token', label: t('automation.verification.token'), hint: t('automation.verification.tokenHint') },
            { value: 'none', label: t('automation.verification.none'), hint: t('automation.verification.noneHint') },
          ]} />
        </FieldRow>
        {verification.kind === 'none' ? <RowBelow><RowCause>{t('automation.verification.noneWarning')}</RowCause></RowBelow> : (
          <FieldRow icon={<TagIcon size={16} />} label={t('automation.verification.header')}>
            <CodeInput value={verification.header} onText={(header) => patch({ verification: { ...verification, header: header.toLowerCase() } })} />
          </FieldRow>
        )}
        {verification.kind === 'hmac' ? (
          <FieldRow icon={<TextCursorInput size={16} />} label={t('automation.verification.prefix')}>
            <CodeInput value={verification.prefix} onText={(prefix) => patch({ verification: { ...verification, prefix } })} />
          </FieldRow>
        ) : null}
      </ListCard>
      <ConfirmDialog open={asking} onOpenChange={setAsking} tone="critical" title={t('automation.address.rotateTitle')} confirmLabel={t('automation.address.rotateConfirm')} busy={rotating} onConfirm={() => rotate(() => setAsking(false))}>
        <p>{t('automation.address.rotateBody')}</p>
      </ConfirmDialog>
    </ListCards>
  )
}

/** A path, a header: read by a machine. */
function CodeInput({ value, placeholder, onText }: { value: string; placeholder?: string; onText: (text: string) => void }) {
  return <Input kind="code" className="font-mono pointer-fine:text-13!" value={value} placeholder={placeholder} onChange={(event) => onText(event.target.value)} />
}

export function TriggerPart({ editor }: PartProps) {
  const t = useTranslate()
  const { settings: { conditions, script }, patch, results, event, triggerRef } = editor
  const written = script.trim() !== ''
  return (
    <div ref={triggerRef}>
      <ListCards>
        <ConditionLines conditions={conditions} results={results} event={event} onChange={(next) => patch({ conditions: next })} />
        <ListCard title={t('automation.script.title')} hint={<><p>{t('automation.script.description')}</p><p className="mt-2">{t('automation.script.benchHint')}</p></>} content={written ? 'padded' : 'rows'}
          action={written ? <Button size="low" variant="ghost" data-hook-script="remove" onClick={() => patch({ script: '' })}>{t('automation.script.remove')}</Button> : undefined}>
          {written ? <ScriptEditor value={script} onChange={(next) => patch({ script: next })} label={t('automation.script.title')} className="hook-editor" /> : (
            <ListRow icon={<Braces size={16} />} title={t('automations.hook.script.none')}
              trailing={<Button size="sm" variant="secondary" data-hook-script="add" onClick={() => patch({ script: t('automation.script.starter') })}>{t('automation.script.add')}</Button>} />
          )}
        </ListCard>
      </ListCards>
    </div>
  )
}

export function PromptPart({ editor }: PartProps) {
  const t = useTranslate()
  const id = useId()
  const { prompt, setPrompt, promptRef, promptValid, remember } = editor
  return (
    <ListCards>
      <ListCard title={t('automations.hook.prompt')} hint={t('automations.hook.prompt.hint', { example: '{{payload.issue.title}}' })} content="padded">
        <TextArea ref={promptRef} code rows={14} value={prompt} aria-label={t('automation.prompt.title')} invalid={!promptValid} aria-describedby={promptValid ? undefined : id} data-hook-prompt=""
          onChange={(event) => { setPrompt(event.target.value); remember() }} onSelect={remember} />
        {promptValid ? null : <FieldError id={id}>{t('automations.hook.missing.prompt')}</FieldError>}
      </ListCard>
    </ListCards>
  )
}

/** What each session a call opens runs with: the settings of the CLI, line by line as on its own page. */
export function AgentPart({ editor }: PartProps) {
  const t = useTranslate()
  const { project, session, patchSession } = editor
  const { data: account } = useUserSettings()
  const { refusal, usable } = useConversationAgent(session.agent)
  const { groups, catalogError } = useAgentSettings({ config: session.config, onConfigChange: (config) => patchSession({ config }), probeModels: usable })
  const { daily, others } = settingOrder(groups)
  return (
    <ListCards>
      <ListCard title={t('automations.hook.agent')} hint={t('automation.session.description')}>
        <FieldRow icon={<Bot size={16} />} label={t('draft.cli.legend')}>
          {/* Another CLI starts from its defaults: nothing of one's settings means anything to the other. */}
          <AgentSelect bare value={session.agent} onChange={(agent) => patchSession({ agent, config: startingConfig(project, account, agent) })} />
        </FieldRow>
        {refusal || catalogError ? <RowBelow>{refusal ? <RowCause tone="critical">{refusal}</RowCause> : null}{catalogError ? <RowCause>{t('composer.catalog.unavailable')}</RowCause> : null}</RowBelow> : null}
        {daily.filter(({ key }) => key !== 'account').map((group) => <SettingLine key={group.key} group={group} />)}
        {mayWaitForSomeone(session.config) ? <RowBelow><RowCause><span data-unattended="">{t('automations.form.agent.unattended')}</span></RowCause></RowBelow> : null}
        {daily.filter(({ key }) => key === 'account').map((group) => <SettingLine key={group.key} group={group} />)}
      </ListCard>
      {others.length > 0 ? <ListCard title={t('automations.form.agent.more')}>{others.map((group) => <SettingLine key={group.key} group={group} />)}</ListCard> : null}
    </ListCards>
  )
}

export function GuardsPart({ editor }: PartProps) {
  const t = useTranslate()
  const { task, settings, patch, session, patchSession } = editor
  return (
    <ListCards>
      <ListCard title={t('automations.hook.limits')}>
        <FieldRow fit icon={<Timer size={16} />} label={t('automations.task.limit')} hint={t('schedule.form.maxDurationHint')}>
          <NumberField unit={t('automations.form.unit.min')} value={session.maxDurationMinutes} min={MIN_SCHEDULE_DURATION_MINUTES} max={MAX_SCHEDULE_DURATION_MINUTES} onChange={(minutes) => patchSession({ maxDurationMinutes: Math.trunc(minutes ?? MIN_SCHEDULE_DURATION_MINUTES) })} />
        </FieldRow>
        <FieldRow fit icon={<Gauge size={16} />} label={t('automation.guards.rate')} hint={t('automation.guards.rateHint')}>
          <NumberField value={settings.maxRunsPerHour} min={1} max={MAX_AUTOMATION_RUNS_PER_HOUR} onChange={(runs) => patch({ maxRunsPerHour: Math.trunc(runs ?? 1) })} />
        </FieldRow>
        <FieldRow fit icon={<Layers size={16} />} label={t('automations.hook.guards.overlap')} hint={<><p>{t('automation.form.overlap.waitHint')}</p><p className="mt-2">{t('automation.form.overlap.skipHint')}</p></>}>
          <Segmented<ScheduleOverlapPolicy> label={t('automations.hook.guards.overlap')} value={session.overlapPolicy} onChange={(overlapPolicy) => patchSession({ overlapPolicy })} options={[
            { value: 'wait', label: t('automations.hook.guards.wait') },
            { value: 'skip', label: t('automations.hook.guards.skip') },
          ]} />
        </FieldRow>
        {/* Decisions wait in a project's Activity: a personal automation has none to ask in. */}
        {task.projectId === null ? null : (
          <FieldRow fit icon={<MessageCircleQuestion size={16} />} label={t('automations.form.decide')} hint={t('automations.form.decide.hint')}>
            <Switch label={t('automations.form.decide')} checked={session.decisionsEnabled} onCheckedChange={(decisionsEnabled) => patchSession({ decisionsEnabled })} />
          </FieldRow>
        )}
        {task.projectId !== null && session.decisionsEnabled ? (
          <FieldRow fit icon={<Hourglass size={16} />} label={t('automations.form.decide.wait')}>
            <NumberField unit={t('automations.form.unit.hours')} value={session.decisionMaxHours} min={1} max={MAX_DECISION_HOURS} onChange={(hours) => patchSession({ decisionMaxHours: Math.trunc(hours ?? 1) })} />
          </FieldRow>
        ) : null}
      </ListCard>
      <ListCard title={t('automations.hook.know')}>
        <FieldRow icon={<Target size={16} />} label={t('automation.guards.subject')} hint={t('automation.guards.subjectHint')}>
          <CodeInput value={settings.subjectPath} placeholder="payload.issue.number" onText={(subjectPath) => patch({ subjectPath })} />
        </FieldRow>
        <FieldRow icon={<IdCard size={16} />} label={t('automation.guards.delivery')} hint={t('automation.guards.deliveryHint')}>
          <CodeInput value={settings.deliveryHeader} placeholder="x-github-delivery" onText={(header) => patch({ deliveryHeader: header.toLowerCase() })} />
        </FieldRow>
        <FieldRow icon={<Stamp size={16} />} label={t('automations.hook.marker')} hint={t('automation.guards.markerHint')}>
          <CodeInput value={settings.markerPaths} placeholder="payload.comment.body" onText={(markerPaths) => patch({ markerPaths })} />
        </FieldRow>
      </ListCard>
    </ListCards>
  )
}
