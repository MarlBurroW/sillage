import { type MachinePair, type Machines } from '@sillage/protocol'
import { ArrowDownLeft, ArrowUpRight, Monitor, Network, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MachineProjects } from '../components/machines/MachineProjects'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { Banner, Button, ConfirmDialog, PageState, Select, Switch, Tabs } from '../components/ui'
import { ConnectDialog, GrantDialog, machinePermissionLabels } from '../components/machines/MachinePairing'
import { useFeature, useUpdateFeatures } from '../lib/features'
import { useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { useMachineActions, useMachines } from '../lib/machines'

type Section = 'links' | 'grants'
type Removal = { kind: Section; id: string; name: string }

export function MachinesSettingsPage() {
  const t = useTranslate()
  const [section, setSection] = useState<Section>('links')
  const query = useMachines(true, section === 'grants')
  const visible = useFeature('machines')
  const update = useUpdateFeatures()
  return <>
    <SettingsHeader title={t('features.machines')} description={t('features.machines.hint')} hint={t('machines.scope')} />
    <Tabs label={t('features.machines')} value={section} onChange={setSection} tabs={[
        { value: 'links', label: t('machines.links') }, { value: 'grants', label: t('machines.grants') },
      ]}>
    <SettingsStack>
      <SettingsGroup>
        <SettingsRow title={t('machines.show')} icon={<Network size={16} />} save={update} hint={t('machines.showHint')}>
          <Switch label={t('machines.show')} checked={visible} disabled={update.isPending} onCheckedChange={(machines) => update.mutate({ machines })} />
        </SettingsRow>
      </SettingsGroup>
      <PageState query={query} rows={2} failed={t('machines.loadError')}>
        {(data) => <Connections key={section} section={section} data={data} />}
      </PageState>
    </SettingsStack>
    </Tabs>
  </>
}

function Connections({ section, data }: { section: Section; data: Machines }) {
  const t = useTranslate()
  const desktop = useCapability('remoteAccess')
  const [adding, setAdding] = useState(false)
  const [selectedId, setSelected] = useState<string>()
  const selected = data.links.find(link => link.id === selectedId)
  const [editing, setEditing] = useState<Machines['grants'][number]>()
  const [removal, setRemoval] = useState<Removal>()
  const { remove, lan, decline } = useMachineActions()
  const [approving, setApproving] = useState<MachinePair>()
  const [choose, setChoose] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const network = data.lan
  const incoming = section === 'grants'
  const action = incoming ? t('machines.invite') : t('machines.connect')
  const forget = incoming ? t('machines.revoke') : t('machines.forget')
  return <>
    <SettingsGroup>
      {incoming && network ? <SettingsRow title={t('machines.lan')} icon={<Network size={16} />} save={lan}
        detail={network.address ?? (network.addresses.length ? undefined : t('machines.noLan'))} hint={t('machines.lanHint')}
        status={network.address && !network.active ? t('machines.inactive') : undefined}>
        {network.address && !network.active && network.addresses.length ? <Button size="sm" variant="secondary"
          onClick={() => { setAddress(network.addresses[0]!); setChoose(true) }}>{t('machines.changeAddress')}</Button> : null}
        <Switch label={t('machines.lan')} checked={!!network.address} disabled={lan.isPending || (!network.address && !network.addresses.length)}
          onCheckedChange={enabled => {
            if (!enabled) lan.mutate(null)
            else { setAddress(network.addresses[0] ?? null); setChoose(true) }
          }} />
      </SettingsRow> : null}
      {incoming && network?.requests.map(request => <SettingsRow key={request.id} icon={<Monitor size={16} />}
        title={t('machines.requestFrom', { address: request.address })} detail={request.verification}>
        <Button size="sm" onClick={() => setApproving(request)}>{t('machines.verify')}</Button>
        <Button size="sm" variant="ghost" busy={decline.isPending} onClick={() => decline.mutate(request.id)}>{t('machines.decline')}</Button>
      </SettingsRow>)}
      {incoming && desktop ? <SettingsRow title={t('machines.tailscale')} detail={data.origin ?? undefined}>
        <Link className="text-accent hover:underline" to="/settings/acces-distant">{t('settings.section.remoteAccess')}</Link>
      </SettingsRow> : null}
      <SettingsRow title={incoming ? t('machines.byCode') : t('machines.other')} icon={incoming ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />}
        detail={incoming && !network?.active ? data.origin ?? t('machines.address') : undefined}
        hint={incoming ? t('machines.scope') : t('machines.paste')}>
        <Button size="sm" disabled={incoming && !data.origin && !network?.active} icon={<Plus size={14} />} onClick={() => setAdding(true)}>{action}</Button>
      </SettingsRow>
      {incoming ? data.grants.map((grant) => (
        <SettingsRow key={grant.id} icon={<Monitor size={16} />} title={grant.label} detail={[grant.local ? t('machines.local') : 'HTTPS', grant.project ?? (grant.projectIds ? t('projectSelector.count', { count: grant.projectIds.length }) : t('machines.everyProject')), grant.files && t('machines.files.share'), ...(grant.access ?? []).map(key => t(machinePermissionLabels[key]))].filter(Boolean).join(' · ')}
          status={grant.expiresAt ? t('machines.pending', { time: new Date(grant.expiresAt).toLocaleTimeString() }) : t(grant.writable ? 'machines.writable' : 'machines.authorized')}>
          {grant.expiresAt === null && <Button size="sm" variant="secondary" onClick={() => setEditing(grant)}>{t('machines.editAccess')}</Button>}
          <Button size="sm" variant="ghost" onClick={() => setRemoval({ kind: section, id: grant.id, name: grant.label })}>{forget}</Button>
        </SettingsRow>
      )) : data.links.map((link) => (
        <SettingsRow key={link.id} icon={<Monitor size={16} />} title={link.name} detail={[link.project ?? (link.projectCount != null ? t('projectSelector.count', { count: link.projectCount }) : t('machines.everyProject')), link.files && t('machines.files.share'), ...(link.access ?? []).map(key => t(machinePermissionLabels[key]))].filter(Boolean).join(' · ')}
          status={t(link.writable ? 'machines.writable' : 'machines.authorized')}>
          <Button size="sm" variant="secondary" onClick={() => setSelected(link.id)}>{t('machines.view')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setRemoval({ kind: section, id: link.id, name: link.name })}>{forget}</Button>
        </SettingsRow>
      ))}
    </SettingsGroup>
    {choose && network ? <FormDialog open onOpenChange={() => setChoose(false)} title={t('machines.lan')} busy={lan.isPending}
      submitLabel={t('machines.enable')} submitDisabled={!address}
      onSubmit={() => lan.mutate(address, { onSuccess: () => setChoose(false) })}>
      <Select label={t('machines.addressField')} value={address} onChange={setAddress}
        options={network.addresses.map(value => ({ value, label: value }))} />
      <Banner tone="info">{t('machines.lanHint')}</Banner>
      {lan.error ? <Banner tone="critical">{lan.error.message}</Banner> : null}
    </FormDialog> : null}
    {incoming && decline.error ? <Banner tone="critical">{decline.error.message}</Banner> : null}
    {editing && <GrantDialog data={data} editing={editing} close={() => setEditing(undefined)} />}
    {approving || (adding && incoming) ? <GrantDialog data={data} request={approving}
      close={() => { setApproving(undefined); setAdding(false) }} /> : null}
    {adding && !incoming ? <ConnectDialog data={data} close={() => setAdding(false)} /> : null}
    {selected ? <MachineProjects link={selected} close={() => setSelected(undefined)} /> : null}
    {removal ? <ConfirmDialog open title={forget} confirmLabel={forget} tone="critical" busy={remove.isPending}
      onOpenChange={() => { remove.reset(); setRemoval(undefined) }}
      onConfirm={() => remove.mutate(removal, { onSuccess: () => setRemoval(undefined) })}>
      {t(incoming ? 'machines.revokeHint' : 'machines.forgetHint', { name: removal.name })}
      {remove.error ? <Banner tone="critical">{remove.error.message}</Banner> : null}
    </ConfirmDialog> : null}
  </>
}
