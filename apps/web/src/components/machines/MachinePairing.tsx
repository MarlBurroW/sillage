import { allowedMachineAccess, type MachineAccess, MACHINE_INVITE_MINUTES, type MachinePair, type Machines } from '@sillage/protocol'
import { Copy, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useCopy } from '../../lib/clipboard'
import { useFeature, useUpdateFeatures } from '../../lib/features'
import { type MessageKey, useTranslate } from '../../lib/i18n'
import { useDiscovery, useMachineActions } from '../../lib/machines'
import { useNow } from '../../lib/now'
import { useProjects } from '../../lib/projects'
import { useUserSettings } from '../../lib/user-settings'
import { ProjectSelector } from '../ProjectSelector'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, CheckBox, Field, IconButton, InfoHint, Segmented, Select } from '../ui'

export const machinePermissionLabels = {
  worktrees: 'machines.trees.create', actions: 'panel.tab.actions', organize: 'machines.organize', entries: 'machines.workspace.entries', git: 'panel.tab.git', terminal: 'panel.tab.terminals', preview: 'panel.tab.preview',
} as const

type Props = { data: Machines; close: () => void }

function Verification({ request }: { request: MachinePair }) {
  const t = useTranslate()
  return <div className="space-y-1 text-center">
    <div className="font-mono text-xl font-medium">{request.verification}</div>
    <div className="text-sm text-ink-soft">{t('machines.pending', { time: new Date(request.expiresAt).toLocaleTimeString() })}</div>
  </div>
}

