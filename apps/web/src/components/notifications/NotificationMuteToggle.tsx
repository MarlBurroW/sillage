import { Bell, BellOff } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { useNotificationMutes, useSetNotificationMute } from '../../lib/notifications'
import { useCurrentUser } from '../../lib/session'
import { IconButton, MenuItem } from '../ui'

/**
 * Silences a task's or an automation's notifications for the current account, or brings them
 * back. Shown to whoever receives them, the task's owner: a mute anyone else sets changes nothing
 * they would see. The bell shows the state without hovering.
 */
export function NotificationMuteToggle({ taskId, ownerId, size = 'md', menu = false }: { menu?: boolean; taskId: string; ownerId: string; size?: 'sm' | 'md' }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { data: mutes } = useNotificationMutes()
  const setMute = useSetNotificationMute()
  if (!user || user.id !== ownerId || !mutes) return null
  const muted = mutes.some((mute) => mute.source.type === 'schedule' && mute.source.id === taskId)
  const label = t(muted ? 'notifications.mute.restore' : 'notifications.mute.silence')
  const toggle = () => setMute.mutate({ source: { type: 'schedule', id: taskId }, muted: !muted })
  const icon = muted ? <BellOff size={16} /> : <Bell size={16} />
  if (menu) return <MenuItem icon={icon} disabled={setMute.isPending} onSelect={toggle}>{label}</MenuItem>
  return (
    <IconButton
      size={size}
      label={label}
      aria-pressed={muted}
      data-notification-mute={muted ? 'muted' : 'on'}
      disabled={setMute.isPending}
      className={muted ? 'text-caution' : undefined}
      onClick={toggle}
    >
      {icon}
    </IconButton>
  )
}
