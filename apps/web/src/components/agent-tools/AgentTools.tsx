import { AppWindow, Bot, CalendarClock, Cpu, Download, FileText, FolderCog, GitBranch, Globe, History, PackageCheck, RefreshCw, ShieldCheck, SquareKanban, Wrench, Zap } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { AGENT_TOOL_DEFAULTS, AGENT_TOOL_FAMILIES, SILLAGE_TOOL_FAMILIES, resolveAgentTools, type AgentToolFamily, type AgentToolSettings, type BrowserStatusDto } from '@sillage/protocol'
import { BrowserErrorBanner } from '../browser/BrowserErrorBanner'
import { CodeBlock } from '../chat/CodeBlock'
import { Badge, Banner, Button, Card, CardBody, CardHeader, EmptyState, Select, Switch } from '../ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../settings/SettingsKit'
import { useBrowserStatus, useInstallBrowser } from '../../lib/browsers'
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

/** One row per family; each screen decides what the control does. A wide control (`stack`) goes under the text on phones. */
function FamilyRow({ family, stack = false, children }: { family: AgentToolFamily; stack?: boolean; children: ReactNode }) {
  const t = useTranslate()
  const count = toolCount(family)
  return (
    <div className={stack ? 'grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 sm:flex' : 'flex items-center gap-3'}>
      <span className="shrink-0 text-ink-faint">{FAMILY_ICONS[family]}</span>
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

function GroupHeading({ group }: { group: 'builtin' | 'extra' | 'scope' }) {
  const t = useTranslate()
  return <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t(`agentTools.group.${group}`)}</h3>
}

/** The instance's stored choices and how to write one, for the settings page, the first-run step and the welcome conversation. */
export function useInstanceAgentTools() {
  const { data: settings } = useAppSettings()
  const update = useUpdateAppSettings()
  const stored = settings?.agentTools ?? {}
  const write = (family: AgentToolFamily, enabled: boolean) => {
    // The body replaces the stored set: send every explicit choice, not just this one.
    const next: AgentToolSettings = { ...stored, [family]: enabled }
    update.mutate({ agentTools: next })
  }
  return { ready: settings !== undefined, stored, write, update }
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
  const { data: me } = useCurrentUser()
  const { ready, stored, write, update } = useInstanceAgentTools()

  if (me?.isAdmin !== true) {
    return <EmptyState icon={<ShieldCheck size={22} />} title={t('agentTools.adminOnly.title')} description={t('agentTools.adminOnly.description')} />
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('agentTools.section.title')}
        description={t('settings.section.agentTools.description')}
        hint={<><p>{t('agentTools.section.description')}</p><p className="mt-2">{t('agentTools.instance.nextLaunch')}</p></>}
      />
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
  const { data: status } = useBrowserStatus()
  const install = useInstallBrowser()
  if (!status) return null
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
        className={phone ? undefined : 'col-start-2 w-full shrink-0 sm:w-52'}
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
  const failure = update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null

  if (phone) return <>
    {failure}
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
  return (
    <Card>
      <CardHeader title={t('agentTools.project.title')} icon={<Wrench size={16} />} />
      <CardBody className="flex flex-col gap-4">
        <p className="text-xs text-ink-faint">{t('agentTools.project.description')}</p>
        {GROUPS.map(({ key, families }) => (
          <div key={key} className="flex flex-col gap-3">
            <GroupHeading group={key} />
            {families.map((family) => <FamilyRow key={family} family={family} stack>{choice(family)}</FamilyRow>)}
          </div>
        ))}
        {/* Not a family but the reach of several: the same tools, aimed at the account's other projects. */}
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <GroupHeading group="scope" />
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm">{t('project.settings.crossProjects')}</p>
              <p className="text-xs text-ink-faint">{t('project.settings.crossProjects.hint')}</p>
            </div>
            {reach}
          </div>
        </div>
        {failure}
      </CardBody>
    </Card>
  )
}
