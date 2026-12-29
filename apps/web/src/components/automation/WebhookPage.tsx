import '../../styles/webhook.css'
import { Bell, BellOff, Pause, Play, Undo2, ZapOff } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { MAX_SCHEDULE_NAME_CHARS, type ScheduledTaskDto } from '@sillage/protocol'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { automationPath, useAutomationBack, useUpdateSchedule } from '../../lib/schedules'
import { answers } from '../../lib/shortcuts'
import { AgentIcon } from '../AgentIcon'
import { ProjectPanelRow } from '../panel/ProjectPanelRow'
import { webhookWords } from '../schedule/run-words'
import { TaskMenu, useTaskMute } from '../schedule/TaskMenu'
import { TaskWindows, type TaskWindow } from '../schedule/TaskWindows'
import { useTaskActs } from '../schedule/use-task-acts'
import { FormDialog } from '../settings/SettingsKit'
import { BarPiece, Button, Field, Page, PageBar, PageBody, PageNotice, PageStrip, SaveSay, Segmented, Tag, useSaveState, type BarKey } from '../ui'
import { tabId } from '../ui/TabStrip'
import { CONFIG_SECTIONS, SECTION_LABELS, useTaskRenaming, type ConfigSection, type EditorView, type WebhookEditorModel } from './use-webhook-editor'
import { WebhookBench } from './WebhookBench'
import { WebhookCalls } from './WebhookCalls'
import { AgentPart, ConnectionPart, GuardsPart, PromptPart, TriggerPart } from './WebhookParts'

const PARTS = { connection: ConnectionPart, trigger: TriggerPart, prompt: PromptPart, agent: AgentPart, guards: GuardsPart } satisfies Record<ConfigSection, unknown>

/**
 * A webhook automation on its page: one part of its settings at a time, saved together from the bar,
 * and beside them the bench that says at each change what a real call would do. Where the page is too
 * narrow for both, the bench is under its own tab, still holding the same call.
 */
