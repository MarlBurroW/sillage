import { MCP_GRANT_DAYS, MCP_PRESETS, type BuiltinAgent, type McpPermission } from '@sillage/protocol'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { AgentIcon } from '../components/AgentIcon'
import { EntryPage } from '../components/EntryPage'
import { Logo } from '../components/Logo'
import { McpPermissions } from '../components/McpPermissions'
import { ProjectSelector } from '../components/ProjectSelector'
import { Button, CheckBox, PageNotice, Select } from '../components/ui'
import { agentLabel, agentMeta } from '../lib/agent-identities'
import { TOKEN_AGENTS, useMcpConsent } from '../lib/api-tokens'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'

export function McpConsentPage() {
  const { hash } = useLocation()
  return <Consent key={hash} handle={hash.slice(1)} />
}

function Consent({ handle }: { handle: string }) {
  const t = useTranslate()
  const { review, decide } = useMcpConsent(handle)
  const projects = useProjects()
  const [projectIds, setProjectIds] = useState<string[]>([])
  const [access, setAccess] = useState<McpPermission[]>(MCP_PRESETS.observer)
  const delegate = access.includes('mcp:delegate')
  // The first selection is the default. Keep the choices in their usual order on screen.
  const [selected, setSelected] = useState<BuiltinAgent[]>(['claude'])
  const agents = TOKEN_AGENTS.filter((agent) => selected.includes(agent))
  const agent = selected[0] ?? 'claude'
  const options = (projects.data ?? []).filter((p) => !p.archivedAt).map((project) => ({ value: project.id, label: project.name, project }))
  const busy = decide.isPending || decide.isSuccess
  const recipient = review.data
  const valid = projectIds.length > 0 && projectIds.every((id) => options.some((p) => p.value === id))
    && access.length > 0 && (!delegate || agents.length > 0)
  return (
    <EntryPage>
      <main className="flex flex-1 items-center justify-center px-5 py-8 text-sm [--sg-field-line:var(--sg-ink-faint)] [--sg-line-strong:var(--sg-ink-faint)] phone:py-4">
        <div className="flex w-full max-w-[28rem] min-w-0 flex-col gap-5 phone:gap-4">
          <header className="flex items-center gap-3">
            <Logo size={40} className="shrink-0 text-accent" />
            <div className="min-w-0">
              <h1 className="text-xl font-semibold">{t('mcpConsent.title')}</h1>
              {recipient && <p className="break-all text-ink-soft">{recipient.account} · {window.location.host}</p>}
            </div>
          </header>
          {review.isPending ? <p role="status">{t('mcpConsent.loading')}</p> : !recipient ?
            <PageNotice box tone="critical">{t('mcpConsent.expired')}</PageNotice> : <>
            <section className="border-y border-line py-4">
              <p>{t('mcpConsent.recipient')}</p>
              <p dir="ltr" className="mt-1 break-all font-mono text-base font-semibold" data-selectable="">{recipient.origin}</p>
              <p className="mt-1 text-ink-soft">{recipient.refresh ? t('mcpConsent.duration', { days: MCP_GRANT_DAYS }) : t('mcpConsent.hour')}</p>
            </section>
            {projects.isError || (projects.data && !options.length)
              ? <PageNotice box>{t(projects.isError ? 'mcpConsent.failed' : 'mcpConsent.noProjects')}</PageNotice>
              : <ProjectSelector multiple label={t('apiTokens.projects.label')} options={options} value={projectIds} onChange={setProjectIds} disabled={!options.length || busy} />}
            <McpPermissions value={access} onChange={setAccess} disabled={busy} />
            {delegate && <fieldset disabled={busy} className="min-w-0">
              <legend className="mb-1 font-medium">{t('mcpConsent.agents')}</legend>
              <div className="grid grid-cols-2 gap-x-4">
                {TOKEN_AGENTS.map((value) => (
                  <CheckBox key={value} className="min-h-11 gap-2" label={agentLabel(value)} checked={selected.includes(value)}
                    onChange={(on) => setSelected((prev) => on ? [...prev, value] : prev.filter((item) => item !== value))}>
                    <span className="flex items-center gap-2">
                      <AgentIcon agent={value} size={16} />
                      {agentMeta(value).short ?? agentLabel(value)}
                    </span>
                  </CheckBox>
                ))}
              </div>
              {!agents.length && <p role="status" className="text-ink-soft">{t('apiTokens.policy.selectCli')}</p>}
              {agents.length > 1 && <Select<BuiltinAgent> className="mt-2" label={t('apiTokens.agent.label')} value={agent}
                onChange={(value) => setSelected((prev) => [value, ...prev.filter((item) => item !== value)])}
                options={agents.map((value) => ({ value, label: agentLabel(value) }))} />}
            </fieldset>}
            {decide.isError && <PageNotice box tone="critical">{t('mcpConsent.failed')}</PageNotice>}
            <footer className="flex justify-end gap-3 border-t border-line pt-5">
              <Button variant="secondary" disabled={busy} onClick={() => decide.mutate({ allow: false })}>{t('mcpConsent.deny')}</Button>
              <Button disabled={!valid || busy} onClick={() => decide.mutate({ allow: true, projectIds, access,
                ...(delegate ? { agent, agents } : { agent: 'claude' }) })}>
                {t('mcpConsent.allow')}
              </Button>
            </footer>
          </>}
        </div>
      </main>
    </EntryPage>
  )
}
