import { ArrowUpRight, Bell, BellRing, CalendarClock, CalendarX2, CircleArrowUp, CircleHelp, Database, ExternalLink, GitPullRequest, Globe, Hourglass, KeyRound, MemoryStick, MessageSquare, MessageSquareText, RotateCcw, ShieldQuestion, SquareKanban, SquareTerminal, Zap, type LucideIcon } from 'lucide-react'
import { NOTIFICATIONS_PATH, SILLAGE_SENDER, cliSettingsPath, conversationPath, notificationPath, schedulePath, terminalPath, type CliRequestKind, type InAppNotification, type NotificationAction, type NotificationActionLabel, type NotificationActionResult, type NotificationDto, type NotificationSenderDto } from '@sillage/protocol'
import { formatBytes } from '../../lib/format'
import { browserError, browserProfilePath } from '../../lib/browsers'
import { openDecision } from '../../lib/decisions'
import { formatDate } from '../../lib/dates'
import { type MessageKey, type translate } from '../../lib/i18n'
import { sessionMemoryText } from '../../lib/session-memory'
import { describeUsageLimitStop } from '../../lib/usage-limit'
import { toastQuestion } from '../decisions/decision-text'

/** Where a notification leads: a page, or the decision dialog that opens over any page. */
export type NotificationTarget = { to: string } | { decisionId: string }

/**
 * What a notification says, in the reader's language. One composition shared by the toast, the
 * Notifications list and a message's page, each laying it out its own way.
 */
interface NotificationView {
  icon: LucideIcon
  /** What happened, as a short label: “A scheduled task is failing”. */
  title: string
  /** What it is about: the session, the task, the question. */
  headline: string
  detail: string | null
  /** Label of the button that opens the target. */
  openLabel: string
  target: NotificationTarget
}

const REQUEST_TITLES: Record<CliRequestKind, MessageKey> = {
  permission: 'toast.cli.permission',
  question: 'toast.cli.question',
  elicitation: 'toast.cli.elicitation',
  plan: 'toast.cli.plan',
  mcpInstall: 'toast.cli.mcpInstall',
  skillInstall: 'toast.cli.skillInstall',
  browserOffer: 'toast.cli.browserOffer',
  browserSignin: 'toast.cli.browserSignin',
  gitAccess: 'toast.cli.gitAccess',
}

/**
 * Null for facts this client does not know yet (a newer server): callers fall back to the
 * producer's text. `recordId` is the kept notification, which a session's message leads to: its
 * text and files are the point.
 */
