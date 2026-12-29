import { Webhook } from 'lucide-react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { ScheduledTaskDto, WebhookAutomationDto } from '@sillage/protocol'
import { PhoneWebhook } from '../components/automation/PhoneWebhook'
import { useWebhookEditor } from '../components/automation/use-webhook-editor'
import { WebhookPage } from '../components/automation/WebhookPage'
import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { EmptyState } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { automationPath, useAutomationBack, useAutomationPaths, useSchedules } from '../lib/schedules'
import { useUnreadableNotice } from '../lib/unreadable'
import { usePhoneLayout } from '../lib/viewport'
import { ScheduleTaskPage } from './SchedulePage'

/**
 * An automation's own page, inside its project or in the Automations space: a webhook's
 * configuration, or a scheduled task with its history. Notifications and the palette lead here.
 */
export function AutomationPage() {
  const { taskId } = useParams()
  const schedules = useSchedules()
  const task = schedules.data?.find((entry) => entry.id === taskId)
  if (!task) return <NoAutomation query={schedules} />
  if (!task.webhook) return <ScheduleTaskPage key={task.id} task={task} />
  return <WebhookAutomation key={task.id} task={task} webhook={task.webhook} />
}

function WebhookAutomation({ task, webhook }: { task: ScheduledTaskDto; webhook: WebhookAutomationDto }) {
  const editor = useWebhookEditor(task, webhook)
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const back = useAutomationBack()
  const { projectId } = useParams()
  const { state } = useLocation()
  if (phone) return <PhoneWebhook editor={editor} />
  // One place for each on larger screens: a project's automation is in its project, wherever it was opened from.
  if (!projectId && task.projectId) return <Navigate replace to={{ pathname: automationPath(task), search: editor.sectionSearch(editor.view) }} state={state} />
  return <WebhookPage editor={editor} onRemoved={() => void navigate(back, { replace: true })} />
}

/** While they load, when they could not, and for one that is gone: the way back to the others stays. */
function NoAutomation({ query }: { query: ReturnType<typeof useSchedules> }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const paths = useAutomationPaths()
  const unreadable = useUnreadableNotice('schedules')
  if (query.isPending) return <PageLoading />
  if (phone) return <PhoneScreen title={t('schedule.title')}><EmptyState alone icon={<Webhook />} title={unreadable ?? t('automation.notFound')} /></PhoneScreen>
  if (!query.data) return <PageLoadError retry={() => void query.refetch()} />
  return <PageNotFound title={unreadable ?? t('automation.notFound')} back={{ to: paths.list, label: t('automation.back') }} />
}