export function GrantDialog({ close, data, request, editing }: Props & { request?: MachinePair; editing?: Machines['grants'][number] }) {
  const t = useTranslate()
  const { invite, approve, permissions: editAccess } = useMachineActions()
  const { data: projects, error } = useProjects()
  const [mode, setMode] = useState(editing?.projectIds ? 'selected' : 'all')
  const [selection, select] = useState<string[]>(editing?.projectIds ?? [])
  const [files, setFiles] = useState(!!editing?.files)
  const [rights, setRights] = useState<MachineAccess>(editing?.access ?? [])
  const [writable, setWritable] = useState(!!editing?.writable)
  const [local, setLocal] = useState(!!data.lan?.active)
  const [label, setLabel] = useState(request?.address ?? '')
  const [verified, setVerified] = useState(false)
  const now = useNow(1000, !!request || !!invite.data)
  const expired = request && (!data.lan?.requests.some(pair => pair.id === request.id) || request.expiresAt <= now)
  const copy = useCopy()
  const options = (projects ?? []).filter((p) => !p.archivedAt).map((p) => ({ value: p.id, label: p.name, project: p }))
  const available = new Set(options.map(option => option.value))
  const projectIds = mode === 'all' ? null : selection.filter(id => available.has(id))
  const scopeChanged = !!editing && editing.projectIds !== undefined &&
    (mode !== (editing.projectIds ? 'selected' : 'all') || JSON.stringify(selection) !== JSON.stringify(editing.projectIds))
  const noProject = (!editing || scopeChanged) && projectIds?.length === 0
  const toggle = (key: MachineAccess[number], checked: boolean) => {
    const next = checked ? [...rights, key] : rights.filter(item => item !== key)
    setRights(allowedMachineAccess(next, writable, files, data.previewNeedsTerminal))
  }
  const order: MachineAccess = data.previewNeedsTerminal
    ? ['git', 'worktrees', 'entries', 'organize', 'actions', 'terminal', 'preview']
    : ['git', 'worktrees', 'entries', 'organize', 'actions', 'preview', 'terminal']
  const permissions: Record<MachineAccess[number], [MessageKey, MessageKey]> = {
    worktrees: [machinePermissionLabels.worktrees, 'machines.trees.hint'],
    actions: [machinePermissionLabels.actions, 'machines.actions.hint'],
    organize: [machinePermissionLabels.organize, 'machines.organizeHint'],
    entries: [machinePermissionLabels.entries, 'machines.workspace.entriesHint'],
    git: writable ? ['machines.workspace.gitEdit', 'machines.workspace.gitWrite'] : ['machines.workspace.gitView', 'machines.workspace.gitRead'],
    terminal: ['machines.workspace.terminalAccess', 'machines.workspace.terminalHint'],
    preview: data.previewNeedsTerminal ? ['machines.workspace.previewLinked', 'machines.workspace.previewLinkedHint'] : [machinePermissionLabels.preview, 'machines.workspace.previewHint'],
  }
  const action = editing ? editAccess : request ? approve : invite
  if (invite.data) {
    const invitation = invite.data
    return <FormDialog open onOpenChange={close} title={t('machines.code')} dirty={false}
      submitLabel={t('common.close')} onSubmit={close}>
      {invitation.expiresAt <= now ? <Banner tone="caution">{t('error.machine_expired')}</Banner> : <>
        <Field label={t('machines.pending', { time: new Date(invitation.expiresAt).toLocaleTimeString() })} readOnly value={invitation.code} onFocus={(e) => e.target.select()} />
        <Button variant="secondary" icon={<Copy size={16} />} onClick={() => copy.copy(invitation.code)}>
          {t(copy.state === 'copied' ? 'remoteAccess.address.copied' : 'machines.copy')}
        </Button>
        <Banner tone="info">{t('machines.once', { minutes: MACHINE_INVITE_MINUTES })}</Banner>
      </>}
    </FormDialog>
  }
  const losingShells = editing?.access?.includes('terminal') && !rights.includes('terminal')
  const removingProject = editing?.access?.includes('terminal') && scopeChanged && projectIds &&
    (!editing.projectIds || editing.projectIds.some(id => !projectIds.includes(id)))
  return <FormDialog open onOpenChange={close} title={editing ? t('machines.editAccessTitle', { name: editing.label }) : t(request ? 'machines.verify' : 'machines.invite')}
    submitLabel={t(editing ? 'common.save' : request ? 'machines.approve' : 'machines.create')} busy={action.isPending}
    submitDisabled={!!noProject || (!editing && !label.trim()) || (!!request && (!verified || expired))} dirty={false}
    onSubmit={() => {
      if (noProject) return
      const access = allowedMachineAccess(rights, writable, files, data.previewNeedsTerminal)
      if (editing) {
        editAccess.mutate({ id: editing.id, accessVersion: editing.accessVersion ?? 0, writable, files, access, ...(scopeChanged ? { projectIds } : {}) }, { onSuccess: close })
        return
      }
      // Keep the existing single-project form accepted by older local servers.
      const scope = projectIds && projectIds.length > 1 ? { projectIds } : { projectId: projectIds ? projectIds[0]! : null }
      const body = { ...scope, label, writable, files, ...(access.length ? { access } : {}) }
      if (!request) invite.mutate({ ...body, local })
      else if (verified && !expired) approve.mutate({ ...body, id: request.id }, { onSuccess: close })
    }}>
    {request ? <>
      <Verification request={request} />
      {expired ? <Banner tone="caution">{t('error.machine_expired')}</Banner>
        : <CheckBox checked={verified} onChange={setVerified}>{t('machines.match')}</CheckBox>}
    </> : null}
    {!editing && <>
    <Field label={t('machines.label')} value={label} maxLength={64} onChange={(e) => setLabel(e.target.value)} />
    {!request && data.lan?.active && data.origin ? <Select label={t('machines.route')} value={local ? 'lan' : 'https'}
      options={[{ value: 'lan', label: t('machines.lan') }, { value: 'https', label: data.origin }]} onChange={route => setLocal(route === 'lan')} /> : null}
    </>}
    {editing && editing.projectIds === undefined ? <strong className="truncate text-sm">{editing.project ?? t('machines.everyProject')}</strong> : <>
      <Select label={t('apiTokens.projects.access')} value={mode} onChange={setMode}
        options={[{ value: 'all', label: t('machines.everyProject') }, { value: 'selected', label: t('apiTokens.projects.selected') }]} />
      {projectIds && <ProjectSelector multiple label={t('apiTokens.projects.label')} value={projectIds} onChange={select}
        options={options} disabled={!options.length || action.isPending} />}
      {projectIds && projects && selection.length > projectIds.length && <Banner tone="caution">{t('machines.projectsMissing')}</Banner>}
      {error ? <Banner tone="caution">{error.message}</Banner> : null}
    </>}
    <div className="grid grid-cols-[3fr_2fr] gap-2 phone:grid-cols-1">
      <CheckBox className="col-span-full" checked={writable} onChange={value => {
        setWritable(value)
        // A read-only grant must not silently grow file edits or commits.
        if (value) setFiles(false)
        setRights(value ? [] : allowedMachineAccess(rights, false, files))
      }}>{t('machines.write')}</CheckBox>
      <div className="flex items-center gap-1">
        <CheckBox checked={files} onChange={value => {
          setFiles(value)
          setRights(allowedMachineAccess(rights, writable, value))
        }}>{t('machines.files.share')}</CheckBox>
        <InfoHint label={t('machines.files.share')}>{t(writable ? 'machines.files.editHint' : 'machines.files.readHint')}</InfoHint>
      </div>
      {allowedMachineAccess(order, writable, files).map(key => {
        const [title, hint] = permissions[key]
        const label = t(title)
        const disabled = key === 'preview' && data.previewNeedsTerminal && !rights.includes('terminal')
        return <div key={key} className={key === 'terminal' || (key === 'preview' && data.previewNeedsTerminal) ? 'col-span-full flex items-center gap-1' : 'flex items-center gap-1'}>
          <CheckBox checked={rights.includes(key)} disabled={disabled} onChange={value => toggle(key, value)}>
            {label}
          </CheckBox>
          <InfoHint label={label}>{t(hint)}</InfoHint>
        </div>
      })}
    </div>
    <Banner tone={writable ? 'caution' : 'info'}>{t(rights.includes('terminal') ? 'machines.workspace.terminalHint' : writable ? 'machines.writeHint' : 'machines.scope')}</Banner>
    {losingShells ? <Banner tone="caution">{t('machines.closeTerminals')}</Banner>
      : removingProject ? <Banner tone="caution">{t('machines.closeRemoved')}</Banner> : null}
    {action.error ? <Banner tone="critical">{action.error.message}</Banner> : null}
  </FormDialog>
}

