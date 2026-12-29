import { Bot, Check, Code2, Copy, Eye, Pause, Pencil, Play, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import {
  MAX_AUTOMATION_RUNS_PER_HOUR,
  MAX_SCHEDULE_DURATION_MINUTES,
  MAX_SCHEDULE_NAME_CHARS,
  MIN_SCHEDULE_DURATION_MINUTES,
  type ProjectDto,
  type RuleResult,
  type ScheduledTaskDto,
  type WebhookSettings,
} from '@sillage/protocol'
import { useConversationAgent } from '../../lib/agents'
import { TEMPLATE_LABELS } from '../../lib/automations'
import { startingConfig } from '../../lib/card-launch'
import { useCopy } from '../../lib/clipboard'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import { useUpdateSchedule } from '../../lib/schedules'
import { useUserSettings } from '../../lib/user-settings'
import { AgentSelect } from '../AgentSelect'
import { useAgentSettings } from '../chat/agent-settings'
import { DecisionSettingsField } from '../decisions/DecisionSettingsField'
import { NotificationMuteToggle } from '../notifications/NotificationMuteToggle'
import { BarRow } from '../phone/PhoneScreen'
import { GroupField } from '../schedule/GroupField'
import { Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, Field, IconButton, InfoHint, ScreenButton, ScreenHeader, Select, TabStrip, cx } from '../ui'
import { ConditionsEditor } from './ConditionsEditor'
import { ScriptEditor } from './ScriptEditor'
import { AutomationJournal, TestBench } from './TestBench'
import { useWebhookAddress } from './use-webhook-address'
import { CONFIG_SECTIONS, SECTION_LABELS, VIEWS, useTaskRenaming, type ConfigSection, type SessionDraft, type WebhookEditorModel } from './use-webhook-editor'

/** A webhook automation on a phone: its sections one at a time, its bench and its calls under tabs of the bar. */
export function PhoneWebhook({ editor }: { editor: WebhookEditorModel }) {
  const t = useTranslate()
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  const { task, webhook, project, view, section, navigate, sectionSearch, settings, patch, session, patchSession, prompt, setPrompt, promptRef, triggerRef, remember, dirty, undo, save, saving, saveError, promptValid, invalidSection, toggle, toggling, results } = editor
  // The top of a phone's list is its bar's to give (`--screen-top`), and its end clears the home indicator.
  const panel = (value: ConfigSection, children: ReactNode) => (
    <section aria-label={t(SECTION_LABELS[value])} hidden={section !== value}
      className={cx('scroll-y min-h-0 flex-1 px-4 pb-4', section !== value && 'hidden')}>
      <div className="scroll-content pt-3"><div className="mx-auto flex max-w-3xl flex-col gap-4">{children}</div></div>
    </section>
  )
  const about = [project?.name ?? (task.projectId === null ? t('schedule.personal.one') : null), webhook.template ? t(TEMPLATE_LABELS[webhook.template].title) : null].filter(Boolean).join(' · ')

  return (
    <div className="screen" data-screen="">
      <ScreenHeader title={<NameField task={task} />} detail={<span className="truncate">{about}</span>} back={back} waiting={waiting}
        actions={<>
          <ScreenButton label={t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')} disabled={toggling} onClick={toggle}>{task.enabled ? <Pause /> : <Play />}</ScreenButton>
          <NotificationMuteToggle taskId={task.id} ownerId={task.userId} />
        </>}>
        <BarRow>
          <TabStrip look="segments" label={t('automation.navigation.views')} value={view} items={VIEWS.map((value) => ({ value, label: t(`automation.navigation.${value}`), to: { search: sectionSearch(value) } }))} />
        </BarRow>
        {view === 'configuration' ? (
          <BarRow>
            <TabStrip look="chips" label={t('automation.navigation.sections')} value={section} items={CONFIG_SECTIONS.map((value) => ({ value, label: t(SECTION_LABELS[value]), to: { search: sectionSearch('configuration', value) } }))} />
          </BarRow>
        ) : null}
      </ScreenHeader>
      {webhook.trippedAt ? (
        <div className="shrink-0 px-4 py-2 pt-[calc(var(--screen-top)+8px)] [&~*]:[--screen-top:0px]"><Banner tone="caution">{t('automation.tripped', { max: webhook.maxRunsPerHour, date: formatDateTime(webhook.trippedAt) })}</Banner></div>
      ) : null}
      <div className={cx('mx-auto flex min-h-0 w-full max-w-7xl flex-1', view === 'history' && 'hidden')}>
        <div className={cx('flex min-h-0 min-w-0 flex-1 flex-col', view !== 'configuration' && 'hidden')}>
          {panel('connection', <AddressCard editor={editor} />)}
          {panel('trigger', <div ref={triggerRef} className="flex flex-col gap-4">
            <ConditionsCard conditions={settings.conditions} results={results} onChange={(conditions) => patch({ conditions })} />
            <ScriptCard script={settings.script} onChange={(script) => patch({ script })} />
          </div>)}
          {panel('prompt', <Card>
            <CardHeader icon={<Code2 size={16} />} title={t('automation.prompt.title')} description={t('automation.prompt.description')} />
            <CardBody className="flex flex-col gap-3">
              <textarea
                ref={promptRef}
                rows={9}
                value={prompt}
                aria-label={t('automation.prompt.title')}
                onChange={(change) => { setPrompt(change.target.value); remember() }}
                onSelect={remember}
                className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-[0.8125rem] text-ink outline-none transition-colors hover:border-line-strong focus:border-accent"
              />
              {!promptValid ? <Banner>{t('automation.prompt.required')}</Banner> : null}
            </CardBody>
          </Card>)}
          {panel('agent', <SessionCard project={project} session={session} onChange={patchSession} />)}
          {panel('guards', <>
            <SessionLimits session={session} personal={task.projectId === null} onChange={patchSession} />
            <GuardsCard settings={settings} onChange={patch} />
          </>)}
        </div>
        {/* It stays mounted from one tab to the next: what it shows is kept. */}
        <aside aria-label={t('automation.navigation.test')} className={cx('scroll-y min-h-0 min-w-0 px-4 pb-4', view === 'configuration' ? 'hidden' : 'mx-auto w-full max-w-3xl')}>
          <div className="scroll-content pt-3"><TestBench editor={editor} /></div>
        </aside>
      </div>
      <section aria-label={t('automation.navigation.history')} hidden={view !== 'history'}
        className={cx('scroll-y min-h-0 flex-1 px-4 pb-4', view !== 'history' && 'hidden')}>
        <div className="mx-auto max-w-5xl scroll-content pt-3"><AutomationJournal editor={editor} /></div>
      </section>

      {dirty ? (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-2.5 pb-safe md:px-6">
          {saveError ? <span className="mr-auto text-sm sg-notice sg-notice-critical sg-notice-message">{saveError.message}</span> : <span className="mr-auto text-sm text-ink-faint">{t('automation.unsaved')}</span>}
          <Button variant="ghost" size="sm" disabled={saving} onClick={undo}>
            {t('common.cancel')}
          </Button>
          {invalidSection ? <button type="button" className="text-sm text-accent underline underline-offset-2" onClick={() => navigate('configuration', invalidSection)}>
            {t('schedule.form.completeSection', { section: t(SECTION_LABELS[invalidSection]) })}
          </button> : null}
          <Button size="sm" disabled={saving || invalidSection !== null} onClick={save}>
            {t('automation.save')}
          </Button>
        </footer>
      ) : null}
    </div>
  )
}

/** Inline-editable name: click, Enter to save, Escape to cancel. */
function NameField({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const update = useUpdateSchedule()
  const [value, setValue] = useTaskRenaming(task)

  if (value !== null) {
    const commit = () => {
      const next = value.trim()
      setValue(null)
      if (next && next !== task.name) update.mutate({ id: task.id, name: next })
    }
    return (
      <input
        autoFocus
        value={value}
        maxLength={MAX_SCHEDULE_NAME_CHARS}
        aria-label={t('automation.name.label')}
        onChange={(change) => setValue(change.target.value)}
        onBlur={commit}
        onKeyDown={(key) => {
          if (key.key === 'Enter') commit()
          if (key.key === 'Escape') setValue(null)
        }}
        className="w-full rounded border border-accent bg-sunken px-1.5 text-base font-semibold text-ink outline-none"
      />
    )
  }
  return (
    <span className="block min-w-0 text-base font-semibold">
      <button
        type="button"
        onClick={() => setValue(task.name)}
        title={t('automation.name.edit')}
        className="group/name flex max-w-full items-center gap-1.5 rounded text-left"
      >
        <span className="truncate">{task.name}</span>
        <Pencil size={13} aria-hidden className="shrink-0 text-ink-faint opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100 pointer-coarse:opacity-100" />
      </button>
    </span>
  )
}

/** CLI and permissions for the session opened by each accepted call. */
function SessionCard({
  project,
  session,
  onChange,
}: {
  project: ProjectDto | undefined
  session: SessionDraft
  onChange: (change: Partial<SessionDraft>) => void
}) {
  const t = useTranslate()
  const { data: userSettings } = useUserSettings()
  const { refusal, usable } = useConversationAgent(session.agent)
  const { groups, catalogError } = useAgentSettings({ config: session.config, onConfigChange: (config) => onChange({ config }), probeModels: usable })

  return (
    <Card>
      <CardHeader icon={<Bot size={16} />} title={t('automation.session.title')} description={t('automation.session.description')} />
      <CardBody className="flex flex-col gap-4">
        <AgentSelect
          value={session.agent}
          // Switching CLIs starts from its defaults: configurations cannot be converted.
          onChange={(agent) => onChange({ agent, config: startingConfig(project, userSettings, agent) })}
        />
        {refusal ? <Banner>{refusal}</Banner> : null}
        {catalogError ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
        <div className="grid gap-4 empty:hidden sm:grid-cols-2">
          {groups.map((group) => (
            <GroupField key={group.key} group={group} />
          ))}
        </div>
        <Banner tone="info">{t('schedule.form.unattended')}</Banner>
      </CardBody>
    </Card>
  )
}

/** Runtime limits apply to every accepted call, alongside webhook safeguards. */
function SessionLimits({ session, personal, onChange }: { session: SessionDraft; personal: boolean; onChange: (change: Partial<SessionDraft>) => void }) {
  const t = useTranslate()
  return <Card><CardBody className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('schedule.form.maxDuration')}
            hint={t('schedule.form.maxDurationHint')}
            type="number"
            min={MIN_SCHEDULE_DURATION_MINUTES}
            max={MAX_SCHEDULE_DURATION_MINUTES}
            value={String(session.maxDurationMinutes)}
            onChange={(change) => {
              const next = Number(change.target.value)
              if (Number.isInteger(next) && next >= MIN_SCHEDULE_DURATION_MINUTES && next <= MAX_SCHEDULE_DURATION_MINUTES) {
                onChange({ maxDurationMinutes: next })
              }
            }}
          />
          <Select
            label={t('schedule.form.overlap')}
            value={session.overlapPolicy}
            onChange={(overlapPolicy) => onChange({ overlapPolicy })}
            options={[
              { value: 'wait', label: t('schedule.form.overlap.wait'), hint: t('automation.form.overlap.waitHint') },
              { value: 'skip', label: t('schedule.form.overlap.skip'), hint: t('automation.form.overlap.skipHint') },
            ]}
          />
        </div>
        {/* Decisions wait in a project's Activity: a personal automation has none to ask in. */}
        {personal ? null : <DecisionSettingsField
          value={{ decisionsEnabled: session.decisionsEnabled, decisionMaxHours: session.decisionMaxHours }}
          onChange={(value) => onChange(value)}
        />}
  </CardBody></Card>
}

// --- Address -------------------------------------------------------------------------

function AddressCard({ editor }: { editor: WebhookEditorModel }) {
  const t = useTranslate()
  const urlCopy = useCopy()
  const secretCopy = useCopy()
  const [confirming, setConfirming] = useState(false)
  const { patch } = editor
  const { url, verification, setKind, secret, reveal, revealing, rotate, rotating, error } = useWebhookAddress(editor)
  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1 text-sm font-medium text-ink-soft">
            {t('automation.address.url')}
            <InfoHint label={t('automation.address.url')}>{t('automation.step.connectHint')} {t('automation.address.githubHelp')}</InfoHint>
          </span>
          <div className="flex items-center gap-1 rounded-md border border-line bg-sunken py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" title={url}>{url}</code>
            <IconButton size="sm" label={t(urlCopy.state === 'copied' ? 'common.copied' : 'automation.address.copy')} onClick={() => urlCopy.copy(url)}>
              {urlCopy.state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
            </IconButton>
          </div>
        </div>

        <Select
          label={t('automation.address.verification')}
          value={verification.kind}
          onChange={setKind}
          options={[
            { value: 'hmac', label: t('automation.verification.hmac'), hint: t('automation.verification.hmacHint') },
            { value: 'token', label: t('automation.verification.token'), hint: t('automation.verification.tokenHint') },
            { value: 'none', label: t('automation.verification.none'), hint: t('automation.verification.noneHint') },
          ]}
        />
        {verification.kind === 'none' ? <Banner tone="caution">{t('automation.verification.noneWarning')}</Banner> : null}
        {verification.kind !== 'none' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t('automation.verification.header')}
              kind="code"
              value={verification.header}
              onChange={(change) => patch({ verification: { ...verification, header: change.target.value.toLowerCase() } })}
            />
            {verification.kind === 'hmac' ? (
              <Field
                label={t('automation.verification.prefix')}
                kind="code"
                value={verification.prefix}
                onChange={(change) => patch({ verification: { ...verification, prefix: change.target.value } })}
              />
            ) : null}
          </div>
        ) : null}

        {verification.kind !== 'none' ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink-soft">{t('automation.address.secret')}</span>
            <div className="flex items-center gap-1 rounded-md border border-line bg-sunken py-1 pr-1 pl-3">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{secret ?? '•'.repeat(32)}</code>
              {secret ? (
                <IconButton size="sm" label={t(secretCopy.state === 'copied' ? 'common.copied' : 'automation.address.copySecret')} onClick={() => secretCopy.copy(secret)}>
                  {secretCopy.state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
                </IconButton>
              ) : (
                <IconButton size="sm" label={t('automation.address.reveal')} disabled={revealing} onClick={reveal}>
                  <Eye size={14} />
                </IconButton>
              )}
            </div>
          </div>
        ) : null}

        <div>
          <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => setConfirming(true)}>
            {t('automation.address.rotate')}
          </Button>
        </div>
        {error ? <Banner>{error.message}</Banner> : null}
      </CardBody>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('automation.address.rotateTitle')}
        confirmLabel={t('automation.address.rotateConfirm')}
        tone="critical"
        busy={rotating}
        onConfirm={() => rotate(() => setConfirming(false))}
      >
        <p>{t('automation.address.rotateBody')}</p>
      </ConfirmDialog>
    </Card>
  )
}

