import { Boxes, CircleCheck, ListChecks, Pencil, Plug, Plus, Server, ShieldCheck, Trash2, Unplug } from 'lucide-react'
import { useState } from 'react'
import type { OpencodeConnectionDto, OpencodeCustomProviderDto, OpencodeProviderDto, OpencodeProviderModelsDto } from '@sillage/protocol'
import { ConnectProviderDialog } from '../components/opencode/ConnectProviderDialog'
import { CUSTOM_KIND_NAMES, CustomProviderDialog } from '../components/opencode/CustomProviderDialog'
import { ProviderModelsDialog } from '../components/opencode/ProviderModelsDialog'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, Tabs } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import {
  useActivateOpencodeCredential,
  useDisconnectOpencodeCredential,
  useOpencodeCustomProviders,
  useOpencodeProviderModels,
  useOpencodeProviders,
  useRemoveOpencodeCustomProvider,
  useRenameOpencodeCredential,
} from '../lib/opencode-providers'
import { useCurrentUser } from '../lib/session'

/**
 * Model providers OpenCode 2 can use, managed from Sillage instead of `opencode auth login` and
 * its configuration file: accounts connected by any method OpenCode offers, and endpoints of the
 * user's own (a compatible server, a runtime on another machine).
 *
 * OpenCode keeps the credentials for the machine's user: every conversation uses them. That makes
 * all of it global configuration, for administrators (scope rule).
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

type Tab = 'connected' | 'custom' | 'models'

export function OpencodeProvidersSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data, error, isPending } = useOpencodeProviders(isAdmin)
  const custom = useOpencodeCustomProviders(isAdmin)
  const [tab, setTab] = useState<Tab>('connected')
  // Read when its tab opens: the catalog may start OpenCode and wait for its lists to fill.
  const offered = useOpencodeProviderModels(isAdmin && tab === 'models')
  const [connecting, setConnecting] = useState(false)
  /** The declared endpoint being edited, `'new'` to add one. */
  const [declaring, setDeclaring] = useState<OpencodeCustomProviderDto | 'new' | null>(null)

  if (!isAdmin) {
    return (
      <div className="flex flex-col gap-4">
        <SettingsHeader title={t('opencodeProviders.section.title')} description={t('opencodeProviders.section.description')} />
        <EmptyState
          icon={<ShieldCheck size={22} />}
          title={t('opencodeProviders.adminOnly.title')}
          description={t('opencodeProviders.adminOnly.description')}
        />
      </div>
    )
  }

  const providers = data?.providers ?? []
  const declared = custom.data?.providers ?? []
  const connections = providers.flatMap((provider) => provider.connections.map((connection) => ({ provider, connection })))

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('opencodeProviders.section.title')}
        description={t('opencodeProviders.section.description')}
        hint={t('opencodeProviders.banner')}
        action={tab === 'connected' ? (
          <Button size="sm" icon={<Plus size={15} />} disabled={!data} onClick={() => setConnecting(true)}>
            {t('opencodeProviders.connect.open')}
          </Button>
        ) : tab === 'custom' ? (
          <Button size="sm" icon={<Plus size={15} />} disabled={!custom.data} onClick={() => setDeclaring('new')}>
            {t('opencodeProviders.custom.add.open')}
          </Button>
        ) : undefined}
      />

      <Tabs
        label={t('opencodeProviders.section.title')}
        value={tab}
        onChange={setTab}
        pinned={false}
        tabs={[
          { value: 'connected', label: t('opencodeProviders.tab.connected') },
          { value: 'custom', label: t('opencodeProviders.tab.custom') },
          { value: 'models', label: t('opencodeProviders.tab.models') },
        ]}
      >
        {tab === 'connected' ? (
          <div className="flex flex-col gap-4">
            {/* A failed read (often an OpenCode too old to list providers) stays above the list, not instead of the page. */}
            {error ? <Banner>{errorOf(error) ?? t('opencodeProviders.loadFailed')}</Banner> : null}
            {error ? null : isPending ? (
              <p className="px-1 text-sm text-ink-faint">{t('opencodeProviders.loading')}</p>
            ) : connections.length === 0 ? (
              <EmptyState
                icon={<Plug size={22} />}
                title={t('opencodeProviders.empty.title')}
                description={t('opencodeProviders.empty.description')}
              />
            ) : (
              <SettingsGroup title={t('opencodeProviders.connected.title')} count={connections.length}>
                {connections.map(({ provider, connection }) => (
                  <ConnectionRow key={`${provider.id}:${connection.type === 'env' ? `env:${connection.name}` : connection.id}`} provider={provider} connection={connection} />
                ))}
              </SettingsGroup>
            )}
          </div>
        ) : tab === 'models' ? (
          <OfferedModels query={offered} />
        ) : declared.length === 0 ? (
          <EmptyState
            icon={<Server size={22} />}
            title={t('opencodeProviders.custom.empty.title')}
            description={t('opencodeProviders.custom.empty.description')}
          />
        ) : (
          <SettingsGroup title={t('opencodeProviders.custom.title')} count={declared.length} hint={t('opencodeProviders.custom.hint')}>
            {declared.map((provider) => <CustomRow key={provider.id} provider={provider} onEdit={() => setDeclaring(provider)} />)}
          </SettingsGroup>
        )}
      </Tabs>

      <ConnectProviderDialog open={connecting} onClose={() => setConnecting(false)} providers={providers} />
      {/* Mounted per opening: the form starts from the entry it edits. */}
      {declaring ? (
        <CustomProviderDialog
          open
          onClose={() => setDeclaring(null)}
          editing={declaring === 'new' ? null : declaring}
          taken={declared.map((provider) => provider.id)}
        />
      ) : null}
    </div>
  )
}

