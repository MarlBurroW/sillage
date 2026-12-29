import { AppWindow, Bot, CalendarClock, Check, Cpu, Download, FileText, FolderCog, FolderGit2, GitBranch, Globe, History, LoaderCircle, PackageCheck, Plug, RefreshCw, ShieldCheck, SquareKanban, Waypoints, Zap } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { AGENT_TOOL_DEFAULTS, AGENT_TOOL_FAMILIES, SILLAGE_TOOL_FAMILIES, resolveAgentTools, type AgentToolFamily, type AgentToolSettings, type BrowserStatusDto } from '@sillage/protocol'
import { BrowserErrorBanner } from '../browser/BrowserErrorBanner'
import { CodeBlock } from '../chat/CodeBlock'
import { Badge, Banner, Button, CodeBlock as CodeToCopy, Count, CutText, EmptyState, InfoHint, ListCard, ListRow, PageState, RowCause, Select, Switch, Tag } from '../ui'
import { AdminOnly } from '../settings/AdminOnly'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../settings/SettingsKit'
import { browserError, useBrowserStatus, useInstallBrowser } from '../../lib/browsers'
import { ApiRequestError } from '../../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../../lib/app-settings'
import { useUpdateProject } from '../../lib/projects'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { sandboxSteps } from '../../lib/sandbox-command'
import { useCurrentUser } from '../../lib/session'

const FAMILY_ICONS: Record<AgentToolFamily, ReactNode> = {
  history: <History size={16} />,
  board: <SquareKanban size={16} />,
  coordination: <Bot size={16} />,
  automations: <CalendarClock size={16} />,
  worktrees: <GitBranch size={16} />,
  actions: <Zap size={16} />,
  instructions: <FileText size={16} />,
  project: <FolderCog size={16} />,
  browser: <Globe size={16} />,
  userBrowser: <AppWindow size={16} />,
}

/** On larger screens a branch says that a session is to merge: a worktree has its own folder there. */
const familyIcon = (family: AgentToolFamily, phone: boolean): ReactNode => family === 'worktrees' && !phone ? <FolderGit2 size={16} /> : FAMILY_ICONS[family]

/** Families whose tools Sillage adds as servers of their own, rather than in the `sillage` server. */
const EXTRA_FAMILIES: AgentToolFamily[] = ['browser', 'userBrowser']

/** Built into the `sillage` server, then extra tools Sillage adds as their own servers. */
const GROUPS: { key: 'builtin' | 'extra'; families: AgentToolFamily[] }[] = [
  { key: 'builtin', families: AGENT_TOOL_FAMILIES.filter((family) => !EXTRA_FAMILIES.includes(family)) },
  { key: 'extra', families: EXTRA_FAMILIES },
]

/** Tools a family brings, for the families served by the `sillage` server. */
const toolCount = (family: AgentToolFamily): number | null =>
  family === 'browser' || family === 'userBrowser' ? null : SILLAGE_TOOL_FAMILIES[family].length

/** One row per family; each screen decides what the control does. */
function FamilyRow({ family, children }: { family: AgentToolFamily; children: ReactNode }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const count = toolCount(family)
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0 text-ink-faint">{familyIcon(family, phone)}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          {t(`agentTools.family.${family}`)}
          {count ? <span className="ml-1.5 text-xs text-ink-faint">{t('agentTools.toolCount', { count })}</span> : null}
        </p>
        <p className="text-xs text-ink-faint">{t(`agentTools.family.${family}.description`)}</p>
      </div>
      {children}
    </div>
  )
}

function GroupHeading({ group }: { group: 'builtin' | 'extra' }) {
  const t = useTranslate()
  return <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t(`agentTools.group.${group}`)}</h3>
}

/** The instance's stored choices and how to write one, for the settings page, the first-run step and the welcome conversation. */
export function useInstanceAgentTools() {
  const query = useAppSettings()
  const { data: settings } = query
  const update = useUpdateAppSettings()
  /** One mutation for all of them: what it says belongs to the family it wrote. */
  const [written, setWritten] = useState<AgentToolFamily | null>(null)
  const stored = settings?.agentTools ?? {}
  const write = (family: AgentToolFamily, enabled: boolean) => {
    setWritten(family)
    // The body replaces the stored set: send every explicit choice, not just this one.
    const next: AgentToolSettings = { ...stored, [family]: enabled }
    update.mutate({ agentTools: next })
  }
  return { ready: settings !== undefined, stored, write, written, update, query }
}