// --- Conditions ----------------------------------------------------------------------

function ConditionsCard({
  conditions,
  results,
  onChange,
}: {
  conditions: WebhookSettings['conditions']
  results: RuleResult[] | null
  onChange: (conditions: WebhookSettings['conditions']) => void
}) {
  const t = useTranslate()
  return (
    <Card>
      <CardHeader icon={<ShieldCheck size={16} />} title={t('automation.conditions.title')} description={t('automation.conditions.description')} />
      <CardBody>
        <ConditionsEditor conditions={conditions} results={results ?? []} onChange={onChange} />
      </CardBody>
    </Card>
  )
}

// --- Script --------------------------------------------------------------------------

/** Optional script editor only; results appear in the test bench. */
function ScriptCard({ script, onChange }: { script: string; onChange: (script: string) => void }) {
  const t = useTranslate()
  const enabled = script.trim() !== ''
  return (
    <Card>
      <CardHeader
        icon={<Code2 size={16} />}
        title={t('automation.script.title')}
        description={t('automation.script.description')}
        actions={
          enabled ? (
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => onChange('')}>{t('automation.script.remove')}</Button>
          ) : (
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => onChange(t('automation.script.starter'))}>{t('automation.script.add')}</Button>
          )
        }
      />
      {enabled ? (
        <CardBody className="flex flex-col gap-2">
          <ScriptEditor value={script} onChange={onChange} label={t('automation.script.title')} />
          <p className="text-xs text-ink-faint">{t('automation.script.benchHint')}</p>
        </CardBody>
      ) : null}
    </Card>
  )
}

