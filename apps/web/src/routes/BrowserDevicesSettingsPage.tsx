import { Check, Copy, Download, ExternalLink, Laptop, Plus, Puzzle, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, IconButton, InfoHint } from '../components/ui'
import { useBrowserDevices, useEnrollBrowser, useForgetBrowser, type BrowserDevice } from '../lib/browser-devices'
import { useCopy } from '../lib/clipboard'
import { useTranslate } from '../lib/i18n'
import { useRemoteAccess } from '../lib/remote-access'
import { useCurrentUser } from '../lib/session'
import { SectionHeader } from './SettingsPage'

export const browserDevicesPath = '/settings/navigateurs'

export function BrowserDevicesSettingsPage() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const devices = useBrowserDevices()
  const forget = useForgetBrowser()
  const [selected, select] = useState<BrowserDevice | null>(null)
  return <>
    <SectionHeader title={t('devices.title')} />
    <Card>
      <CardHeader title={t('devices.registered')} icon={<Laptop size={18} />}
        hint={<InfoHint label={t('personalBrowser.about')}>{t('devices.availabilityHint')}</InfoHint>}
        actions={<Link className="inline-flex items-center gap-1 p-2 text-sm text-accent" to={browserDevicesPath + '/ajouter'}><Plus size={16} />{t('devices.add')}</Link>} />
      <CardBody>
        {devices.error && <Banner tone="critical">{devices.error.message}</Banner>}
        {devices.isPending && <p role="status">{t('devices.loading')}</p>}
        {devices.data?.devices.length === 0 && <p className="text-sm text-ink-faint">{t('devices.empty')}</p>}
        <ul className="divide-y divide-line">{devices.data?.devices.map(device => <li key={device.id} className="flex items-center gap-3 py-2">
          <Laptop size={16} className="text-ink-soft" />
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{device.name}</p>
            <p className="text-xs text-ink-faint">{t(!device.connected ? 'personalBrowser.state.offline' : device.available ? 'devices.available' : 'devices.unavailable')}</p></div>
          <IconButton label={t('devices.forget', {name: device.name})} onClick={() => select(device)}><Unplug size={16} /></IconButton>
        </li>)}</ul>
      </CardBody>
    </Card>
    {user?.isAdmin && <Link className="mt-4 inline-flex text-sm text-accent hover:underline" to="/settings/outils-agents">{t('settings.section.agentTools')} · {t('agentTools.family.personalBrowser')}</Link>}
    {selected && <ConfirmDialog open onOpenChange={open => { if (!open) select(null) }}
      title={t('devices.forget', {name: selected.name})} confirmLabel={t('personalBrowser.disconnect')} tone="critical"
      busy={forget.isPending} onConfirm={() => forget.mutate(selected.id, {onSuccess: () => select(null)})}>
      {t('devices.forgetHint')}
      {forget.error && <Banner tone="critical">{forget.error.message}</Banner>}
    </ConfirmDialog>}
  </>
}

export function BrowserDeviceAddPage() {
  const t = useTranslate()
  const inDesktop = Boolean(window.sillageDesktop)
  const remote = useRemoteAccess(inDesktop)
  const enrollment = useEnrollBrowser()
  const copy = useCopy()
  const [now, setNow] = useState(Date.now)
  const ticket = enrollment.data
  useEffect(() => {
    if (!ticket) return
    const timeout = setTimeout(() => setNow(Date.now()), Math.max(0, ticket.expiresAt - Date.now()))
    return () => clearTimeout(timeout)
  }, [ticket])
  const fragment = ticket && ticket.expiresAt > now ? '/browser-enrollment#code=' + encodeURIComponent(ticket.code) : null
  const remoteOrigin = inDesktop ? (remote.data?.enabled ? remote.data.url : null) : location.origin
  return <>
    <SectionHeader title={t('devices.add')} />
    <Card><CardHeader title={t('personalBrowser.setup.install')} icon={<Download size={18} />} />
      <CardBody>
        <a className="text-sm font-medium text-accent hover:underline" href="/api/browser-extension/download" download>{t('personalBrowser.setup.download')}</a>
        <details className="mt-2 text-sm text-ink-soft"><summary className="cursor-pointer">{t('personalBrowser.setup.installHelp')}</summary>
          <ol className="list-decimal space-y-1 py-2 pl-6">{(['unzip','extensions','load','open'] as const).map(key =>
            <li key={key}>{t(`personalBrowser.setup.${key}`)}</li>)}</ol>
        </details>
      </CardBody></Card>
    <div className="mt-4"><Card><CardHeader title={t('devices.enroll')} icon={<Puzzle size={18} />} />
      <CardBody>
        {!inDesktop && <p className="mb-3 text-sm">{t('devices.popupAction')}</p>}
        {fragment ? <div className="flex flex-wrap items-center gap-3">
          <a target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm font-medium text-accent" href={location.origin + fragment}>
            <ExternalLink size={16} />{t('devices.openBrowser')}</a>
          {remoteOrigin && <Button size="sm" variant="secondary" icon={copy.state === 'copied' ? <Check size={15} /> : <Copy size={15} />}
            onClick={() => copy.copy(remoteOrigin + fragment)}>{t(copy.state === 'copied' ? 'common.copied' : 'devices.copyLink')}</Button>}
        </div> : <Button size="sm" variant={inDesktop ? 'primary' : 'secondary'} busy={enrollment.isPending}
          onClick={() => enrollment.mutate()}>{t(ticket ? 'devices.newLink' : inDesktop ? 'devices.createLink' : 'devices.otherDevice')}</Button>}
        {inDesktop && !remoteOrigin && <Link className="mt-3 block text-xs text-accent" to="/settings/acces-distant">{t('devices.remoteAccess')}</Link>}
        {enrollment.error && <Banner tone="critical">{enrollment.error.message}</Banner>}
        {copy.state === 'failed' && <Banner tone="critical">{t('code.copy.failed')}</Banner>}
      </CardBody></Card></div>
  </>
}