/**
 * The instance's switches, one per family, in the first-run step's own card. The settings page
 * lays the same switches out as settings rows: both write the same setting the same way.
 */
export function InstanceAgentTools() {
  const t = useTranslate()
  const { ready, stored, write, update } = useInstanceAgentTools()
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map(({ key, families }) => (
        <div key={key} className="flex flex-col gap-3">
          <GroupHeading group={key} />
          {families.map((family) => (
            <FamilyRow key={family} family={family}>
              <Switch
                checked={stored[family] ?? AGENT_TOOL_DEFAULTS[family]}
                label={t(`agentTools.family.${family}`)}
                disabled={!ready || update.isPending}
                onCheckedChange={(checked) => write(family, checked)}
              />
            </FamilyRow>
          ))}
        </div>
      ))}
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    </div>
  )
}

/** Instance defaults, admin only: they apply to every project that does not choose. */
export function AgentToolsSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()
  const { ready, stored, write, written, update, query } = useInstanceAgentTools()
  const hint = <><p>{t('agentTools.section.description')}</p><p className="mt-2">{t('agentTools.instance.nextLaunch')}</p></>

  if (me?.isAdmin !== true && !phone) return <AdminOnly page={t('agentTools.section.title')} text={t('agentTools.adminOnly.description')} />
  if (me?.isAdmin !== true) {
    return <EmptyState icon={<ShieldCheck size={22} />} title={t('agentTools.adminOnly.title')} description={t('agentTools.adminOnly.description')} />
  }

  if (!phone) {
    const isOn = (family: AgentToolFamily) => stored[family] ?? AGENT_TOOL_DEFAULTS[family]
    const tools = (families: AgentToolFamily[]) => families.reduce((sum, family) => sum + (toolCount(family) ?? 0), 0)
    return (
      <>
        <SettingsHeader title={t('agentTools.section.title')} description={t('settings.section.agentTools.description')} hint={hint} />
        <PageState query={query} rows={8} titled failed={t('settings.loadError')}>
          <SettingsStack>
            {GROUPS.map(({ key, families }) => (
              <SettingsGroup key={key} title={t(`agentTools.group.${key}`)}
                aside={key === 'builtin' ? <Count>{t('agentTools.onOf', { on: tools(families.filter(isOn)), all: tools(families) })}</Count> : undefined}>
                {families.map((family) => {
                  const count = toolCount(family)
                  return (
                    <SettingsRow key={family} icon={familyIcon(family, phone)} title={t(`agentTools.family.${family}`)} hint={t(`agentTools.family.${family}.description`)}
                      tag={count ? <Tag>{t('agentTools.toolCount', { count })}</Tag> : undefined} save={written === family ? update : undefined}>
                      <Switch checked={isOn(family)} label={t(`agentTools.family.${family}`)} disabled={update.isPending} onCheckedChange={(checked) => write(family, checked)} />
                    </SettingsRow>
                  )
                })}
              </SettingsGroup>
            ))}
            {/* Whatever the switch: it is also the browser of the panel and of the profiles, whose page leads here. */}
            <BrowserInstall />
          </SettingsStack>
        </PageState>
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('agentTools.section.title')} description={t('settings.section.agentTools.description')} hint={hint} />
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
      {GROUPS.map(({ key, families }) => (
        <SettingsGroup key={key} title={t(`agentTools.group.${key}`)}>
          {families.map((family) => {
            const count = toolCount(family)
            return (
              <SettingsRow key={family} icon={FAMILY_ICONS[family]} title={t(`agentTools.family.${family}`)}
                hint={t(`agentTools.family.${family}.description`)} detail={count ? t('agentTools.toolCount', { count }) : null}>
                <Switch
                  checked={stored[family] ?? AGENT_TOOL_DEFAULTS[family]}
                  label={t(`agentTools.family.${family}`)}
                  disabled={!ready || update.isPending}
                  onCheckedChange={(checked) => write(family, checked)}
                />
              </SettingsRow>
            )
          })}
        </SettingsGroup>
      ))}
      <BrowserInstall />
    </div>
  )
}

