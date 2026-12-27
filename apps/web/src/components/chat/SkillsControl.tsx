import { SkillLoading } from '../skills/SkillLoading'
import { TooltipButton } from '../ui/Tooltip'
import { BookOpen, Search } from 'lucide-react'
import { useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { isAcpAgent, type AgentConfig, type AgentSkillDto, type SlashCommandDto } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { useTranslate } from '../../lib/i18n'
import { useSkillLibrary } from '../../lib/skill-library'
import { useAgentCapabilities } from '../../lib/agents'
import { fieldAttributes } from '../../lib/field-kind'
import { SettingsSurface } from './ComposerSettings'
import { SettingsHeading } from './SettingsPanel'
import { toolButtonClass } from './composer-buttons'

interface SkillsControlProps {
  projectId?: string
  config: AgentConfig
  skills: AgentSkillDto[]
  commands: SlashCommandDto[]
  inputRef: RefObject<HTMLTextAreaElement | null>
}

/** Configured catalogs do not prove the CLI loaded them. */
export function SkillsControl({ inputRef, narrow = false, ...props }: SkillsControlProps & { narrow?: boolean }) {
  const t = useTranslate()
  // Icon only like adjacent MCP: tooltip and accessible name carry the label.
  return (
    <SettingsSurface label={t('composer.skills.title')} inputRef={inputRef} disabled={false} spacious
      trigger={<TooltipButton type="button" aria-label={t('composer.skills.title')} title={t('composer.skills.title')} className={toolButtonClass(narrow)}>
        <BookOpen size={16} />
      </TooltipButton>}
    >
      {(close) => <SkillsInventory {...props} onClose={close} />}
    </SettingsSurface>
  )
}

export function SkillsInventory({ projectId, config, skills, commands, onClose }: Omit<SkillsControlProps, 'inputRef'> & { onClose: () => void }) {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'library' | 'reported'>('library')
  const library = useSkillLibrary(projectId ?? null)
  const configured = (library.data?.skills ?? []).filter((skill) => skill.enabled && !skill.problem)
  const libraryEnabled = config.skillLibrary && library.data?.enabled === true
  // A CLI publishing its skills among its slash commands (Claude, Grok, Copilot) has its loaded
  // skills in that list, mixed with commands.
  const listsSkillsAsCommands = useAgentCapabilities(config.agent).skillsAsCommands
  const reported = listsSkillsAsCommands ? commands : skills
  // An added agent has no way to look in the library: it receives the skills picked in a message and
  // reports none, so there is one list and nothing to compare it with.
  const pickedOnly = isAcpAgent(config.agent)
  const matches = (item: { name: string; description: string }) =>
    (item.name + ' ' + item.description).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  const visibleLibrary = configured.filter(matches)
  const visibleReported = reported.filter(matches)

  return <>
    <SettingsHeading title={t('composer.skills.title')} onClose={onClose} />
    <div className="shrink-0 border-b border-line px-4 pb-3">
      <Link to="/settings/skills" onClick={onClose} className="mb-3 flex min-h-11 items-center gap-2 text-sm text-accent"><BookOpen size={16} />{t('composer.skills.manage')}</Link>
      <label className="flex items-center gap-2 rounded-md border border-line bg-sunken px-3">
        <Search size={15} className="shrink-0 text-ink-faint" />
        <input {...fieldAttributes('search')} value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t('composer.skills.search')}
          placeholder={t('composer.skills.search')} className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" />
      </label>
      {pickedOnly ? null : <div className="mt-3 flex gap-2" role="group" aria-label={t('composer.skills.title')}>
        {(['library', 'reported'] as const).map((key) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
          className={`min-h-11 flex-1 border-b-2 px-2 text-sm ${view === key ? 'border-accent text-ink' : 'border-transparent text-ink-faint hover:text-ink'}`}>
          {t(key === 'library' ? 'composer.skills.configured' : 'composer.skills.session')} <span className="text-ink-faint">({key === 'library' ? visibleLibrary.length : visibleReported.length})</span>
        </button>)}
      </div>}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
      {view === 'library' ? <section>
        <p className="py-3 text-xs text-ink-faint">{pickedOnly ? t('acp.skills.pickedOnly', { agent: agentLabel(config.agent) }) : t('composer.skills.configuredHint')}</p>
        {library.isPending ? <SkillLoading compact label={t('composer.skills.loading')} /> : null}
        {library.isError ? <p role="alert" className="py-3 text-sm sg-notice sg-notice-critical sg-notice-message">{t('composer.skills.error')}</p> : null}
        {!library.isPending && !library.isError && !libraryEnabled ? <p className="py-3 text-sm text-ink-faint">{t('composer.skills.disabled')}</p> : null}
        {libraryEnabled && visibleLibrary.map((skill) => <InventoryRow key={skill.id} name={skill.name} description={skill.description}
          scope={t(skill.scope === 'project' ? 'composer.skills.project' : 'composer.skills.global')} />)}
        {libraryEnabled && visibleLibrary.length === 0 ? <p className="py-3 text-sm text-ink-faint">{t('composer.skills.empty')}</p> : null}
      </section> : <section>
        <h3 className="pt-3 text-xs font-semibold text-ink-soft">{listsSkillsAsCommands ? t('composer.skills.commands', { cli: agentLabel(config.agent) }) : t('composer.skills.reported')}</h3>
        <p className="py-3 text-xs text-ink-faint">{listsSkillsAsCommands ? t('composer.skills.commandsHint', { cli: agentLabel(config.agent) }) : t('composer.skills.reportedHint')}</p>
        {visibleReported.map((skill) => <InventoryRow key={skill.name} name={skill.name} description={skill.description} />)}
        {visibleReported.length === 0 ? <p className="py-3 text-sm text-ink-faint">{t(reported.length === 0 ? 'composer.skills.notReported' : 'composer.skills.empty')}</p> : null}
      </section>}
    </div>
  </>
}

/** Long descriptions remain accessible without expanding the entire inventory. */
function InventoryRow({ name, description, scope }: { name: string; description: string; scope?: string }) {
  return <details className="group border-b border-line py-3 last:border-0">
    <summary className="cursor-pointer rounded-sm outline-offset-4 focus-visible:outline-accent">
      <span className="ml-1 break-words text-sm font-medium">{name}</span>
      {scope ? <span className="float-right ml-3 text-xs text-ink-faint">{scope}</span> : null}
      <span className="mt-1 line-clamp-2 text-xs text-ink-faint group-open:hidden">{description}</span>
    </summary>
    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink-soft">{description}</p>
  </details>
}