/** One account, or one environment variable, of a provider. */
function ConnectionRow({ provider, connection }: { provider: OpencodeProviderDto; connection: OpencodeConnectionDto }) {
  const t = useTranslate()
  const disconnect = useDisconnectOpencodeCredential()
  const activate = useActivateOpencodeCredential()
  const [confirming, setConfirming] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const providerId = <span className="font-mono text-ink-faint">{provider.id}</span>
  const stale = connection.needsAuth
    ? <Badge tone="caution">{t('opencodeProviders.needsAuth')}</Badge>
    : null

  if (connection.type === 'env') {
    return (
      <SettingsRow
        icon={<Plug size={16} />}
        title={<><span className="truncate">{provider.name}</span><Badge>{t('opencodeProviders.method.env')}</Badge>{stale}</>}
        hintLabel={provider.name}
        hint={connection.needsAuth?.message || t('opencodeProviders.env.hint')}
        detail={<><span className="font-mono">{connection.name}</span> · {providerId}</>}
      />
    )
  }

  // Which account serves only matters when the provider has several.
  const several = provider.connections.filter((entry) => entry.type === 'credential').length > 1
  return (
    <SettingsRow
      icon={<Plug size={16} />}
      title={<>
        <span className="truncate">{provider.name}</span>
        <Badge tone="accent">{t(`opencodeProviders.method.${connection.method}`)}</Badge>
        {several && connection.active ? <Badge tone="positive">{t('opencodeProviders.active')}</Badge> : null}
        {stale}
      </>}
      hintLabel={provider.name}
      hint={connection.needsAuth?.message || undefined}
      detail={<><span>{connection.label}</span>{connection.identity && connection.identity !== connection.label ? <> · <span>{connection.identity}</span></> : null} · {providerId}</>}
    >
      {several && !connection.active ? (
        <IconButton label={t('opencodeProviders.activate.action')} disabled={activate.isPending} onClick={() => activate.mutate(connection.id)}>
          <CircleCheck size={15} />
        </IconButton>
      ) : null}
      <IconButton label={t('opencodeProviders.rename.action')} onClick={() => setRenaming(true)}>
        <Pencil size={15} />
      </IconButton>
      <IconButton label={t('opencodeProviders.disconnect.action')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Unplug size={15} />
      </IconButton>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('opencodeProviders.disconnect.title', { provider: provider.name })}
        confirmLabel={t('opencodeProviders.disconnect.confirm')}
        tone="critical"
        busy={disconnect.isPending}
        onConfirm={() => disconnect.mutate(connection.id, { onSuccess: () => setConfirming(false) })}
      >
        {t('opencodeProviders.disconnect.body')}
        {errorOf(disconnect.error) ? <Banner>{errorOf(disconnect.error)}</Banner> : null}
      </ConfirmDialog>
      {renaming ? <RenameDialog credentialId={connection.id} label={connection.label} onClose={() => setRenaming(false)} /> : null}
    </SettingsRow>
  )
}