export function describeNotification(notification: InAppNotification, t: typeof translate, recordId?: string): NotificationView | null {
  switch (notification.kind) {
    case 'notice':
      return {
        icon: MessageSquareText,
        title: notification.title,
        // A check script may print only a title: the task's name then says who spoke.
        headline: notification.body || notification.sourceLabel,
        detail: [notification.sourceLabel, notification.projectName].filter(Boolean).join(' · ') || null,
        openLabel: t('notifications.notice.open'),
        target: recordId ? { to: notificationPath(recordId) } : { to: noticeOrigin(notification).to },
      }
    case 'storage':
      return {
        icon: Database,
        title: t('toast.storage.title'),
        headline: t(notification.reason === 'database' ? 'toast.storage.database' : 'toast.storage.disk', { size: formatBytes(notification.bytes) }),
        detail: t('toast.storage.detail'),
        openLabel: t('toast.storage.open'),
        target: { to: '/settings/stockage' },
      }
    case 'serverMemory':
      return {
        icon: MemoryStick,
        title: t('toast.serverMemory.title'),
        headline: t('toast.serverMemory.headline', { limit: formatBytes(notification.limitMb * 1024 ** 2) }),
        detail: null,
        openLabel: t('toast.serverMemory.open'),
        target: { to: '/resources' },
      }
    case 'sessionMemory':
      return {
        icon: MemoryStick,
        title: t(notification.reason === 'near' ? 'toast.sessionMemory.near' : 'toast.sessionMemory.killed'),
        headline: notification.conversationTitle,
        detail: sessionMemoryText(notification, t),
        openLabel: t('toast.cli.open'),
        target: { to: conversationPath({ projectId: notification.projectId, id: notification.conversationId }) },
      }
    case 'decision':
      return {
        icon: CircleHelp,
        title: t('toast.decision.title'),
        headline: toastQuestion(notification, t),
        detail: [notification.sourceLabel, notification.projectName].filter(Boolean).join(' · ') || null,
        openLabel: t('toast.decision.answer'),
        target: { decisionId: notification.decisionId },
      }
    case 'usageLimit':
      return {
        icon: Hourglass,
        title: t('toast.usageLimit.title'),
        headline: notification.conversationTitle,
        detail: describeUsageLimitStop(notification),
        openLabel: t('toast.cli.open'),
        target: { to: conversationPath({ projectId: notification.projectId, id: notification.conversationId }) },
      }
    case 'browserSite':
      if (notification.state === 'unopened') {
        return {
          icon: Globe,
          title: t('notifications.browserSite.unopened'),
          headline: notification.profileName,
          detail: notification.reason ? browserError({ code: notification.reason, message: '' }, t).text : null,
          openLabel: t('notifications.browserSite.openProfile'),
          target: { to: browserProfilePath(notification.profileId) },
        }
      }
      return {
        icon: Globe,
        title: t(notification.state === 'challenge' ? 'notifications.browserSite.challenge' : 'notifications.browserSite.signedOut'),
        headline: notification.domain ?? '',
        detail: t('notifications.browserSite.detail', { profile: notification.profileName }),
        openLabel: t('notifications.browserSite.open'),
        target: { to: `/browser-profiles/${notification.profileId}?tab=sites` },
      }
    case 'terminal':
      return {
        icon: BellRing,
        title: t('notifications.terminal.title'),
        headline: notification.terminalTitle,
        detail: notification.projectName,
        openLabel: t('notifications.terminal.open'),
        target: { to: terminalPath(notification.projectId, notification.terminalId) },
      }
    case 'credentialExpiry':
      return {
        icon: KeyRound,
        title: t('claudeAccounts.host.attention'),
        headline: t('claudeAccounts.host.expires', { date: formatDate(notification.loginExpiresAt) }),
        detail: t('claudeAccounts.host.estimate'),
        openLabel: t('claudeAccounts.host.open'),
        target: { to: cliSettingsPath('claude', 'accounts') },
      }
    case 'update':
      return {
        icon: CircleArrowUp,
        title: t('notifications.update.title'),
        headline: t('notifications.update.version', { version: notification.version }),
        detail: t('notifications.update.detail'),
        openLabel: t('notifications.update.open'),
        target: { to: '/settings/a-propos' },
      }
    case 'pullRequest':
      return {
        icon: GitPullRequest,
        title: t(notification.issue ? 'pr.paused' : 'pr.title'),
        headline: `${notification.repo}#${notification.number}`,
        detail: [
          ...notification.events.map((key) => t(`pr.event.${key}`)),
          notification.issue && t(`pr.issue.${notification.issue}`),
        ].filter(Boolean).join(' · '),
        openLabel: t('pr.session'),
        target: { to: conversationPath({ id: notification.conversationId, projectId: notification.projectId }) },
      }
    case 'scheduleFailed':
      return {
        icon: CalendarX2,
        title: t('toast.scheduleFailed.title'),
        headline: notification.taskName,
        detail: notification.pausedAfter !== undefined ? t('toast.scheduleFailed.paused', { max: notification.pausedAfter }) : notification.error,
        openLabel: t('toast.scheduleFailed.open'),
        target: { to: schedulePath({ id: notification.taskId, projectId: notification.projectId }) },
      }
    case 'cliRequest': {
      const title = REQUEST_TITLES[notification.request] as MessageKey | undefined
      if (!title) return null
      return {
        icon: ShieldQuestion,
        title: t(title),
        headline: notification.conversationTitle,
        detail: notification.detail,
        openLabel: t('toast.cli.open'),
        target: { to: conversationPath({ projectId: notification.projectId, id: notification.conversationId }) },
      }
    }
    default:
      return null
  }
}

/** A kept notification: its facts when this client knows them, otherwise the producer's own text. */
export function describeKeptNotification(notification: NotificationDto, t: typeof translate): NotificationView {
  return (notification.data ? describeNotification(notification.data, t, notification.id) : null) ?? {
    icon: Bell,
    title: notification.title,
    headline: notification.body,
    detail: null,
    openLabel: t('notifications.open'),
    target: { to: notification.url },
  }
}

const ACTION_LABELS: Record<NotificationActionLabel, MessageKey> = {
  update: 'notifications.action.update',
  retry: 'notifications.action.retry',
  // The same words as the accounts page's own button, which this one presses.
  reconnect: 'claudeAccounts.hostLogin.open',
}

/** A button's text: Sillage's own labels in the reader's language, a decision's option as written. */
export function actionLabel(action: NotificationAction, t: typeof translate): string {
  if (action.kind === 'reply') return action.option
  if (!action.label) return action.text ?? ''
  const key = ACTION_LABELS[action.label] as MessageKey | undefined
  return key ? t(key) : action.label
}