/**
 * What the browser family needs on this machine. Sessions only receive the browser tools once both
 * parts are there, so the switch alone never promises tools that would fail.
 */
export function BrowserInstall() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: status } = useBrowserStatus()
  const install = useInstallBrowser()
  if (!status) return null
  if (!phone) return <DeskBrowserInstall status={status} install={install} />
  const { engine } = status
  const engineLabel = engine ? t(`agentTools.browser.engine.${engine.source}`) : t('agentTools.browser.engine.none')
  return (
    <SettingsGroup title={t('agentTools.browser.title')} hint={status.ready ? t('agentTools.browser.ready') : undefined}>
      <SettingsRow icon={<PackageCheck size={16} />} title={t('agentTools.browser.mcp')}
        detail={status.mcp.installed ? `Playwright MCP ${status.mcp.version}` : t('agentTools.browser.missing')}
        hint={status.ready ? undefined : t(engine ? 'agentTools.browser.install.hintMcp' : 'agentTools.browser.install.hintEngine')}
        status={status.ready ? <Badge tone="positive">{t('agentTools.browser.readyShort')}</Badge> : null}>
        {status.ready ? null : (
          <Button size="sm" variant="secondary" icon={<Download size={14} />} disabled={status.installing || install.isPending} onClick={() => install.mutate()}>
            {t('agentTools.browser.install')}
          </Button>
        )}
      </SettingsRow>
      <SettingsRow icon={<Cpu size={16} />} title={t('agentTools.browser.engine')}
        hint={engine?.update ? t('agentTools.browser.update.hint') : undefined}
        detail={engine ? <span title={engine.path}>{engine.version ? `${engine.version} · ` : null}{engineLabel} · <span className="font-mono">{engine.path}</span></span> : engineLabel}>
        {engine?.update ? (
          <Button size="sm" variant="secondary" icon={<Download size={14} />} disabled={status.installing || install.isPending} onClick={() => install.mutate({ update: true })} data-browser-engine-update>
            {t('agentTools.browser.update', { version: engine.update })}
          </Button>
        ) : null}
      </SettingsRow>
      {status.progress || status.error || engine?.problem ? (
        <li className="flex flex-col gap-2 px-5 py-3">
          {engine?.problem ? <EngineProblem engine={engine} problem={engine.problem} checking={status.installing || install.isPending} onCheck={() => install.mutate()} /> : null}
          {status.progress ? <Banner tone="info">{t('agentTools.browser.installing', { step: status.progress })}</Banner> : null}
          {status.error ? <Banner tone="critical">{status.error}</Banner> : null}
        </li>
      ) : null}
    </SettingsGroup>
  )
}

