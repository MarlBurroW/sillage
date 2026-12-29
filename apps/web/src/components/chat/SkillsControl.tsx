import { SkillLoading } from '../skills/SkillLoading'
import { ArrowUpRight, BookOpen, Search, Terminal } from 'lucide-react'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { isAcpAgent, type AgentConfig, type AgentSkillDto, type SlashCommandDto } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { useTranslate } from '../../lib/i18n'
import { useSkillLibrary } from '../../lib/skill-library'
import { useAgentCapabilities } from '../../lib/agents'
import { fieldAttributes } from '../../lib/field-kind'
import { useRovingIn } from '../../lib/roving-focus'
import { cx, IconButton, InfoHint, Tag, Tooltip } from '../ui'
import { SettingsSurface } from './ComposerSettings'
import { SettingsHeading } from './SettingsPanel'

interface SkillsControlProps {
  projectId?: string
  config: AgentConfig
  skills: AgentSkillDto[]
  commands: SlashCommandDto[]
  inputRef: RefObject<HTMLTextAreaElement | null>
}

/** Under a computer's composer: what the session can be asked for by name. A press writes it in the message. */
export function SkillsControl({ inputRef, projectId, config, skills, commands, onUse }: SkillsControlProps & { onUse: (prefix: '/' | '$', name: string) => void }) {
  const t = useTranslate()
  const title = t('composer.skills.title')
  return (
    <SettingsSurface label={title} inputRef={inputRef} disabled={false} quick
      trigger={<IconButton size="sm" label={title} data-skills-key=""><BookOpen size={16} aria-hidden="true" /></IconButton>}
    >
      {(close) => <SkillsList projectId={projectId} config={config} skills={skills} commands={commands} onClose={() => close()} onUse={(prefix, name) => close(false, () => onUse(prefix, name))} />}
    </SettingsSurface>
  )
}

/**
 * The library's skills, then what the CLI announced: configured does not prove loaded, and an entry
 * the session does not know yet cannot be written in a message.
 */