/** A button's icon on a message's page, where buttons read like a task card's: none for a decision's options. */
export function actionIcon(action: NotificationAction): LucideIcon | null {
  if (action.kind === 'reply') return null
  if (action.label === 'update') return CircleArrowUp
  if (action.label === 'reconnect') return KeyRound
  if (action.label === 'retry') return RotateCcw
  if (action.kind === 'run') return Zap
  return /^https?:\/\//i.test(action.to) ? ExternalLink : ArrowUpRight
}

/**
 * Who a notification comes from, as its page names it: the task, automation or board maintenance
 * that wrote it, the session or browser profile it is about, or Sillage itself.
 */
export function senderOf(notification: Pick<NotificationDto, 'data'>): string {
  const data = notification.data
  switch (data?.kind) {
    case 'notice':
    case 'decision':
      return data.sourceLabel
    case 'pullRequest':
      return `${data.repo}#${data.number}`
    case 'scheduleFailed':
      return data.taskName
    case 'usageLimit':
    case 'cliRequest':
      return data.conversationTitle
    case 'browserSite':
      return data.profileName
    case 'terminal':
      return data.projectName
    default:
      return 'Sillage'
  }
}

/**
 * Who speaks, where messages are told apart by it. A session's memory names the session, and the
 * bell of a terminal its place: `senderOf` gives both to Sillage or to the project, whose mark
 * already stands on the line.
 */
export function speakerOf(notification: Pick<NotificationDto, 'data'>, t: typeof translate): string {
  if (notification.data?.kind === 'sessionMemory') return notification.data.conversationTitle
  return notification.data?.kind === 'terminal' ? t('panel.tab.terminals') : senderOf(notification)
}

/** Who speaks on a line or over a message. One that kept no facts is named by its source, as the column names it. */
export function speakerName(notification: Pick<NotificationDto, 'data' | 'title'>, sender: NotificationSenderDto | undefined, t: typeof translate): string {
  if (notification.data || !sender) return notification.data ? speakerOf(notification, t) : notification.title
  return describeSender(sender, t).name
}

/** A sender as the column names it: what stands for it, its name. No icon for Sillage, which has its logo. */
export function describeSender({ key, latest }: Pick<NotificationSenderDto, 'key' | 'latest'>, t: typeof translate): { name: string; icon: LucideIcon | null } {
  if (key === SILLAGE_SENDER) return { name: 'Sillage', icon: null }
  // The board speaks of an issue at a time, and is one sender.
  if (latest.source.type === 'board') return { name: t('notifications.sender.board'), icon: SquareKanban }
  const name = latest.data ? speakerOf(latest, t) : latest.title
  switch (latest.data?.kind) {
    case 'pullRequest': return { name, icon: GitPullRequest }
    case 'browserSite': return { name, icon: Globe }
    case 'terminal': return { name, icon: SquareTerminal }
    default: return { name, icon: latest.source.type === 'schedule' ? CalendarClock : MessageSquare }
  }
}

/** Deleting everything a sender sent, in a menu. */
export function senderDeletion(sender: NotificationSenderDto, t: typeof translate): string {
  return t(sender.key === SILLAGE_SENDER ? 'notifications.delete.source' : 'notifications.delete.sourceNamed', { count: sender.total, source: describeSender(sender, t).name })
}

/** What a button did, in place of the buttons. */
export function actionResultText(result: NotificationActionResult, actions: NotificationAction[], t: typeof translate): string {
  if (result.outcome === 'already') return t('notifications.result.already')
  const action = actions.find((entry) => entry.id === result.actionId)
  if (action?.kind === 'reply') return t('notifications.result.answered', { option: action.option })
  if (action?.kind === 'run' && action.operation.type === 'schedule.rerun') return t('notifications.result.retried')
  if (action?.kind === 'run' && action.operation.type === 'action.run') return t('notifications.result.ran', { action: actionLabel(action, t) })
  return t('notifications.result.done')
}

/** Where a session's or a task's message came from: the session that wrote it, or the task whose check printed it. */
export function noticeOrigin(notice: Extract<InAppNotification, { kind: 'notice' }>): { to: string; kind: 'session' | 'task' } {
  if (notice.conversationId) return { kind: 'session', to: conversationPath({ projectId: notice.projectId, id: notice.conversationId }) }
  if (notice.taskId) return { kind: 'task', to: schedulePath({ id: notice.taskId, projectId: notice.projectId }) }
  return { kind: 'task', to: NOTIFICATIONS_PATH }
}

export function openNotificationTarget(target: NotificationTarget, navigate: (to: string) => unknown): void {
  if ('decisionId' in target) openDecision(target.decisionId)
  else navigate(target.to)
}