/** The same on larger screens: each part keeps its line, and says under it what is under way or why it fails. */
function DeskBrowserInstall({ status, install }: { status: BrowserStatusDto; install: ReturnType<typeof useInstallBrowser> }) {
  const t = useTranslate()
  const [showing, setShowing] = useState(false)
  const { engine, mcp } = status
  const busy = status.installing || install.isPending
  const problem = engine?.problem
  const said = problem ? browserError(problem, t) : null
  // The engine alone is never installed: what its download gives goes under the line one pressed.
  const failed = status.error ?? install.error?.message
  const news = status.progress
    ? <RowCause live icon={<LoaderCircle size={14} aria-hidden className="text-ink-faint motion-safe:animate-spin" />}>{t('agentTools.browser.installing', { step: status.progress })}</RowCause>
    : failed ? <RowCause live tone="critical">{failed}</RowCause> : undefined
  const fine = <><Check size={14} aria-hidden className="text-positive" />{t('agentTools.browser.readyShort')}</>
  return (
    <SettingsGroup title={t('agentTools.browser.own')} hint={status.ready ? t('agentTools.browser.ready') : undefined}>
      <SettingsRow icon={<Plug size={16} />} title={t('agentTools.browser.mcp')} hint={t(engine ? 'agentTools.browser.install.hintMcp' : 'agentTools.browser.install.hintEngine')}
        detail={mcp.installed ? `Playwright MCP ${mcp.version ?? ''}`.trim() : t('agentTools.browser.notInstalled')}
        status={status.ready && !problem ? fine : undefined} below={status.ready ? undefined : news}>
        {status.ready ? null : <Button size="sm" variant="secondary" icon={<Download size={16} />} busy={busy} onClick={() => install.mutate()}>{t(failed ? 'hostLogin.retry' : 'agentTools.browser.install')}</Button>}
      </SettingsRow>
      <SettingsRow icon={<Globe size={16} />} title={engine ? `Chromium${engine.version ? ` ${engine.version}` : ''}` : t('agentTools.browser.engine')} hintLabel={t('agentTools.browser.engine')}
        hint={engine?.update ? t('agentTools.browser.update.hint') : undefined}
        tag={problem ? <Tag tone="critical">{t('agentTools.browser.broken')}</Tag> : undefined}
        detail={engine ? <CutText text={`${t(`agentTools.browser.engine.${engine.source}`)}, ${engine.path}`} /> : t('agentTools.browser.engine.none')}
        below={!problem && !(status.ready && news) ? undefined : <>
          {said && problem ? (
            <RowCause tone="critical" action={problem.allowWith ? <Button size="low" variant="secondary" onClick={() => setShowing(true)} data-browser-sandbox={problem.allowWith}>{t('agentTools.browser.sandbox.show')}</Button> : undefined}>
              <span data-browser-error={problem.code}>{said.text}{said.detail ? <> <InfoHint label={t('browser.error.details')}>{said.detail}</InfoHint></> : null}</span>
            </RowCause>
          ) : null}
          {status.ready ? news : null}
        </>}>
        {problem ? <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={busy} onClick={() => install.mutate()} data-browser-engine-check>{t('agentTools.browser.retry')}</Button> : null}
        {engine?.update ? <Button size="sm" variant="secondary" icon={<Download size={16} />} disabled={busy} onClick={() => install.mutate({ update: true })} data-browser-engine-update>{t('agentTools.browser.update', { version: engine.update })}</Button> : null}
      </SettingsRow>
      {engine && problem?.allowWith ? (
        <FormDialog open={showing} onOpenChange={setShowing} width="parts" title={t('agentTools.browser.sandbox.title')} footer={null}>
          {sandboxSteps(problem.allowWith, engine.path).map(({ text, code }) => (
            <div key={text} className="flex flex-col gap-2">
              <p className="text-sm text-ink-soft">{t(text)}</p>
              <CodeToCopy code={code} label={t('remoteAccess.command')} />
            </div>
          ))}
          {problem.allowWith === 'apparmor' ? null : <p className="text-13 text-ink-soft">{t('resources.heap.dialog.restart')}</p>}
        </FormDialog>
      ) : null}
    </SettingsGroup>
  )
}

type Engine = NonNullable<BrowserStatusDto['engine']>

/**
 * Why the engine does not start here, what to change on this server when Sillage knows, and a way to
 * check again: what an administrator fixes outside Sillage is only seen at the next launch.
 */
function EngineProblem({ engine, problem, checking, onCheck }: { engine: Engine; problem: NonNullable<Engine['problem']>; checking: boolean; onCheck: () => void }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { allowWith } = problem
  return (
    <div className="flex flex-col gap-2">
      <BrowserErrorBanner error={problem} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} busy={checking} onClick={onCheck} data-browser-engine-check>{t('agentTools.browser.retry')}</Button>
        {allowWith ? <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-browser-sandbox={allowWith}>{t('agentTools.browser.sandbox.show')}</Button> : null}
      </div>
      {allowWith ? (
        <FormDialog open={open} onOpenChange={setOpen} title={t('agentTools.browser.sandbox.title')} footer={null}>
          {sandboxSteps(allowWith, engine.path).map(({ text, language, code }) => (
            <Fragment key={text}>
              <p className="text-sm">{t(text)}</p>
              <CodeBlock language={language} code={code} />
            </Fragment>
          ))}
          {allowWith === 'apparmor' ? null : <p className="text-xs text-ink-faint">{t('resources.heap.dialog.restart')}</p>}
        </FormDialog>
      ) : null}
    </div>
  )
}

