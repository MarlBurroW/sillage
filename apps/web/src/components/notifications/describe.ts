import { Bell, CalendarX2, CircleHelp, Database, Hourglass, KeyRound, ShieldQuestion, type LucideIcon } from 'lucide-react'
import { conversationPath, type CliRequestKind, type InAppNotification, type NotificationDto } from '@sillage/protocol'
import type { NavigateFunction } from 'react-router-dom'
import { formatBytes } from '../../lib/attachments'
import { openDecision } from '../../lib/decisions'
import { locale, type MessageKey, type translate } from '../../lib/i18n'
import { describeUsageLimitStop } from '../../lib/usage-limit'
import { toastQuestion } from '../decisions/decision-text'

/** Where a notification leads: a page, or the decision dialog that opens over any page. */
export type NotificationTarget = { to: string } | { decisionId: string }

/**
 * What a notification says, in the reader's language. One composition shared by the toast,
 * Activity's row and the history page, each laying it out its own way.
 */
export interface NotificationView {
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
}

/** Null for facts this client does not know yet (a newer server): callers fall back to the producer's text. */
export function describeNotification(notification: InAppNotification, t: typeof translate): NotificationView | null {
  switch (notification.kind) {
    case 'storage':
      return {
        icon: Database,
        title: t('toast.storage.title'),
        headline: t(notification.reason === 'database' ? 'toast.storage.database' : 'toast.storage.disk', { size: formatBytes(notification.bytes) }),
        detail: t('toast.storage.detail'),
        openLabel: t('toast.storage.open'),
        target: { to: '/settings/stockage' },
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
    case 'credentialExpiry':
      return {
        icon: KeyRound,
        title: t('claudeAccounts.host.attention'),
        headline: t('claudeAccounts.host.expires', { date: new Date(notification.loginExpiresAt).toLocaleDateString(locale()) }),
        detail: t('claudeAccounts.host.estimate'),
        openLabel: t('claudeAccounts.host.open'),
        target: { to: '/settings/comptes-claude' },
      }
    case 'scheduleFailed':
      return {
        icon: CalendarX2,
        title: t('toast.scheduleFailed.title'),
        headline: notification.taskName,
        detail: notification.error,
        openLabel: t('toast.scheduleFailed.open'),
        target: { to: `/p/${notification.projectId}/schedules/${notification.taskId}` },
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
  return (notification.data ? describeNotification(notification.data, t) : null) ?? {
    icon: Bell,
    title: notification.title,
    headline: notification.body,
    detail: null,
    openLabel: t('notifications.open'),
    target: { to: notification.url },
  }
}

export function openNotificationTarget(target: NotificationTarget, navigate: NavigateFunction): void {
  if ('decisionId' in target) openDecision(target.decisionId)
  else navigate(target.to)
}
