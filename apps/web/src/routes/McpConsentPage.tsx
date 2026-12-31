import { MCP_GRANT_DAYS, mcpAccessSchema, type BuiltinAgent, type McpAccess } from '@sillage/protocol'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { EntryPage } from '../components/EntryPage'
import { Logo } from '../components/Logo'
import { ProjectSelector } from '../components/ProjectSelector'
import { Button, PageNotice, Select } from '../components/ui'
import { agentLabel } from '../lib/agent-identities'
import { TOKEN_AGENTS, useMcpConsent } from '../lib/api-tokens'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'

const ACCESS = {
  read: { label: 'mcpConsent.read', detail: 'mcpConsent.detail.read' },
  tasks: { label: 'mcpConsent.tasks', detail: 'mcpConsent.detail.tasks' },
  tools: { label: 'mcpConsent.tools', detail: 'mcpConsent.detail.tools' },
} as const

export function McpConsentPage() {
  const { hash } = useLocation()
  return <Consent key={hash} handle={hash.slice(1)} />
}

function Consent({ handle }: { handle: string }) {
  const t = useTranslate()
  const { review, decide } = useMcpConsent(handle)
  const projects = useProjects()
  const [projectIds, setProjectIds] = useState<string[]>([])
  const [access, setAccess] = useState<McpAccess>('read')
  const [agent, setAgent] = useState<BuiltinAgent>('claude')
  const options = (projects.data ?? []).filter((p) => !p.archivedAt).map((project) => ({ value: project.id, label: project.name, project }))
  const busy = decide.isPending || decide.isSuccess
  const recipient = review.data
  const valid = projectIds.length > 0 && projectIds.every((id) => options.some((p) => p.value === id))
  return (
    <EntryPage>
      <main className="flex flex-1 items-center justify-center px-5 py-8 text-sm phone:py-4">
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
            <fieldset disabled={busy} className="flex min-w-0 flex-col">
              <legend className="mb-1 font-medium">{t('apiTokens.scopes.label')}</legend>
              {mcpAccessSchema.options.map((level) => <label key={level} className="flex min-h-11 cursor-pointer items-center gap-3">
                <input type="radio" name="access" className="size-4 shrink-0 accent-accent" checked={access === level} onChange={() => setAccess(level)} />
                {t(ACCESS[level].label)}
              </label>)}
              <p role="status" className="mt-1 text-ink-soft">{t(ACCESS[access].detail)}</p>
              {access !== 'read' ? <Select<BuiltinAgent> className="mt-2" label={t('mcpConsent.agent')} value={agent} onChange={setAgent}
                options={TOKEN_AGENTS.map((value) => ({ value, label: agentLabel(value) }))} /> : null}
            </fieldset>
            {decide.isError && <PageNotice box tone="critical">{t('mcpConsent.failed')}</PageNotice>}
            <footer className="flex justify-end gap-3 border-t border-line pt-5">
              <Button variant="secondary" disabled={busy} onClick={() => decide.mutate({ allow: false })}>{t('mcpConsent.deny')}</Button>
              <Button disabled={!valid || busy} onClick={() => decide.mutate({ allow: true, projectIds, agent, access })}>
                {t('mcpConsent.allow')}
              </Button>
            </footer>
          </>}
        </div>
      </main>
    </EntryPage>
  )
}
