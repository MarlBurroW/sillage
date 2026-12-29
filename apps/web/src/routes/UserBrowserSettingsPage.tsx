import { AppWindow, ArrowUpCircle, Ellipsis, Pencil, Plus, Trash2, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import type { UserBrowserDeviceDto } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, ContextMenuItem, EmptyState, IconButton, ListCard, ListRow, Menu, MenuItem, PageState, Tag } from '../components/ui'
import { HeaderAction, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { FeatureSwitch } from '../components/features/FeatureSwitch'
import { InstallBrowserDialog } from '../components/user-browser/InstallBrowserDialog'
import { RenameBrowserDialog } from '../components/user-browser/RenameBrowserDialog'
import { useAwaitedCount } from '../lib/awaited-count'
import { relativeDate } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { useRevokeUserBrowser, useUserBrowsers } from '../lib/user-browser'

/**
 * Settings › Your browser: the person's own browsers, on their machines, linked through the
 * Sillage extension so agents act in them with their accounts. Browsers Sillage runs itself
 * (profiles) have their own section, Sillage browsers.
 */
export function UserBrowserSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const query = useUserBrowsers()
  const { data: devices } = query
  const count = useAwaitedCount('userBrowsers', devices?.length)
  const revoke = useRevokeUserBrowser()
  const [adding, setAdding] = useState(false)
  // The extension's popup lands here with `?link=1`: open the link dialog right away.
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
  // Profiles were a tab of this page until they got their own section: old links still land there.
  if (search.get('tab') === 'profils') return <Navigate to="/settings/navigateurs-sillage" replace />

  return (
    <SettingsStack>
      <SettingsHeader
        title={t('userBrowser.settings.title')}
        description={t('userBrowser.settings.description')}
        hint={t('userBrowser.settings.aboutText')}
        action={phone ? <HeaderAction icon={<Plus size={14} />} label={t('userBrowser.settings.add')} onClick={() => setAdding(true)} data-user-browser-add /> : undefined}
        count={count}
        // An empty list says it itself, where it would be.
        primary={devices?.length === 0 ? null : { icon: <Plus size={16} />, label: t('userBrowser.settings.add'), onSelect: () => setAdding(true), data: { 'data-user-browser-add': '' } }}
      />
      {phone ? <FeatureSwitch id="userBrowser" /> : <FeatureSwitch id="userBrowser" title={t('userBrowser.settings.allow')} hint={t('userBrowser.settings.allow.hint')} />}
      {!phone ? (
        <PageState query={query} tall failed={t('userBrowser.settings.loadError')} icon={<AppWindow size={22} />}
          empty={devices?.length === 0 && { title: t('userBrowser.settings.empty.title'), text: t('userBrowser.settings.empty.text'), action: <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-user-browser-add>{t('userBrowser.settings.add')}</Button> }}>
          {(devices) => (
            <ListCard title={t('userBrowser.settings.linked')} data-user-browser-list="">
              {devices.map((device) => <LinkedBrowser key={device.id} device={device} onUpdate={() => setAdding(true)} onRename={() => setRenaming(device)} onRemove={() => setRemoving(device)} />)}
            </ListCard>
          )}
        </PageState>
      ) : <ExtensionBrowsers
        devices={devices}
        onAdd={() => setAdding(true)}
        onRename={setRenaming}
        onRemove={setRemoving}
      />}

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
        {phone ? <p className="text-sm text-ink-soft">{t('userBrowser.settings.removeBody')}</p> : <p>{t('userBrowser.settings.removeBody')}</p>}
        {!phone && revoke.error ? <Banner>{revoke.error.message}</Banner> : null}
      </ConfirmDialog>
    </SettingsStack>
  )
}

/** A linked browser on larger screens: its state in a tag, what one does with it in its menu, an update beside it. */
function LinkedBrowser({ device, onUpdate, onRename, onRemove }: { device: UserBrowserDeviceDto; onUpdate: () => void; onRename: () => void; onRemove: () => void }) {
  const t = useTranslate()
  const state = deviceState(device)
  const actions = (Item: typeof MenuItem | typeof ContextMenuItem) => <>
    <Item icon={<Pencil size={16} />} onSelect={onRename}><span data-user-browser-rename-open>{t('userBrowser.settings.rename')}</span></Item>
    <Item icon={<Unplug size={16} />} tone="critical" onSelect={onRemove}>{t('userBrowser.settings.remove')}</Item>
  </>
  return (
    <ListRow icon={<AppWindow size={16} />} title={device.label} menu={actions(ContextMenuItem)}
      tag={<Tag tone={state.tone}>{t(state.label, { count: device.heldTabs })}</Tag>}
      detail={seenAs(device, t)}
      trailing={<>
        {device.outdated ? <Button size="sm" variant="secondary" onClick={onUpdate} data-user-browser-update>{t('userBrowser.settings.update')}</Button> : null}
        <Menu trigger={<IconButton size="sm" label={t('userBrowser.settings.actions', { label: device.label })} data-user-browser-menu><Ellipsis size={16} /></IconButton>}>{actions(MenuItem)}</Menu>
      </>} />
  )
}

/** Its version, or since when it has not been seen. */
function seenAs(device: UserBrowserDeviceDto, t: ReturnType<typeof useTranslate>): string {
  if (device.outdated) return t('userBrowser.settings.tooOld', { version: device.version ?? '' })
  if (device.online) return t('userBrowser.settings.online', { version: device.version ?? '' })
  return device.lastSeenAt ? t('userBrowser.settings.seen', { when: relativeDate(device.lastSeenAt) }) : t('userBrowser.settings.neverSeen')
}

/** One state per browser: what agents can do with it right now. */
function deviceState(device: UserBrowserDeviceDto): { label: MessageKey; tone?: 'caution' | 'positive' } {
  // Turned away for speaking an older protocol: it would connect again once updated.
  if (!device.online) return device.outdated ? { label: 'userBrowser.state.tooOld', tone: 'caution' } : { label: 'userBrowser.state.offline' }
  if (!device.enabled) return { label: 'userBrowser.state.off' }
  return { label: device.heldTabs > 1 ? 'userBrowser.state.working.other' : device.heldTabs === 1 ? 'userBrowser.state.working.one' : 'userBrowser.state.available', tone: 'positive' }
}

/** Browsers linked through the extension, one per row; an update or a rename starts from the row. */
function ExtensionBrowsers({ devices, onAdd, onRename, onRemove }: {
  devices: UserBrowserDeviceDto[] | undefined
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
            detail={seenAs(device, t)}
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

function DeviceState({ device }: { device: UserBrowserDeviceDto }) {
  const t = useTranslate()
  const { label, tone = 'neutral' } = deviceState(device)
  return <Badge tone={tone}>{t(label, { count: device.heldTabs })}</Badge>
}
