import { PlugZap } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { referencedSecrets, type McpInstallScope, type McpTransport } from '@sillage/protocol'
import type { McpInstallItem } from '../../lib/chat-fold'
import { useConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { keptUnder, useKeeping } from '../../lib/kept-text'
import { answerMcpInstall, serversForProject, useInvalidateMcpServers, useMcpOAuth, useMcpServers, usesOAuth } from '../../lib/mcp'
import { useProjects } from '../../lib/projects'
import { useStoredSecrets } from '../../lib/secrets'
import { useCurrentUser } from '../../lib/session'
import { usePhoneLayout } from '../../lib/viewport'
import { formToTransport, transportToForm, TransportFields, type McpFormState } from '../mcp/McpServerForm'
import { Badge, Button, ChoiceList, ClampedBlock, PasswordField } from '../ui'
import { HighlightedCode } from './HighlightedCode'
import { RequestActions, RequestCard, RequestFold, useRequestAnswer } from './RequestCard'

/** Everything the CLI will run or call, as one reads it in a terminal: environment, command, or address and headers. */
function transportText(transport: McpTransport): { code: string; language: string } {
  if (transport.type === 'stdio') {
    const quote = (value: string) => /[\s"'$&|;<>()]/.test(value) ? `'${value.replaceAll("'", "'\\''")}'` : value
    const env = Object.entries(transport.env).map(([name, value]) => `${name}=${quote(value)}`)
    return { code: [...env, transport.command, ...transport.args.map(quote)].join(' '), language: 'bash' }
  }
  return { code: [transport.url, ...Object.entries(transport.headers).map(([name, value]) => `${name}: ${value}`)].join('\n'), language: '' }
}

/** The proposal as corrected and completed, not sent yet. */
interface Written {
  form: McpFormState
  secretValues: Record<string, string>
}

/**
 * An MCP server proposed by the agent, confirmed here rather than applied blindly: the user reads
 * every parameter the model wrote, can correct it, chooses the scope, and types the secrets the
 * agent only referenced. The values go to the encrypted store with the answer and never appear
 * in the thread.
 *
 * Installing follows the scope rule, as declaring the server by hand would: the project owner
 * for the project scope, an administrator for the global one. Anyone the proposal is shown to
 * may decline it.
 */
export function McpInstallPrompt({
  conversationId,
  item,
  canDecide,
}: {
  conversationId: string
  item: McpInstallItem
  canDecide: boolean
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data: conversation } = useConversation(conversationId)
  const projectId = conversation?.projectId ?? null
  const project = useProjects().data?.find((candidate) => candidate.id === projectId)
  const invalidateRegistry = useInvalidateMcpServers()
  const oauth = useMcpOAuth()
  // The installed entry, when it asks this account to sign in: the next step, offered in place.
  const registry = useMcpServers().data?.servers ?? []
  const installedServer = item.status === 'installed'
    ? serversForProject(registry, projectId).find((server) => server.name === (item.installedName ?? item.name))
    : undefined
  const signIn = installedServer && usesOAuth(installedServer) && !oauth.connected(installedServer.id) ? installedServer : null
  const pending = item.status === 'pending'

  // Scopes this account may write. Derived on each render: the project arrives after the first one.
  const allowed: McpInstallScope[] = [
    ...(project?.isOwner === true ? (['project'] as const) : []),
    ...(isAdmin ? (['global'] as const) : []),
  ]
  const canInstall = allowed.length > 0

  const written = `mcpInstall:${conversationId}:${item.id}`
  const [proposed] = useState(() => transportToForm(item.name, item.transport))
  const [form, setForm] = useState(() => keptUnder<Written>(written)?.form ?? proposed)
  const [chosen, setChosen] = useState<McpInstallScope>(item.scope)
  const scope = allowed.includes(chosen) ? chosen : (allowed[0] ?? item.scope)
  const [secretValues, setSecretValues] = useState(() => keptUnder<Written>(written)?.secretValues ?? {})
  useKeeping(written, pending && (form !== proposed || Object.keys(secretValues).length > 0) ? { form, secretValues } satisfies Written : undefined)
  const [replacing, setReplacing] = useState<Record<string, boolean>>({})
  const { answer, busy, button, error } = useRequestAnswer<'installed' | 'declined'>()

  // Follow the edited form rather than the proposal: a reference the user adds needs a field, one
  // they remove must not block the submission.
  const transport = useMemo(() => formToTransport(form), [form])
  const referenced = useMemo(() => {
    const values = Object.values(transport.type === 'stdio' ? transport.env : transport.headers)
    return [...new Set(values.flatMap((value) => referencedSecrets(value)))]
  }, [transport])
  // Names only, and only those the form references: listing the store stays with administrators.
  const stored = new Set(useStoredSecrets(referenced, pending && canDecide && canInstall).data?.stored ?? [])
  // Replacing a stored secret changes it for every server that uses it: administrators only.
  const needsValue = (name: string) => !stored.has(name) || (isAdmin && replacing[name] === true)

  const STATUS_LABEL: Record<Exclude<McpInstallItem['status'], 'pending'>, string> = {
    installed: t('mcpInstall.status.installed'),
    declined: t('request.status.declined'),
    expired: t('request.status.expired'),
  }
  const SCOPE_OPTIONS = {
    project: {
      value: 'project' as const,
      label: t('mcpInstall.scope.project'),
      hint: t('mcpInstall.scope.project.hint', { project: project?.name ?? '' }),
    },
    global: { value: 'global' as const, label: t('mcpInstall.scope.global'), hint: t('mcpInstall.scope.global.hint') },
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void answer('installed', async () => {
      const secrets = Object.fromEntries(
        referenced.filter(needsValue).map((name) => [name, secretValues[name]?.trim() ?? ''] as const).filter(([, value]) => value.length > 0),
      )
      await answerMcpInstall(conversationId, item.id, { decision: 'installed', name: form.name.trim(), transport, scope, secrets })
      await invalidateRegistry()
    })
  }

  // Said only when a scope is out of reach, so an owner-administrator reads nothing extra.
  const rightsNote = !canInstall
    ? t('mcpInstall.rights.none')
    : projectId !== null && allowed.length === 1
      ? t(allowed[0] === 'project' ? 'mcpInstall.rights.projectOnly' : 'mcpInstall.rights.globalOnly')
      : null

  const summary = transportText(transport)

  return (
    <RequestCard
      icon={PlugZap}
      title={pending
        ? t('mcpInstall.title.pending', { name: item.name })
        : t('mcpInstall.title.past', { name: item.installedName ?? item.name })}
      detail={<>
        {item.purpose ? <p>{item.purpose}</p> : null}
        {item.status === 'installed' ? (
          <p className="text-ink-faint">
            {t(item.installedScope === 'project' ? 'mcpInstall.installed.project' : 'mcpInstall.installed.global', { project: project?.name ?? '' })}
          </p>
        ) : null}
      </>}
      info={t('mcpInstall.review')}
      pending={pending}
      canAnswer={canDecide}
      outcome={item.status === 'pending' ? null : { label: STATUS_LABEL[item.status], positive: item.status === 'installed' }}
      aside={signIn ? (
        <Button size={phone ? 'sm' : 'low'} variant="secondary" disabled={oauth.waitingFor === signIn.id} onClick={() => oauth.signIn(signIn.id)}>
          {oauth.waitingFor === signIn.id ? t('mcp.oauth.waiting') : t('mcp.oauth.signIn')}
        </Button>
      ) : undefined}
      error={error ?? (signIn ? oauth.errorFor(signIn.id) : null)}
    >
      {pending ? (
        <form onSubmit={submit}>
          <div className="mt-2.5 flex flex-col gap-3">
            {/* What will run, whole and first: the form to correct it is one click away. */}
            <ClampedBlock max="10rem" title={item.name} decisive className="sg-request-well p-2 font-mono text-xs">
              <HighlightedCode code={summary.code} language={summary.language} wrap className="overflow-visible!" />
            </ClampedBlock>

            {canDecide && canInstall ? (
              <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                {referenced.map((name) => needsValue(name) ? (
                  <div key={name} className="flex flex-col gap-1.5">
                    <PasswordField
                      label={name}
                      hint={item.secretHints[name] ? `${item.secretHints[name]} · ${t('request.private')}` : t('request.private')}
                      value={secretValues[name] ?? ''}
                      onChange={(event) => setSecretValues((prev) => ({ ...prev, [name]: event.target.value }))}
                      autoComplete="off"
                      required
                    />
                    {stored.has(name) ? (
                      <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => setReplacing((prev) => ({ ...prev, [name]: false }))}>
                        {t('mcpInstall.secret.keep')}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <div key={name} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{name}</span>
                    <Badge tone="positive">{t('mcpInstall.secret.existing')}</Badge>
                    {isAdmin ? (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setReplacing((prev) => ({ ...prev, [name]: true }))}>
                        {t('mcpInstall.secret.replace')}
                      </Button>
                    ) : null}
                  </div>
                ))}

                {/* A choice only when there is one; a single reachable scope is stated, not offered. */}
                {allowed.length === 2 ? (
                  <ChoiceList
                    label={t('mcpInstall.scope.label')}
                    value={scope}
                    onChange={setChosen}
                    options={[SCOPE_OPTIONS.project, SCOPE_OPTIONS.global]}
                    wrapHints
                  />
                ) : projectId !== null ? (
                  <p className="text-sm">
                    <span className="font-medium text-ink-soft">{t('mcpInstall.scope.label')} : </span>
                    <span>{SCOPE_OPTIONS[scope].label}</span>
                    <span className="block text-xs text-ink-faint">{SCOPE_OPTIONS[scope].hint}</span>
                  </p>
                ) : null}

                <RequestFold label={t('mcpInstall.edit')}>
                  <TransportFields form={form} onChange={setForm} secretsBanner={false} />
                </RequestFold>
              </fieldset>
            ) : null}

            {canDecide && rightsNote ? <p className="text-xs text-ink-faint">{rightsNote}</p> : null}
          </div>

          {canDecide ? (
            <RequestActions>
              {canInstall ? <Button type="submit" size="sm" {...button('installed')}>{t('mcpInstall.install')}</Button> : null}
              <Button type="button" size="sm" variant="danger" {...button('declined')} onClick={() => void answer('declined', () => answerMcpInstall(conversationId, item.id, { decision: 'declined' }))}>
                {t('request.decline')}
              </Button>
            </RequestActions>
          ) : null}
        </form>
      ) : null}
    </RequestCard>
  )
}
