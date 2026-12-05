import { FileText, X } from 'lucide-react'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import type { InAppNotification, NotificationRecordRef } from '@sillage/protocol'
import { useDecisions } from '../lib/decisions'
import { useTranslate } from '../lib/i18n'
import { dismissDecisionToasts, dismissToast, pushToast, useToasts } from '../lib/toasts'
import { wsClient } from '../lib/ws-client'
import { Button, IconButton } from './ui'
import { ActionRunToast } from './actions/ActionRunNotices'
import { CardLaunchToast } from './board/CardLaunchToast'
import { AppUpdatedToast } from './whats-new/AppUpdatedToast'
import { describeNotification, openNotificationTarget } from './notifications/describe'
import { NotificationActionButtons } from './notifications/NotificationActionButtons'
import { attachmentUrl } from './notifications/NotificationContent'

/** Summarize beyond this count: screen-covering stacks are unreadable. */
const VISIBLE = 2

/**
 * App toasts bottom-right on desktop, top on phones. Only actionable decisions, CLIs waiting
 * elsewhere and the end of action runs this tab launched belong here. Servers target visible tabs
 * and send system notifications to other devices.
 */
export function Toaster() {
  const t = useTranslate()
  const toasts = useToasts()
  const { data: pending } = useDecisions('pending')

  useEffect(() => wsClient.onNotify((notification, record) => pushToast(notification, { record })), [])
  // Remove decisions resolved elsewhere through tabs, phones, or deadlines.
  useEffect(() => {
    if (pending) dismissDecisionToasts(new Set(pending.map((decision) => decision.id)))
  }, [pending])

  if (toasts.length === 0) return null
  const shown = toasts.slice(-VISIBLE).reverse()
  const hidden = toasts.length - shown.length

  return (
    <section
      aria-label={t('toast.region')}
      className="pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 flex flex-col gap-2 md:inset-x-auto md:top-auto md:right-4 md:bottom-4 md:w-[24rem]"
    >
      {shown.map((toast) =>
        toast.notification.kind === 'actionRun' ? (
          <ActionRunToast key={toast.id} id={toast.id} notice={toast.notification} />
        ) : toast.notification.kind === 'cardLaunch' ? (
          <CardLaunchToast key={toast.id} id={toast.id} notice={toast.notification} />
        ) : toast.notification.kind === 'appUpdated' ? (
          <AppUpdatedToast key={toast.id} id={toast.id} notice={toast.notification} />
        ) : (
          <ToastCard key={toast.id} id={toast.id} notification={toast.notification} record={toast.record} />
        ),
      )}
      {hidden > 0 ? (
        <p className="surface pointer-events-auto rounded-lg border border-line px-3 py-2 text-xs text-ink-faint shadow-pop">
          {t('toast.more', { count: hidden })}
        </p>
      ) : null}
    </section>
  )
}

function ToastCard({ id, notification, record }: { id: string; notification: InAppNotification; record?: NotificationRecordRef }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const view = describeNotification(notification, t, record?.id)
  // Facts from a newer server: the system notification and the history still carry its text.
  if (!view) return null
  const Icon = view.icon
  const thumbnail = record?.attachments?.find((file) => file.inlineImage)
  const firstFile = record?.attachments?.[0]

  return (
    <div role="status" className="surface pointer-events-auto flex gap-3 rounded-xl border border-accent/40 p-3.5 shadow-pop">
      <span className="mt-0.5 shrink-0 text-accent">
        <Icon size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-accent">{view.title}</p>
        <p className="mt-0.5 line-clamp-2 text-sm font-medium text-ink">{view.headline}</p>
        <p className="mt-0.5 truncate text-xs text-ink-faint">{view.detail}</p>
        {/* The first file as a shortcut, an image shown: what a run produced is often the point.
            The history holds the text and the other files. */}
        {thumbnail ? (
          <a href={attachmentUrl(thumbnail)} target="_blank" rel="noreferrer" className="mt-2 block w-fit">
            <img src={attachmentUrl(thumbnail)} alt={thumbnail.filename} className="max-h-24 rounded-md border border-line object-contain" />
          </a>
        ) : firstFile ? (
          <a href={attachmentUrl(firstFile)} target="_blank" rel="noreferrer" className="mt-2 flex w-fit max-w-full items-center gap-2 rounded-md border border-line bg-sunken px-2 py-1 text-xs hover:text-accent">
            <FileText size={14} className="shrink-0 text-ink-faint" /><span className="truncate">{firstFile.filename}</span>
          </a>
        ) : null}
        <div className="mt-2.5 flex flex-wrap items-start gap-2">
          <Button
            size="sm"
            onClick={() => {
              dismissToast(id)
              openNotificationTarget(view.target, navigate)
            }}
          >
            {view.openLabel}
          </Button>
          {/* A decision with many options answers from its dialog: a toast is no place for a row of six. */}
          {record?.actions.length ? (
            <NotificationActionButtons notificationId={record.id} actions={record.actions} result={null} resolved={false} maxReplies={3}
              onActed={() => dismissToast(id)} onOpen={() => dismissToast(id)} />
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => dismissToast(id)}>
            {t('toast.later')}
          </Button>
        </div>
      </div>
      <IconButton size="sm" label={t('common.close')} onClick={() => dismissToast(id)}>
        <X size={14} />
      </IconButton>
    </div>
  )
}
