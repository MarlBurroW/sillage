import { AppWindow, ArrowUpCircle, Globe, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { UserBrowserDeviceDto } from '@sillage/protocol'
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, Tabs } from '../components/ui'
import { BrowserEngineNotice, BrowserProfileDialog, BrowserProfileRow } from '../components/browser/BrowserProfileRow'
import { useBrowserProfiles } from '../lib/browsers'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { InstallBrowserDialog } from '../components/user-browser/InstallBrowserDialog'
import { RenameBrowserDialog } from '../components/user-browser/RenameBrowserDialog'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useLatestExtensionVersion, useRevokeUserBrowser, useUserBrowsers } from '../lib/user-browser'

type BrowserSettingsTab = 'extension' | 'profils'

/**
 * Settings › Browser: what lets agents act on the web as this account. Two lists in tabs: browsers
 * linked through the Sillage extension (the person's own, on their machine), and personal browser
 * profiles (card #215), persistent browsers held by Sillage that the person signs in to.
 */
export function UserBrowserSettingsPage() {
  const t = useTranslate()
  const [addingProfile, setAddingProfile] = useState(false)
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
  const tab: BrowserSettingsTab = search.get('tab') === 'profils' ? 'profils' : 'extension'
  const setTab = (value: BrowserSettingsTab) => setSearch((params) => {
    if (value === 'extension') params.delete('tab')
    else params.set('tab', value)
    return params
  }, { replace: true })
  const add = tab === 'extension'
    ? <Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-user-browser-add>{t('userBrowser.settings.add')}</Button>
    : <Button size="sm" icon={<Plus size={14} />} onClick={() => setAddingProfile(true)} data-browser-profile-add>{t('browserProfiles.add')}</Button>

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('userBrowser.settings.title')}
        description={t('userBrowser.settings.description')}
        hint={t(tab === 'extension' ? 'userBrowser.settings.aboutText' : 'browserProfiles.about')}
        action={add}
      />
      <Tabs
        label={t('userBrowser.settings.title')}
        tabs={[{ value: 'extension', label: t('userBrowser.tabs.extension') }, { value: 'profils', label: t('userBrowser.tabs.profiles') }]}
        value={tab}
        onChange={setTab}
        pinned={false}
      >
        {tab === 'extension' ? <ExtensionBrowsers
          devices={devices}
          latest={latest ?? null}
          onAdd={() => setAdding(true)}
          onRename={setRenaming}
          onRemove={setRemoving}
        /> : <PersonalBrowserProfiles />}
      </Tabs>

      {addingProfile ? <BrowserProfileDialog projectId={null} onClose={() => setAddingProfile(false)} /> : null}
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

/** Browsers linked through the extension, one per row; an update or a rename starts from the row. */
function ExtensionBrowsers({ devices, latest, onAdd, onRename, onRemove }: {
  devices: UserBrowserDeviceDto[] | undefined
  latest: string | null
  onAdd: () => void
  onRename: (device: UserBrowserDeviceDto) => void
  onRemove: (device: UserBrowserDeviceDto) => void
}) {
  const t = useTranslate()
  if (devices === undefined) return null
  if (devices.length === 0) return <EmptyState icon={<AppWindow size={22} />} title={t('userBrowser.settings.empty')} />
  return (
    <div data-user-browser-list>
      <SettingsGroup title={t('userBrowser.settings.linked')} count={devices.length}>
        {devices.map((device) => (
          <SettingsRow
            key={device.id}
            icon={<AppWindow size={16} />}
            title={<><span className="truncate">{device.label}</span><DeviceState device={device} /></>}
            detail={device.online && device.outdated && latest
              ? t('userBrowser.settings.onlineOutdated', { version: device.version ?? '', latest })
              : device.outdated
              ? t('userBrowser.settings.tooOld', { version: device.version ?? '' })
              : device.online
              ? t('userBrowser.settings.online', { version: device.version ?? '' })
              : device.lastSeenAt
                ? t('userBrowser.settings.seen', { when: relativeDate(device.lastSeenAt) })
                : t('userBrowser.settings.neverSeen')}
          >
            {device.outdated ? (
              <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={14} />} onClick={onAdd} data-user-browser-update>
                {t('userBrowser.settings.update')}
              </Button>
            ) : null}
            <IconButton size="sm" label={t('userBrowser.settings.rename')} onClick={() => onRename(device)} data-user-browser-rename-open>
              <Pencil size={15} />
            </IconButton>
            <IconButton size="sm" label={t('userBrowser.settings.remove')} onClick={() => onRemove(device)}>
              <Trash2 size={15} />
            </IconButton>
          </SettingsRow>
        ))}
      </SettingsGroup>
    </div>
  )
}

/** The account's own browser profiles, usable by all its sessions in every project. */
function PersonalBrowserProfiles() {
  const t = useTranslate()
  const { data: profiles } = useBrowserProfiles(null)
  return (
    <div className="flex flex-col gap-4" data-browser-profile-list>
      <BrowserEngineNotice />
      {profiles === undefined ? null : profiles.length === 0 ? (
        <EmptyState icon={<Globe size={22} />} title={t('browserProfiles.empty')} description={t('browserProfiles.empty.personal')} />
      ) : (
        <SettingsGroup title={t('browserProfiles.personal')} count={profiles.length}>
          {profiles.map((profile) => <BrowserProfileRow key={profile.id} profile={profile} />)}
        </SettingsGroup>
      )}
    </div>
  )
}

/** One state per row: what agents can do with this browser right now. */
function DeviceState({ device }: { device: UserBrowserDeviceDto }) {
  const t = useTranslate()
  // Turned away for speaking an older protocol: it would connect again once updated.
  if (!device.online && device.outdated) return <Badge tone="caution">{t('userBrowser.state.tooOld')}</Badge>
  if (!device.online) return <Badge tone="neutral">{t('userBrowser.state.offline')}</Badge>
  if (!device.enabled) return <Badge tone="neutral">{t('userBrowser.state.off')}</Badge>
  return (
    <Badge tone="positive">
      {device.heldTabs > 0
        ? t(device.heldTabs > 1 ? 'userBrowser.state.working.other' : 'userBrowser.state.working.one', { count: device.heldTabs })
        : t('userBrowser.state.available')}
    </Badge>
  )
}