export function ConnectDialog({ data, close }: Props) {
  const t = useTranslate()
  const { pair, connect, finish } = useMachineActions()
  const [mode, setMode] = useState<'lan' | 'code'>(data.lan?.addresses.length ? 'lan' : 'code')
  const [address, setAddress] = useState('')
  const [manual, setManual] = useState('')
  const [code, setCode] = useState('')
  const [verified, setVerified] = useState(false)
  const features = useUpdateFeatures()
  const visible = useFeature('machines')
  const { data: settings } = useUserSettings()
  const local = mode === 'lan'
  const nearby = useDiscovery(local)
  const now = useNow(1000, !!pair.data)
  const selected = address && address !== 'manual' ? address : manual.trim()
  const action = local ? pair : connect

  function linked() {
    // Respect a deliberate opt-out even when linking another device.
    if (!visible && settings && settings.features?.machines === undefined) features.mutate({ machines: true })
    close()
  }
  if (pair.data) {
    const request = pair.data
    const expired = request.expiresAt <= now
    return <FormDialog open onOpenChange={close} title={t('machines.verify')} dirty={false}
      onBack={() => { pair.reset(); finish.reset(); setVerified(false) }}
      submitLabel={t('machines.finish')} submitDisabled={!verified || expired} busy={finish.isPending}
      onSubmit={() => verified && !expired && finish.mutate(request.id, { onSuccess: linked })}>
      <Verification request={request} />
      {expired ? <Banner tone="caution">{t('error.machine_expired')}</Banner> : <>
        <Banner tone="info">{t('machines.verifyThere', { address: request.address })}</Banner>
        <CheckBox checked={verified} onChange={setVerified}>{t('machines.match')}</CheckBox>
      </>}
      {finish.error ? <Banner tone="critical">{finish.error.message}</Banner> : null}
    </FormDialog>
  }

  return <FormDialog open onOpenChange={close} title={t('machines.connect')} dirty={false}
    submitLabel={t(local ? 'machines.request' : 'machines.connect')} submitDisabled={local ? !selected : !code.trim()} busy={action.isPending}
    onSubmit={() => local ? pair.mutate(selected) : connect.mutate({ code }, { onSuccess: linked })}>
    {data.lan ? <Segmented label={t('machines.route')} fill value={mode} onChange={setMode}
      options={[{ value: 'lan', label: t('machines.local') }, { value: 'code', label: t('machines.byCode') }]} /> : null}
    {local ? <>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Select label={t('machines.nearby')} value={address || null} placeholder={t(nearby.isFetching ? 'machines.searching' : 'machines.choose')}
            onChange={setAddress} options={[
              ...(nearby.data ?? []).map(item => ({ value: item.address, label: item.name + ' · ' + item.address })),
              { value: 'manual', label: t('machines.manual') },
            ]} />
        </div>
        <IconButton label={t('machines.scan')} disabled={nearby.isFetching} onClick={() => void nearby.refetch()}><RefreshCw size={16} /></IconButton>
      </div>
      {address === 'manual' || (!address && !nearby.isFetching && !nearby.data?.length) ?
        <Field label={t('machines.host')} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254} value={manual} onChange={(e) => setManual(e.target.value)} /> : null}
      {!nearby.isFetching && !nearby.data?.length ? <Banner tone="info">{t('machines.enableThere')}</Banner> : null}
    </> : <>
      <Field label={t('machines.code')} type="password" autoComplete="off" value={code}
        maxLength={4096} onChange={(e) => setCode(e.target.value)} />
      <Banner tone="info">{t('machines.paste')}</Banner>
    </>}
    {action.error ? <Banner tone="critical">{action.error.message}</Banner> : null}
  </FormDialog>
}
