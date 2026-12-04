import { CircleCheck, LogOut, Pencil, Plug, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { McpServer } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { describeTransport, useCreateMcpServer, useDeleteMcpServer, useMcpOAuth, useUpdateMcpServer, usesOAuth } from '../../lib/mcp'
import { Badge, Banner, Button, ConfirmDialog, IconButton, Switch } from '../ui'
import { FormDialog, SettingsRow } from '../settings/SettingsKit'
import { EMPTY_MCP_FORM, formToTransport, mcpErrorOf, serverToForm, TransportFields, type McpFormState } from './McpServerForm'

/**
 * One registry entry, shared by the global settings and the project page. Each page lists a single
 * scope, set when the server is declared, so the row neither shows nor changes it.
 */
export function McpServerRow({ server, canEdit }: { server: McpServer; canEdit: boolean }) {
  const t = useTranslate()
  const updateServer = useUpdateMcpServer()
  const deleteServer = useDeleteMcpServer()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<McpFormState>(() => serverToForm(server))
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

        <FormDialog
          open={editing}
          onOpenChange={setEditing}
          title={t('mcp.edit.title', { name: server.name })}
          submitLabel={updateServer.isPending ? t('mcp.action.saving') : t('mcp.action.save')}
          busy={updateServer.isPending}
          onSubmit={() => updateServer.mutate(
            { id: server.id, name: form.name.trim(), transport: formToTransport(form) },
            { onSuccess: () => setEditing(false) },
          )}
        >
          <TransportFields form={form} onChange={setForm} />
          {mcpErrorOf(updateServer.error) ? <Banner>{mcpErrorOf(updateServer.error)}</Banner> : null}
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

/**
 * Declaring a server, global or for one project: the scope is the page's, not a field. Mounted
 * only while open, so each opening starts from a blank form without the previous failure.
 */
export function CreateMcpServerDialog({ projectId, onClose }: { projectId: string | null; onClose: () => void }) {
  const t = useTranslate()
  const createServer = useCreateMcpServer()
  const [form, setForm] = useState<McpFormState>(EMPTY_MCP_FORM)

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('mcp.create.title')}
      submitLabel={createServer.isPending ? t('mcp.create.pending') : t('mcp.create.action')}
      busy={createServer.isPending}
      onSubmit={() => createServer.mutate(
        { name: form.name.trim(), enabled: true, transport: formToTransport(form), projectId },
        { onSuccess: onClose },
      )}
    >
      <TransportFields form={form} onChange={setForm} autoFocus />
      {mcpErrorOf(createServer.error) ? <Banner>{mcpErrorOf(createServer.error)}</Banner> : null}
    </FormDialog>
  )
}
