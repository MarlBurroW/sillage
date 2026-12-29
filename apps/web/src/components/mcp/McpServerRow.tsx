import { CircleCheck, LogOut, Pencil, Plug, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { McpServer } from '@sillage/protocol'
import { useCarriedState } from '../../lib/carried-state'
import { useTranslate } from '../../lib/i18n'
import { describeTransport, useCreateMcpServer, useDeleteMcpServer, useMcpOAuth, useUpdateMcpServer, usesOAuth } from '../../lib/mcp'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, ConfirmDialog, CutText, IconButton, RowCause, Switch, Tag } from '../ui'
import { FormDialog, SettingsRow } from '../settings/SettingsKit'
import { EMPTY_MCP_FORM, formToTransport, mcpErrorOf, mcpFormLacks, serverToForm, TransportFields, type McpFormState } from './McpServerForm'

/**
 * One registry entry, shared by the global settings and the project page. Each page lists a single
 * scope, set when the server is declared, so the row neither shows nor changes it.
 */
export function McpServerRow({ server, canEdit }: { server: McpServer; canEdit: boolean }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const updateServer = useUpdateMcpServer()
  const deleteServer = useDeleteMcpServer()
  const [editing, setEditing] = useCarriedState(`mcp.editing:${server.id}`, false)
  const [form, setForm] = useCarriedState<McpFormState>(`mcp.form:${server.id}`, () => serverToForm(server))
  const [confirming, setConfirming] = useState(false)
  const oauth = useMcpOAuth()
  // Sign-in is personal: every account that sees the server gets it, editors or not.
  const signsIn = usesOAuth(server)
  const connection = oauth.connection(server.id)
  const signedIn = oauth.connected(server.id)
  const signInError = oauth.errorFor(server.id)
  // A failed toggle reports here; a failed save reports in its window.
  const updateError = editing ? null : mcpErrorOf(updateServer.error)

  const startEditing = () => {
    // Restart from the saved record, not the last draft: reopening after cancellation
    // must show saved values, not abandoned edits.
    setForm(serverToForm(server))
    updateServer.reset()
    setEditing(true)
  }

  const dialogs = (
    <>
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('mcp.edit.title', { name: server.name })}
        submitLabel={updateServer.isPending && phone ? t('mcp.action.saving') : t('mcp.action.save')}
        busy={updateServer.isPending}
        missing={phone ? null : missingOf(form, t)}
        onSubmit={() => updateServer.mutate(
          { id: server.id, name: form.name.trim(), transport: formToTransport(form) },
          { onSuccess: () => setEditing(false) },
        )}
      >
        <TransportFields form={form} onChange={setForm} />
        <Refusal error={updateServer.error} />
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('mcp.delete.title', { name: server.name })}
        confirmLabel={t('mcp.delete.confirm')}
        tone="critical"
        busy={deleteServer.isPending}
        onConfirm={() => deleteServer.mutate(server.id)}
      >
        {t('mcp.delete.body')}
      </ConfirmDialog>
    </>
  )

  if (!phone) {
    const waiting = oauth.waitingFor === server.id
    const expired = connection?.error && !signedIn
    const { type } = server.transport
    return (
      <SettingsRow
        icon={<Plug size={16} />}
        title={server.name}
        tag={<>
          <Tag>{type === 'stdio' ? type : type.toUpperCase()}</Tag>
          {signedIn ? <Tag tone="positive">{t('mcp.oauth.connected')}</Tag> : signsIn ? <Tag>OAuth</Tag> : null}
          {/* The switch says it to whoever has one. */}
          {server.enabled || canEdit ? null : <Tag>{t('mcp.state.disabled')}</Tag>}
        </>}
        detail={<CutText text={describeTransport(server.transport)} className="font-mono" />}
        save={editing ? undefined : updateServer}
        below={signInError || expired ? <>
          {signInError ? <RowCause live tone="critical">{signInError}</RowCause> : null}
          {expired ? <RowCause>{t('mcp.oauth.expired')}</RowCause> : null}
        </> : undefined}
      >
        {signsIn && !signedIn ? (
          <Button size="sm" variant="secondary" disabled={!server.enabled || waiting} onClick={() => oauth.signIn(server.id)}>
            {t(waiting ? 'mcp.oauth.waiting' : connection?.error ? 'mcp.oauth.reconnect' : 'mcp.oauth.signIn')}
          </Button>
        ) : null}
        {connection ? <IconButton size="sm" label={t('mcp.oauth.signOut')} onClick={() => oauth.signOut(server.id)}><LogOut size={16} /></IconButton> : null}
        {canEdit ? <>
          <Switch checked={server.enabled} disabled={updateServer.isPending} label={t('mcp.toggle.label', { name: server.name })} onCheckedChange={(enabled) => updateServer.mutate({ id: server.id, enabled })} />
          <IconButton size="sm" label={t('mcp.action.edit')} onClick={startEditing}><Pencil size={16} /></IconButton>
          <IconButton size="sm" label={t('mcp.action.delete')} onClick={() => setConfirming(true)}><Trash2 size={16} /></IconButton>
        </> : null}
        {dialogs}
      </SettingsRow>
    )
  }

  return (
    <>
      <SettingsRow
        icon={<Plug size={16} />}
        title={<>
          <span className="truncate">{server.name}</span>
          <Badge>{server.transport.type}</Badge>
          {signsIn ? <Badge>OAuth</Badge> : null}
          {/*
           * The switch already shows state to users who can change it; the badge repeats it for
           * the others, and for everyone once the row wraps on a phone.
           */}
          {!server.enabled ? <Badge>{t('mcp.state.disabled')}</Badge> : null}
        </>}
        detail={<span className="font-mono">{describeTransport(server.transport)}</span>}
      >
        {signsIn ? (signedIn ? (
          <span className="mr-1 inline-flex items-center gap-1 text-xs text-accent">
            <CircleCheck size={14} />
            {t('mcp.oauth.connected')}
          </span>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            disabled={!server.enabled || oauth.waitingFor === server.id}
            onClick={() => oauth.signIn(server.id)}
          >
            {oauth.waitingFor === server.id
              ? t('mcp.oauth.waiting')
              : t(connection?.error ? 'mcp.oauth.reconnect' : 'mcp.oauth.signIn')}
          </Button>
        )) : null}
        {connection ? (
          <IconButton label={t('mcp.oauth.signOut')} onClick={() => oauth.signOut(server.id)}><LogOut size={15} /></IconButton>
        ) : null}
        {canEdit ? <>
          <Switch
            checked={server.enabled}
            disabled={updateServer.isPending}
            label={t('mcp.toggle.label', { name: server.name })}
            onCheckedChange={(enabled) => updateServer.mutate({ id: server.id, enabled })}
          />
          <IconButton label={t('mcp.action.edit')} onClick={startEditing}><Pencil size={15} /></IconButton>
          <IconButton label={t('mcp.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
            <Trash2 size={15} />
          </IconButton>
        </> : null}

        {dialogs}
      </SettingsRow>

      {/* What went wrong stays readable in full under its row, rather than cut off in the detail line. */}
      {signInError || (connection?.error && !signedIn) || updateError ? (
        <li className="flex flex-col gap-2 px-5 pb-3">
          {signInError ? <Banner>{signInError}</Banner> : null}
          {connection?.error && !signedIn ? <Banner tone="caution">{t('mcp.oauth.expired')}</Banner> : null}
          {updateError ? <Banner>{updateError}</Banner> : null}
        </li>
      ) : null}
    </>
  )
}

/** The refusal of what was sent, at the end of its form. */
function Refusal({ error }: { error: unknown }) {
  const phone = usePhoneLayout()
  const message = mcpErrorOf(error)
  return !message ? null : phone ? <Banner>{message}</Banner> : <RowCause live tone="critical">{message}</RowCause>
}

const missingOf = (form: McpFormState, t: ReturnType<typeof useTranslate>) => {
  const lacks = mcpFormLacks(form)
  return lacks ? { text: t(`mcp.missing.${lacks}`), field: `mcp-${lacks}` } : null
}

/**
 * Declaring a server, global or for one project: the scope is the page's, not a field. Mounted
 * only while open, so each opening starts from a blank form without the previous failure.
 */
export function CreateMcpServerDialog({ projectId, onClose }: { projectId: string | null; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const createServer = useCreateMcpServer()
  const [form, setForm] = useCarriedState<McpFormState>('mcp.new', EMPTY_MCP_FORM)

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('mcp.create.title')}
      submitLabel={createServer.isPending && phone ? t('mcp.create.pending') : t('mcp.create.action')}
      busy={createServer.isPending}
      missing={phone ? null : missingOf(form, t)}
      onSubmit={() => createServer.mutate(
        { name: form.name.trim(), enabled: true, transport: formToTransport(form), projectId },
        { onSuccess: onClose },
      )}
    >
      <TransportFields form={form} onChange={setForm} autoFocus />
      <Refusal error={createServer.error} />
    </FormDialog>
  )
}