function RenameDialog({ credentialId, label, onClose }: { credentialId: string; label: string; onClose: () => void }) {
  const t = useTranslate()
  const rename = useRenameOpencodeCredential()
  const [value, setValue] = useState(label)
  return (
    <FormDialog
      open
      onOpenChange={(next) => { if (!next) onClose() }}
      title={t('opencodeProviders.rename.title')}
      submitLabel={t('common.save')}
      busy={rename.isPending}
      submitDisabled={!value.trim() || value.trim() === label}
      onSubmit={() => rename.mutate({ credentialId, label: value.trim() }, { onSuccess: onClose })}
    >
      <Field label={t('opencodeProviders.name.label')} value={value} onChange={(event) => setValue(event.target.value)} maxLength={60} autoFocus required />
      {errorOf(rename.error) ? <Banner>{errorOf(rename.error)}</Banner> : null}
    </FormDialog>
  )
}

/** One endpoint declared in Sillage. */
function CustomRow({ provider, onEdit }: { provider: OpencodeCustomProviderDto; onEdit: () => void }) {
  const t = useTranslate()
  const remove = useRemoveOpencodeCustomProvider()
  const [confirming, setConfirming] = useState(false)
  const models = provider.models.length
  return (
    <SettingsRow
      icon={<Server size={16} />}
      title={<><span className="truncate">{provider.name}</span><Badge>{CUSTOM_KIND_NAMES[provider.kind]}</Badge></>}
      detail={<>
        <span className="font-mono">{provider.baseUrl}</span>
        {models > 0 ? <> · {t(models === 1 ? 'opencodeProviders.custom.models.count.one' : 'opencodeProviders.custom.models.count.other', { count: models })}</> : null}
      </>}
    >
      <IconButton label={t('opencodeProviders.custom.edit.action')} onClick={onEdit}>
        <Pencil size={15} />
      </IconButton>
      <IconButton label={t('opencodeProviders.custom.remove.action')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('opencodeProviders.custom.remove.title', { name: provider.name })}
        confirmLabel={t('opencodeProviders.custom.remove.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(provider.id, { onSuccess: () => setConfirming(false) })}
      >
        {t('opencodeProviders.custom.remove.body')}
        {errorOf(remove.error) ? <Banner>{errorOf(remove.error)}</Banner> : null}
      </ConfirmDialog>
    </SettingsRow>
  )
}

/**
 * Each provider that brings models, with how many the pickers offer: connected ones, OpenCode's
 * free models, declared endpoints and runtimes found on this machine alike, one row each.
 */
function OfferedModels({ query }: { query: ReturnType<typeof useOpencodeProviderModels> }) {
  const t = useTranslate()
  const [choosing, setChoosing] = useState<OpencodeProviderModelsDto | null>(null)
  const providers = query.data?.providers ?? []
  if (query.error) return <Banner>{errorOf(query.error) ?? t('opencodeProviders.models.loadFailed')}</Banner>
  if (query.isPending) return <p className="px-1 text-sm text-ink-faint">{t('opencodeProviders.models.loading')}</p>
  if (providers.length === 0) {
    return <EmptyState icon={<Boxes size={22} />} title={t('opencodeProviders.models.empty.title')} description={t('opencodeProviders.models.empty.description')} />
  }
  return (
    <>
      <SettingsGroup title={t('opencodeProviders.models.title')} count={providers.length} hint={t('opencodeProviders.models.hint')}>
        {providers.map((provider) => (
          <SettingsRow
            key={provider.id}
            icon={<Boxes size={16} />}
            title={<span className="truncate">{provider.name}</span>}
            detail={<>
              <span className={provider.shown ? 'text-ink-soft' : undefined}>
                {provider.shown
                  ? t('opencodeProviders.models.some', { shown: provider.shown.length, count: provider.models.length })
                  : t('opencodeProviders.models.all', { count: provider.models.length })}
              </span>
              {' · '}<span className="font-mono text-ink-faint">{provider.id}</span>
            </>}
          >
            <IconButton label={t('opencodeProviders.models.choose')} onClick={() => setChoosing(provider)}>
              <ListChecks size={15} />
            </IconButton>
          </SettingsRow>
        ))}
      </SettingsGroup>
      {choosing ? <ProviderModelsDialog provider={choosing} onClose={() => setChoosing(null)} /> : null}
    </>
  )
}