type Choice = 'inherit' | 'on' | 'off'

/**
 * Project override, written by the owner. A three-way choice rather than a switch: following the
 * instance is a choice of its own, so an admin changing the default still reaches this project.
 */
export function ProjectAgentTools({ projectId, overrides, crossProjects, isOwner }: { projectId: string; overrides: AgentToolSettings; crossProjects: boolean; isOwner: boolean }) {
  const t = useTranslate()
  const { data: settings } = useAppSettings()
  const update = useUpdateProject()
  const instance = resolveAgentTools(settings?.agentTools ?? {}, null)
  const phone = usePhoneLayout()
  const choice = (family: AgentToolFamily) => {
    const value: Choice = overrides[family] === undefined ? 'inherit' : overrides[family] ? 'on' : 'off'
    return (
      <Select<Choice>
        placeholder={t(`agentTools.family.${family}`)}
        value={value}
        disabled={!settings || !isOwner || update.isPending}
        onChange={(next) => update.mutate({ id: projectId, agentTools: { [family]: next === 'inherit' ? null : next === 'on' } })}
        options={[
          { value: 'inherit', label: t(instance[family] ? 'agentTools.project.inherit.on' : 'agentTools.project.inherit.off') },
          { value: 'on', label: t('agentTools.project.on') },
          { value: 'off', label: t('agentTools.project.off') },
        ]}
      />
    )
  }
  const reach = (
    <Switch
      checked={crossProjects}
      label={t('project.settings.crossProjects')}
      disabled={!isOwner || update.isPending}
      onCheckedChange={(checked) => update.mutate({ id: projectId, crossProjects: checked })}
    />
  )
  if (phone) return <>
    {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    {GROUPS.map(({ key, families }) => (
      <SettingsGroup key={key} title={t(`agentTools.group.${key}`)} hint={t('agentTools.project.description')}>
        {families.map((family) => {
          const count = toolCount(family)
          return (
            <SettingsRow key={family} icon={FAMILY_ICONS[family]} title={t(`agentTools.family.${family}`)}
              hint={t(`agentTools.family.${family}.description`)} detail={count ? t('agentTools.toolCount', { count }) : null}>
              {choice(family)}
            </SettingsRow>
          )
        })}
      </SettingsGroup>
    ))}
    {/* Not a family but the reach of several: the same tools, aimed at the account's other projects. */}
    <SettingsGroup title={t('agentTools.group.scope')}>
      <SettingsRow title={t('project.settings.crossProjects')} hint={t('project.settings.crossProjects.hint')}>{reach}</SettingsRow>
    </SettingsGroup>
  </>
  // Said under the line that was refused: it is back on what it was.
  const refused = (what: AgentToolFamily | 'crossProjects') => {
    const sent = update.isError ? update.variables : undefined
    const line = sent && (what === 'crossProjects' ? 'crossProjects' in sent : what in (sent.agentTools as AgentToolSettings | undefined ?? {}))
    return line ? <RowCause live tone="critical">{update.error?.message}</RowCause> : null
  }
  return <>
    {GROUPS.map(({ key, families }) => (
      <ListCard key={key} title={t(`agentTools.group.${key}`)} hint={t('agentTools.project.description')}>
        {families.map((family) => {
          const count = toolCount(family)
          return (
            <ListRow key={family} icon={familyIcon(family, phone)} title={t(`agentTools.family.${family}`)} hint={t(`agentTools.family.${family}.description`)}
              tag={count ? <Tag>{t('agentTools.toolCount', { count })}</Tag> : null} trailing={<div className="desk-row-field">{choice(family)}</div>} below={refused(family)} />
          )
        })}
      </ListCard>
    ))}
    {/* Not a family but the reach of several: the same tools, aimed at the account's other projects. */}
    <ListCard title={t('agentTools.group.scope')}>
      <ListRow icon={<Waypoints size={16} />} title={t('project.settings.crossProjects')} hint={t('project.settings.crossProjects.hint')} trailing={reach} below={refused('crossProjects')} />
    </ListCard>
  </>
}