export function WebhookPage({ editor, onRemoved }: { editor: WebhookEditorModel; onRemoved: () => void }) {
  const t = useTranslate()
  const id = useId()
  const back = useAutomationBack()
  const acts = useTaskActs()
  const { task, webhook, project, view, section, navigate, sectionSearch, settings, list, deliveries, dirty, undo, save, saving, saveError, invalidSection, complete } = editor
  const mute = useTaskMute(task)
  const [over, setOver] = useState<TaskWindow>(null)
  const [renaming, setRenaming] = useTaskRenaming(task)
  const { state, forget } = useSaveState({ dirty, busy: saving, failed: saveError !== null })
  const on = acts.on(task)
  const refused = acts.refused(task)
  const store = () => { if (invalidSection) complete(); else save() }

  // From a field as from anywhere on the page, and never the browser's own « Save the page ».
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!answers(event, 'save')) return
      event.preventDefault()
      if (dirty) store()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const keys: BarKey[] = [
    ...(dirty ? [{ id: 'undo', icon: <Undo2 size={18} />, label: t('automations.hook.undo'), disabled: saving, onSelect: () => { forget(); undo() } }] : []),
    // The breaker's own line resumes it: two keys for one thing would make one wonder.
    ...(webhook.trippedAt ? [] : [{ id: 'switch', icon: on ? <Pause size={18} /> : <Play size={18} />, label: t(on ? 'schedule.action.pause' : 'schedule.action.resume'), onSelect: () => acts.toggle(task), pinned: true, data: { 'data-switch-task': on ? 'on' : 'off' } }]),
    ...(mute ? [{
      id: 'mute', icon: mute.muted ? <BellOff size={18} className="text-caution" /> : <Bell size={18} />, label: t(mute.muted ? 'notifications.mute.restore' : 'notifications.mute.silence'),
      pressed: mute.muted, busy: mute.busy, onSelect: mute.toggle, pinned: true, data: { 'data-notification-mute': mute.muted ? 'muted' : 'on' },
    }] : []),
  ]
  const asks = { edit: () => {}, review: () => {}, remove: () => setOver({ window: 'remove', task }) }
  const tab = (value: EditorView) => ({ search: sectionSearch(value) })

  const page = (
    <Page className={project ? 'flex-1' : undefined} data-schedule={task.name}>
      <PageBar<EditorView> back={{ to: back, label: t('automation.back') }} panel={Boolean(project)} mark={<AgentIcon agent={task.agent} size={20} />} title={task.name} belongs={project?.name ?? t('schedule.title')}
        context={<><BarPiece to={back}>{t('schedule.title')}</BarPiece><BarPiece secondary>{project ? webhookWords(webhook) : t('automations.task.personal')}</BarPiece></>}
        badge={on ? undefined : <Tag tone={webhook.trippedAt ? 'caution' : undefined}>{t('automation.state.paused')}</Tag>}
        tabs={[
          { value: 'configuration', label: t('automation.navigation.configuration'), to: tab('configuration') },
          { value: 'test', label: t('automation.navigation.test'), to: tab('test') },
          { value: 'history', label: t('automations.task.runs'), count: deliveries.data ? list.length : undefined, to: tab('history') },
        ]}
        tab={view} tabsPanel={id} keys={keys} more={<TaskMenu task={task} acts={acts} asks={asks} kind="menu" onPage rename={() => setRenaming(task.name)} />}
        primary={{ icon: null, label: t('automation.save'), variant: dirty ? 'primary' : 'secondary', busy: saving, disabled: !dirty, onSelect: store, data: { 'data-webhook-save': '' } }}>
        <SaveSay state={state} className={state ? 'mr-2' : undefined} />
      </PageBar>
      {webhook.trippedAt ? (
        <PageNotice icon={<ZapOff size={16} aria-hidden className="text-caution" />} action={<Button size="low" variant="secondary" onClick={() => acts.toggle(task)}>{t('schedule.action.resume')}</Button>}>
          {t('automation.tripped', { max: webhook.maxRunsPerHour, date: formatDateTime(webhook.trippedAt) })}
        </PageNotice>
      ) : null}
      {refused ? <PageNotice tone="critical">{refused}</PageNotice> : null}
      {saveError ? <PageNotice tone="critical">{t('automations.hook.saveFailed', { error: saveError.message })}</PageNotice> : null}
      {view === 'configuration' ? (
        <PageStrip>
          <Segmented<ConfigSection> low tabs label={t('automation.navigation.sections')} value={section} onChange={(value) => navigate('configuration', value)}
            options={CONFIG_SECTIONS.map((value) => ({ value, label: t(SECTION_LABELS[value]), count: value === 'trigger' && settings.conditions.rules.length > 0 ? settings.conditions.rules.length : undefined }))} />
        </PageStrip>
      ) : null}
      <div id={id} role="tabpanel" aria-labelledby={tabId(id, view)} className="hook-page">
        <div className="hook-work" data-view={view}>
          {/* What is being written stays as it is from one part to the next, and while one is at the bench: a caret, an undo, a secret on screen. */}
          <PageBody width="manage" memory={`${automationPath(task)}:${section}`} hidden={view !== 'configuration'}>
            {CONFIG_SECTIONS.map((value) => {
              const Part = PARTS[value]
              return <div key={value} hidden={value !== section} data-hook-part={value} className="hook-part"><Part editor={editor} /></div>
            })}
          </PageBody>
          <WebhookBench editor={editor} hidden={view === 'history'} />
          {view === 'history' ? <PageBody width="manage" memory={`${automationPath(task)}:calls`}><WebhookCalls editor={editor} /></PageBody> : null}
        </div>
      </div>
      {renaming === null ? null : <Rename task={task} name={renaming} setName={setRenaming} onClose={() => setRenaming(null)} />}
      <TaskWindows over={over} onClose={() => setOver(null)} onRemoved={onRemoved} />
    </Page>
  )
  return project ? <ProjectPanelRow projectId={project.id}>{page}</ProjectPanelRow> : page
}

/** Its name is no setting of the page: it changes at once, whatever else is being written. */
function Rename({ task, name, setName, onClose }: { task: ScheduledTaskDto; name: string; setName: (name: string) => void; onClose: () => void }) {
  const t = useTranslate()
  const update = useUpdateSchedule()
  const next = name.trim()
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('automations.hook.rename')} submitLabel={t('automation.name.edit')} width="question" busy={update.isPending}
      missing={!next && { text: t('automations.form.missing.name'), field: 'automation-name' }}
      onSubmit={() => { if (next === task.name) onClose(); else update.mutate({ id: task.id, name: next }, { onSuccess: onClose }) }}>
      <Field name="automation-name" label={t('automation.name.label')} value={name} maxLength={MAX_SCHEDULE_NAME_CHARS} autoFocus error={update.error?.message} onChange={(event) => setName(event.target.value)} />
    </FormDialog>
  )
}