// --- Safeguards ----------------------------------------------------------------------

function GuardsCard({ settings, onChange }: { settings: WebhookSettings; onChange: (change: Partial<WebhookSettings>) => void }) {
  const t = useTranslate()
  const runs = settings.maxRunsPerHour
  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <Field
          label={t('automation.guards.subject')}
          kind="code"
          hint={t('automation.guards.subjectHint')}
          value={settings.subjectPath}
          placeholder="payload.issue.number"
          onChange={(change) => onChange({ subjectPath: change.target.value })}
        />
        <Field
          label={t('automation.guards.marker')}
          kind="code"
          hint={t('automation.guards.markerHint')}
          value={settings.markerPaths}
          placeholder="payload.comment.body"
          onChange={(change) => onChange({ markerPaths: change.target.value })}
        />
        <Field
          label={t('automation.guards.delivery')}
          kind="code"
          hint={t('automation.guards.deliveryHint')}
          value={settings.deliveryHeader}
          placeholder="x-github-delivery"
          onChange={(change) => onChange({ deliveryHeader: change.target.value.toLowerCase() })}
        />
        <Field
          label={t('automation.guards.rate')}
          hint={t('automation.guards.rateHint')}
          type="number"
          min={1}
          max={MAX_AUTOMATION_RUNS_PER_HOUR}
          value={String(runs)}
          onChange={(change) => {
            const next = Number(change.target.value)
            if (Number.isInteger(next) && next >= 1 && next <= MAX_AUTOMATION_RUNS_PER_HOUR) onChange({ maxRunsPerHour: next })
          }}
        />
      </CardBody>
    </Card>
  )
}
