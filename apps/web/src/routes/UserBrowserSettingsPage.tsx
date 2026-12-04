import { AppWindow, ArrowUpCircle, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { UserBrowserDeviceDto } from '@sillage/protocol'
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, InfoHint } from '../components/ui'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { InstallBrowserDialog } from '../components/user-browser/InstallBrowserDialog'
import { RenameBrowserDialog } from '../components/user-browser/RenameBrowserDialog'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useLatestExtensionVersion, useRevokeUserBrowser, useUserBrowsers } from '../lib/user-browser'

/** Settings › Browser: the account's browsers linked through the Sillage extension, one per row. */
export function UserBrowserSettingsPage() {
  const t = useTranslate()
  const { data: devices } = useUserBrowsers()
  const { data: latest } = useLatestExtensionVersion()
  const revoke = useRevokeUserBrowser()
  const [adding, setAdding] = useState(false)
  // The extension's “Update” button lands here with `?link=1`: open the download right away.
  const [search, setSearch] = useSearchParams()
  useEffect(() => {
    if (!search.has('link')) return
    setAdding(true)
    setSearch((params) => {
      params.delete('link')
      return params
    }, { replace: true })
  }, [search, setSearch])
  const [removing, setRemoving] = useState<UserBrowserDeviceDto | null>(null)
  const [renaming, setRenaming] = useState<UserBrowserDeviceDto | null>(null)
  const add = <Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-user-browser-add>{t('userBrowser.settings.add')}</Button>

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('userBrowser.settings.title')}
        description={t('userBrowser.settings.description')}
        hint={t('userBrowser.settings.aboutText')}
        action={add}
      />
      {devices === undefined ? null : devices.length === 0 ? (
        <EmptyState icon={<AppWindow size={22} />} title={t('userBrowser.settings.empty')} />
      ) : (
        <div data-user-browser-list>
          <SettingsGroup title={t('userBrowser.settings.linked')} count={devices.length}>
            {devices.map((device) => (
              <SettingsRow
                key={device.id}
                icon={<AppWindow size={16} />}
                title={<><span className="truncate">{device.label}</span><DeviceState device={device} /></>}
                detail={device.online && device.outdated && latest
                  ? t('userBrowser.settings.onlineOutdated', { version: device.version ?? '', latest })
                  : device.online
                  ? t('userBrowser.settings.online', { version: device.version ?? '' })
                  : device.lastSeenAt
                    ? t('userBrowser.settings.seen', { when: relativeDate(device.lastSeenAt) })
                    : t('userBrowser.settings.neverSeen')}
              >
                {device.online && device.outdated ? (
                  <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={14} />} onClick={() => setAdding(true)} data-user-browser-update>
                    {t('userBrowser.settings.update')}
                  </Button>
                ) : null}
                <IconButton size="sm" label={t('userBrowser.settings.rename')} onClick={() => setRenaming(device)} data-user-browser-rename-open>
                  <Pencil size={15} />
                </IconButton>
                <IconButton size="sm" label={t('userBrowser.settings.remove')} onClick={() => setRemoving(device)}>
                  <Trash2 size={15} />
                </IconButton>
              </SettingsRow>
            ))}
          </SettingsGroup>
        </div>
      )}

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
