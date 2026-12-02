import { AppWindow, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { UserBrowserDeviceDto } from '@sillage/protocol'
import { Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, EmptyState, IconButton, InfoHint } from '../components/ui'
import { InstallBrowserDialog } from '../components/user-browser/InstallBrowserDialog'
import { RenameBrowserDialog } from '../components/user-browser/RenameBrowserDialog'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useRevokeUserBrowser, useUserBrowsers } from '../lib/user-browser'
import { SectionHeader } from './SettingsPage'

/** Settings › Browser: the account's browsers linked through the Sillage extension, one per row. */
export function UserBrowserSettingsPage() {
  const t = useTranslate()
  const { data: devices } = useUserBrowsers()
  const revoke = useRevokeUserBrowser()
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<UserBrowserDeviceDto | null>(null)
  const [renaming, setRenaming] = useState<UserBrowserDeviceDto | null>(null)
  const add = <Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-user-browser-add>{t('userBrowser.settings.add')}</Button>

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t('userBrowser.settings.title')} description={t('userBrowser.settings.description')} />
      <Card>
        <CardHeader
          title={t('userBrowser.settings.linked')}
          icon={<AppWindow size={16} />}
          hint={<InfoHint label={t('userBrowser.settings.about')}>{t('userBrowser.settings.aboutText')}</InfoHint>}
          actions={devices?.length ? add : undefined}
        />
        <CardBody>
          {devices === undefined ? null : devices.length === 0 ? (
            <EmptyState icon={<AppWindow size={20} />} title={t('userBrowser.settings.empty')} action={add} />
          ) : (
            <ul className="flex flex-col" data-user-browser-list>
              {devices.map((device) => (
                <li key={device.id} className="flex items-center gap-3 border-t border-line py-3 first:border-t-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{device.label}</p>
                    <p className="text-xs text-ink-faint">
                      {device.online
                        ? t('userBrowser.settings.online', { version: device.version ?? '' })
                        : device.lastSeenAt
                          ? t('userBrowser.settings.seen', { when: relativeDate(device.lastSeenAt) })
                          : t('userBrowser.settings.neverSeen')}
                    </p>
                  </div>
                  <DeviceState device={device} />
                  <IconButton size="sm" label={t('userBrowser.settings.rename')} onClick={() => setRenaming(device)} data-user-browser-rename-open>
                    <Pencil size={15} />
                  </IconButton>
                  <IconButton size="sm" label={t('userBrowser.settings.remove')} onClick={() => setRemoving(device)}>
                    <Trash2 size={15} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <InstallBrowserDialog open={adding} onOpenChange={setAdding} />
      {renaming ? <RenameBrowserDialog key={renaming.id} device={renaming} onClose={() => setRenaming(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null) }}
        title={t('userBrowser.settings.removeTitle', { label: removing?.label ?? '' })}
        confirmLabel={t('userBrowser.settings.remove')}
        tone="critical"
        busy={revoke.isPending}
        onConfirm={() => {
          if (removing) revoke.mutate(removing.id, { onSuccess: () => setRemoving(null) })
        }}
      >
        <p className="text-sm text-ink-soft">{t('userBrowser.settings.removeBody')}</p>
      </ConfirmDialog>
    </div>
  )
}

/** One state per row: what agents can do with this browser right now. */
function DeviceState({ device }: { device: UserBrowserDeviceDto }) {
  const t = useTranslate()
  if (!device.online) return <Badge tone="neutral">{t('userBrowser.state.offline')}</Badge>
  if (!device.userScripts) {
    return (
      <span className="flex items-center">
        <Badge tone="caution">{t('userBrowser.state.scriptsOff')}</Badge>
        <InfoHint label={t('userBrowser.state.scriptsOff')}>{t('userBrowser.state.scriptsOffText')}</InfoHint>
      </span>
    )
  }
  if (!device.enabled) return <Badge tone="neutral">{t('userBrowser.state.off')}</Badge>
  return (
    <Badge tone="positive">
      {device.heldTabs > 0
        ? t(device.heldTabs > 1 ? 'userBrowser.state.working.other' : 'userBrowser.state.working.one', { count: device.heldTabs })
        : t('userBrowser.state.available')}
    </Badge>
  )
}
