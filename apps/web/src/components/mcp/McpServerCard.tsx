import { CircleCheck, LogOut, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { McpServer } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { describeTransport, useDeleteMcpServer, useMcpOAuth, useUpdateMcpServer, usesOAuth } from '../../lib/mcp'
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Switch,
  cx,
} from '../ui'
import { formToTransport, mcpErrorOf, serverToForm, TransportFields, type McpFormState } from './McpServerForm'

/**
 * One registry entry, shared by the global settings and the project page. Each page lists a single
 * scope, set when the server is declared, so the card neither shows nor changes it.
 */
export function McpServerCard({ server, canEdit }: { server: McpServer; canEdit: boolean }) {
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

  /** Beside the switch on wide screens, under the address on phones where the row has no room. */
  const signInControl = (className: string) => signedIn ? (
    <span className={cx('mr-1 inline-flex items-center gap-1 text-xs text-accent', className)}>
      <CircleCheck size={14} />
      {t('mcp.oauth.connected')}
    </span>
  ) : (
    <Button
      size="sm"
      variant="secondary"
      className={className}
      disabled={!server.enabled || oauth.waitingFor === server.id}
      onClick={() => oauth.signIn(server.id)}
    >
      {oauth.waitingFor === server.id
        ? t('mcp.oauth.waiting')
        : t(connection?.error ? 'mcp.oauth.reconnect' : 'mcp.oauth.signIn')}
    </Button>
  )

  const startEditing = () => {
    // Restart from the saved record, not the last draft: reopening after cancellation
    // must show saved values, not abandoned edits.
    setForm(serverToForm(server))
    setEditing(true)
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    updateServer.mutate(
      { id: server.id, name: form.name.trim(), transport: formToTransport(form) },
      { onSuccess: () => setEditing(false) },
    )
  }

  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{server.name}</span>
              <Badge>{server.transport.type}</Badge>
              {signsIn ? <Badge>OAuth</Badge> : null}
              {/*
               * The switch already shows state to users who can change it; retain badges for
               * others only when there is something to report.
               */}
              {!server.enabled ? <Badge>{t('mcp.state.disabled')}</Badge> : null}
            </div>
            <p className="truncate font-mono text-xs text-ink-faint">
              {describeTransport(server.transport)}
            </p>
            {signsIn ? <div className="mt-1 flex md:hidden">{signInControl('self-start')}</div> : null}
          </div>

          {signsIn || canEdit ? (
            <div className="flex shrink-0 items-center gap-1">
              {/* `max-md:hidden`, not `hidden md:inline-flex`: the button's own `inline-flex` would win. */}
              {signsIn ? signInControl('max-md:hidden') : null}
              {canEdit ? (
              <Switch
                checked={server.enabled}
                disabled={updateServer.isPending}
                label={t('mcp.toggle.label', { name: server.name })}
                onCheckedChange={(enabled) => updateServer.mutate({ id: server.id, enabled })}
              />
              ) : null}
              {/*
               * On touch screens, no room for another button beside the command: move “Edit”
               * into the menu. The open form has its own “Cancel”, so do not duplicate it.
               */}
              {editing || !canEdit ? null : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="max-md:hidden"
                  onClick={startEditing}
                >
                  {t('mcp.action.edit')}
                </Button>
              )}
              <Menu
                trigger={
                  <IconButton label={t('mcp.action.more')} size="sm">
                    <MoreHorizontal size={16} />
                  </IconButton>
                }
              >
                {connection ? (
                  <MenuItem icon={<LogOut size={15} />} onSelect={() => oauth.signOut(server.id)}>
                    {t('mcp.oauth.signOut')}
                  </MenuItem>
                ) : null}
                {canEdit ? (
                  <>
                    {connection ? <MenuSeparator /> : null}
                    <div className="md:hidden">
                      <MenuItem
                        icon={<Pencil size={15} />}
                        onSelect={() => (editing ? setEditing(false) : startEditing())}
                      >
                        {t(editing ? 'mcp.action.cancel' : 'mcp.action.edit')}
                      </MenuItem>
                      <MenuSeparator />
                    </div>
                    <MenuItem icon={<Trash2 size={15} />} tone="critical" onSelect={() => setConfirming(true)}>
                      {t('mcp.action.delete')}
                    </MenuItem>
                  </>
                ) : null}
              </Menu>
            </div>
          ) : null}
        </div>

        {signInError ? <Banner>{signInError}</Banner> : null}
        {connection?.error && !signedIn ? <Banner tone="caution">{t('mcp.oauth.expired')}</Banner> : null}

        {mcpErrorOf(updateServer.error) && !editing ? (
          <Banner>{mcpErrorOf(updateServer.error)}</Banner>
        ) : null}

        {editing ? (
          <form onSubmit={save} className="flex flex-col gap-4 rounded-md border border-line bg-sunken p-3">
            <TransportFields form={form} onChange={setForm} />
            {mcpErrorOf(updateServer.error) ? <Banner>{mcpErrorOf(updateServer.error)}</Banner> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={updateServer.isPending}>
                {updateServer.isPending ? t('mcp.action.saving') : t('mcp.action.save')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        ) : null}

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
      </CardBody>
    </Card>
  )
}
