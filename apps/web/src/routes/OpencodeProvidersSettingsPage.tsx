import { Plug, Plus, Search, ShieldCheck, Unplug } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { OpencodeConnectionDto, OpencodeProviderDto } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, cx } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useConnectOpencodeKey, useDisconnectOpencodeCredential, useOpencodeProviders } from '../lib/opencode-providers'
import { useCurrentUser } from '../lib/session'

/**
 * Model providers OpenCode 2 can use, connected from Sillage instead of `opencode auth login`.
 *
 * OpenCode keeps the credential for the machine's user: every conversation, and the TUI, use it.
 * That makes it global configuration, for administrators (scope rule). This first step offers
 * API keys; OAuth and device-code methods stay in the terminal for now.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

export function OpencodeProvidersSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data, error, isPending } = useOpencodeProviders(isAdmin)
  const [connecting, setConnecting] = useState(false)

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
  const connections = providers.flatMap((provider) => provider.connections.map((connection) => ({ provider, connection })))

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('opencodeProviders.section.title')}
        description={t('opencodeProviders.section.description')}
        hint={t('opencodeProviders.banner')}
        action={
          <Button size="sm" icon={<Plus size={15} />} disabled={!data} onClick={() => setConnecting(true)}>
            {t('opencodeProviders.connect.open')}
          </Button>
        }
      />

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

      <ConnectDialog open={connecting} onClose={() => setConnecting(false)} providers={providers} />
    </div>
  )
}

/** One credential, or one environment variable, of a provider. */
function ConnectionRow({ provider, connection }: { provider: OpencodeProviderDto; connection: OpencodeConnectionDto }) {
  const t = useTranslate()
  const disconnect = useDisconnectOpencodeCredential()
  const [confirming, setConfirming] = useState(false)
  const providerId = <span className="font-mono text-ink-faint">{provider.id}</span>

  if (connection.type === 'env') {
    return (
      <SettingsRow
        icon={<Plug size={16} />}
        title={<><span className="truncate">{provider.name}</span><Badge>{t('opencodeProviders.method.env')}</Badge></>}
        hintLabel={provider.name}
        hint={t('opencodeProviders.env.hint')}
        detail={<><span className="font-mono">{connection.name}</span> · {providerId}</>}
      />
    )
  }

  return (
    <SettingsRow
      icon={<Plug size={16} />}
      title={<><span className="truncate">{provider.name}</span><Badge tone="accent">{t(`opencodeProviders.method.${connection.method}`)}</Badge></>}
      detail={<><span>{connection.label}</span> · {providerId}</>}
    >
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
    </SettingsRow>
  )
}

/** A window rather than a form under the button: pick a provider, type its key. */
function ConnectDialog({ open, onClose, providers }: { open: boolean; onClose: () => void; providers: OpencodeProviderDto[] }) {
  const t = useTranslate()
  const connect = useConnectOpencodeKey()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [label, setLabel] = useState('')

  const offered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return providers
      .filter((provider) => provider.acceptsKey)
      .filter((provider) => !needle || provider.name.toLowerCase().includes(needle) || provider.id.includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [providers, query])
  const provider = providers.find((entry) => entry.id === chosen) ?? null

  const reset = () => {
    connect.reset()
    setQuery('')
    setChosen(null)
    setKey('')
    setLabel('')
  }
  const submit = () => {
    if (!provider) return
    connect.mutate({ provider: provider.id, key: key.trim(), label: label.trim() || undefined }, {
      onSuccess: () => { reset(); onClose() },
    })
  }

  return (
    <FormDialog
      open={open}
      // Closing forgets the typed key, so the next opening starts clean.
      onOpenChange={(next) => { if (!next) { reset(); onClose() } }}
      title={t('opencodeProviders.connect.title')}
      submitLabel={connect.isPending ? t('opencodeProviders.connect.pending') : t('opencodeProviders.connect.action')}
      busy={connect.isPending}
      submitDisabled={!provider || !key.trim()}
      onSubmit={submit}
    >
      <div className="flex flex-col gap-1.5">
        <Field
          label={t('opencodeProviders.provider.label')}
          icon={<Search size={14} />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('opencodeProviders.provider.search')}
          autoCapitalize="none"
          autoCorrect="off"
          autoFocus
        />
        <div role="listbox" aria-label={t('opencodeProviders.provider.label')} className="max-h-48 overflow-y-auto rounded-md border border-line p-1">
          {offered.length === 0 ? (
            <p className="p-2 text-xs text-ink-faint">{t('opencodeProviders.provider.none')}</p>
          ) : offered.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="option"
              aria-selected={entry.id === chosen}
              onClick={() => setChosen(entry.id)}
              className={cx(
                'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm',
                entry.id === chosen ? 'bg-accent-wash text-ink' : 'text-ink-soft hover:bg-surface-high',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              {entry.connections.length > 0 ? <Badge>{t('opencodeProviders.provider.connected')}</Badge> : null}
              <span className="font-mono text-[0.6875rem] text-ink-faint">{entry.id}</span>
            </button>
          ))}
        </div>
      </div>
      <Field
        label={provider ? t('opencodeProviders.key.labelFor', { provider: provider.name }) : t('opencodeProviders.key.label')}
        hint={t('opencodeProviders.key.hint')}
        type="password"
        value={key}
        onChange={(event) => setKey(event.target.value)}
        // Nothing for the browser's password manager to keep.
        autoComplete="off"
        disabled={!provider}
        required
      />
      <Field
        label={t('opencodeProviders.name.label')}
        hint={t('opencodeProviders.name.hint')}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        maxLength={60}
        disabled={!provider}
      />
      {errorOf(connect.error) ? <Banner>{errorOf(connect.error)}</Banner> : null}
    </FormDialog>
  )
}