function SkillsList({ projectId, config, skills, commands, onClose, onUse }: Omit<SkillsControlProps, 'inputRef'> & { onClose: () => void; onUse: (prefix: '/' | '$', name: string) => void }) {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const library = useSkillLibrary(projectId ?? null)
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useRovingIn(list, { items: '.set-opt' })
  const libraryOn = config.skillLibrary && library.data?.enabled === true
  const asCommands = useAgentCapabilities(config.agent).skillsAsCommands
  const pickedOnly = isAcpAgent(config.agent)
  const cli = agentLabel(config.agent)
  const matches = (item: { name: string; description: string }) => `${item.name} ${item.description}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  /** How the session calls a skill of the library: some CLIs put the library's name before it. */
  const called = (name: string): { prefix: '/' | '$'; name: string } | null => {
    const announced = (entry: { name: string }) => entry.name === name || entry.name.endsWith(`:${name}`)
    const skill = skills.find(announced)
    if (skill) return { prefix: '$', name: skill.name }
    const command = asCommands ? commands.find(announced) : undefined
    return command ? { prefix: '/', name: command.name } : null
  }
  const own = (library.data?.skills ?? []).filter((skill) => skill.enabled && !skill.problem)
  const ownNames = new Set(own.flatMap((skill) => called(skill.name)?.name ?? []))
  const reported = pickedOnly ? [] : [
    ...(asCommands ? [] : skills.map((skill) => ({ ...skill, prefix: '$' as const }))),
    ...commands.map((command) => ({ ...command, prefix: '/' as const })),
  ].filter((entry) => !libraryOn || !ownNames.has(entry.name))
  const ownShown = libraryOn ? own.filter(matches) : []
  const reportedShown = reported.filter(matches)
  const loaded = own.filter((skill) => called(skill.name)).length

  const line = (entry: { key: string; name: string; description: string; use: { prefix: '/' | '$'; name: string } | null; icon: ReactNode; tag?: string }) => {
    const content = <>
      {entry.icon}
      <span className="set-name">
        <span className="truncate">{entry.name}</span>
        {entry.description ? <span className="set-hint truncate">{entry.description}</span> : null}
      </span>
      {entry.tag ? <Tag>{entry.tag}</Tag> : null}
    </>
    return (
      <Tooltip key={entry.key} label={entry.description} disabled={!entry.description} side="right">
        <button type="button" data-two={entry.description ? '' : undefined} aria-disabled={entry.use ? undefined : true} onClick={() => { if (entry.use) onUse(entry.use.prefix, entry.use.name) }} className="set-opt">{content}</button>
      </Tooltip>
    )
  }

  return <>
    <SettingsHeading title={t('composer.skills.title')} onClose={onClose}
      action={loaded > 0 && libraryOn ? <span className="set-meta pr-1.5">{t(loaded > 1 ? 'composer.skills.loaded.many' : 'composer.skills.loaded.one', { count: loaded })}</span> : null} />
    <label className="set-find">
      <Search size={14} aria-hidden="true" />
      <input {...fieldAttributes('search')} ref={field} type="search" value={search} onChange={(event) => setSearch(event.target.value)} data-kept
        onKeyDown={(event) => {
          const first = list.current?.querySelector<HTMLElement>('.set-opt')
          if (!first || !(event.key === 'ArrowDown' || (event.key === 'Enter' && search.trim()))) return
          event.preventDefault()
          if (event.key === 'Enter') first.click()
          else first.focus()
        }}
        aria-label={t('composer.skills.search')} placeholder={t('composer.skills.search')} />
    </label>
    <div ref={list} className="set-list" onKeyDown={(event) => {
      if (event.key === 'ArrowUp' && event.target === list.current?.querySelector('.set-opt')) field.current?.focus()
    }}>
      <h3 className="set-title">{t('composer.skills.configured')}<InfoHint label={t('composer.skills.configured')}>{pickedOnly ? t('acp.skills.pickedOnly', { agent: cli }) : t('composer.skills.configuredHint')}</InfoHint></h3>
      {library.isPending ? <SkillLoading compact label={t('composer.skills.loading')} />
        : library.isError ? <p role="alert" className="set-none text-critical">{t('composer.skills.error')}</p>
        : !libraryOn ? <p className="set-none">{t('composer.skills.disabled')}</p>
        : ownShown.length === 0 ? <p className="set-none">{t(own.length === 0 ? 'composer.skills.none' : 'composer.skills.empty')}</p>
        : ownShown.map((skill) => {
          const use = pickedOnly ? { prefix: '$' as const, name: skill.name } : called(skill.name)
          return line({
            key: skill.id, name: skill.name, description: skill.description, use, tag: use ? undefined : t('composer.skills.notLoaded'),
            icon: <BookOpen size={16} aria-hidden="true" className={cx('set-icon', use && 'text-accent')} />,
          })
        })}
      {pickedOnly ? null : (
        <section>
          <h3 className="set-title">{asCommands ? t('composer.skills.commands', { cli }) : t('composer.skills.reported')}<InfoHint label={t('composer.skills.reported')}>{asCommands ? t('composer.skills.commandsHint', { cli }) : t('composer.skills.reportedHint')}</InfoHint></h3>
          {reportedShown.length === 0 ? <p className="set-none">{t(reported.length === 0 ? 'composer.skills.notReported' : 'composer.skills.empty')}</p> : null}
          {reportedShown.map((entry) => line({
            key: entry.prefix + entry.name, name: entry.prefix + entry.name, description: entry.description, use: { prefix: entry.prefix, name: entry.name },
            icon: entry.prefix === '/' ? <Terminal size={16} aria-hidden="true" className="set-icon" /> : <BookOpen size={16} aria-hidden="true" className="set-icon" />,
          }))}
        </section>
      )}
    </div>
    <footer className="set-foot">
      <Link to="/settings/skills" onClick={onClose} className="set-opt"><ArrowUpRight size={16} aria-hidden="true" className="set-icon" />{t('composer.skills.manage')}</Link>
    </footer>
  </>
}

/** The same on a phone, in a sheet: to read rather than to pick, which typing the prefix does there. */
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
