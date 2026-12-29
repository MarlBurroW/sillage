import { BookOpen, ChevronRight, CircleAlert, Ellipsis, GitBranch } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import type { LibrarySkillDto, LocalSkillOrigin } from '@sillage/protocol'
import { translate, useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Button, ContextMenuItem, ContextMenuSeparator, IconButton, ListRow, Menu, MenuItem, MenuSeparator, RowCause, Switch, Tag, Tooltip } from '../ui'
import { useSkillPermissions } from './permissions'
import { useSkillActions } from './SkillActions'

/** A framed list of the library's rows, on a phone; `SkillRows` alone fills a group, on both. */
export function SkillList({ skills, showScope = false }: { skills: LibrarySkillDto[]; showScope?: boolean }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      <SkillRows skills={skills} showScope={showScope} />
    </ul>
  )
}

/**
 * The skills of a scope. On a phone a line only leads to the page that owns every action; on larger
 * screens it has them too: its switch, its menu, and what is wrong with it under it.
 */
export function SkillRows({ skills, showScope = false }: { skills: LibrarySkillDto[]; showScope?: boolean }) {
  const permissions = useSkillPermissions()
  if (!usePhoneLayout()) return skills.map((skill) => <DeskSkillRow key={skill.id} skill={skill} showScope={showScope} permissions={permissions} />)
  return skills.map((skill) => (
    <li key={skill.id}>
      <SkillRow skill={skill} showScope={showScope} />
    </li>
  ))
}

function DeskSkillRow({ skill, showScope, permissions }: { skill: LibrarySkillDto; showScope: boolean; permissions: ReturnType<typeof useSkillPermissions> }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const actions = useSkillActions(skill, permissions)
  const open = () => navigate(`/skills/${skill.id}`)
  const refused = actions.switching.error?.message
  return (
    <>
      <ListRow
        to={`/skills/${skill.id}`}
        icon={skill.problem ? <CircleAlert size={16} className="text-critical" /> : <BookOpen size={16} />}
        title={<span className="truncate font-mono text-13">{skill.name}</span>}
        tag={<SkillTags skill={skill} showScope={showScope} readOnly={!actions.canWrite} />}
        detail={<>
          {/* Whole on the page the row opens. */}
          <span className="truncate">{skill.description || t('skills.description.empty')}</span>
          {skill.origin?.sourceName ? <SkillSource name={skill.origin.sourceName} /> : null}
        </>}
        menu={actions.items(ContextMenuItem, ContextMenuSeparator, { row: true, onOpen: open })}
        trailing={<>
          {actions.canWrite ? <Switch checked={skill.enabled} onCheckedChange={actions.toggle} disabled={actions.switching.isPending} label={skill.name} /> : null}
          <Menu trigger={<IconButton size="sm" label={t('skills.desk.actions', { name: skill.name })}><Ellipsis size={16} /></IconButton>}>
            {actions.items(MenuItem, MenuSeparator, { row: true, onOpen: open })}
          </Menu>
        </>}
        below={skill.problem || refused ? <>
          {skill.problem ? <RowCause tone="critical" action={!actions.canWrite ? undefined
            // Nothing is left of it to repair.
            : skill.problem === 'skill_missing' ? <Button size="low" variant="secondary" onClick={actions.remove}>{t('skills.action.delete')}</Button>
              : <Button size="low" variant="secondary" onClick={open}>{t('skills.desk.repair')}</Button>}>{t(`skills.desk.why.${skill.problem}`)}</RowCause> : null}
          {refused ? <RowCause live tone="critical">{refused}</RowCause> : null}
        </> : null}
      />
      {actions.dialogs}
    </>
  )
}

/** The repository a skill came from, at the end of a line that says what it does. */
export function SkillSource({ name, label }: { name: string; label?: string }) {
  const t = useTranslate()
  return (
    <Tooltip label={label ?? t('skills.desk.from', { source: name })}>
      <span data-above="" className="flex h-3 shrink-0 items-center gap-1 border-l border-line-strong pl-1.5"><GitBranch size={12} aria-hidden="true" />{name}</span>
    </Tooltip>
  )
}

/** What there is to know of a skill beside its name, on larger screens: its source is in its line, its state on its switch. */
export function SkillTags({ skill, showScope = false, readOnly = false }: { skill: LibrarySkillDto; showScope?: boolean; readOnly?: boolean }) {
  const t = useTranslate()
  return (
    <>
      {showScope ? <Tag>{t(skill.scope === 'global' ? 'skills.scope.global' : 'skills.scope.project')}</Tag> : null}
      {skill.problem ? <Tag tone="critical">{t(`skills.problem.${skill.problem}`)}</Tag> : null}
      {skill.updateAvailable ? <Tag tone="accent">{t('skills.desk.update')}</Tag> : null}
      {skill.locallyModified ? <Tag>{t('skills.badge.modified')}</Tag> : null}
      {skill.compat.some((note) => note.code === 'runs_scripts') ? <Tooltip label={t('skills.compat.runs_scripts')}><span data-above="" className="flex"><Tag secondary>{t('skills.badge.scripts')}</Tag></span></Tooltip> : null}
      {readOnly && !skill.enabled ? <Tag>{t('skills.state.disabled')}</Tag> : null}
    </>
  )
}

function SkillRow({ skill, showScope }: { skill: LibrarySkillDto; showScope: boolean }) {
  const t = useTranslate()
  return (
    <Link
      to={`/skills/${skill.id}`}
      className="flex min-h-14 items-center gap-3 px-5 py-2.5 transition-colors hover:bg-surface-high"
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-ink-faint">
        <BookOpen size={16} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-medium text-ink">{skill.name}</span>
          <SkillBadges skill={skill} showScope={showScope} />
        </span>
        <span className="line-clamp-2 text-xs text-ink-faint">
          {skill.description || t('skills.description.empty')}
        </span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-ink-faint" />
    </Link>
  )
}

/** Skill summary: location, delivery state, and issues. */
export function SkillBadges({ skill, showScope }: { skill: LibrarySkillDto; showScope: boolean }) {
  const t = useTranslate()
  return (
    <>
      {showScope ? (
        <Badge tone="accent">{t(skill.scope === 'global' ? 'skills.scope.global' : 'skills.scope.project')}</Badge>
      ) : null}
      {skill.origin?.sourceName ? <Badge>{skill.origin.sourceName}</Badge> : null}
      {skill.updateAvailable ? <Badge tone="accent">{t('skills.badge.update')}</Badge> : null}
      {!skill.enabled ? <Badge>{t('skills.state.disabled')}</Badge> : null}
      {skill.problem ? <Badge tone="critical">{t(`skills.problem.${skill.problem}`)}</Badge> : null}
      {skill.compat.some((note) => note.code === 'runs_scripts') ? (
        <Badge tone="caution">{t('skills.badge.scripts')}</Badge>
      ) : null}
      {skill.locallyModified ? <Badge tone="caution">{t('skills.badge.modified')}</Badge> : null}
    </>
  )
}

const ORIGIN_KEYS: Record<LocalSkillOrigin, MessageKey> = {
  'claude-user': 'skills.origin.claude-user',
  'agents-user': 'skills.origin.agents-user',
  'codex-user': 'skills.origin.codex-user',
  'claude-repo': 'skills.origin.claude-repo',
  'agents-repo': 'skills.origin.agents-repo',
}

/** Machine skill origin indicating which CLI currently sees it. */
export function originLabel(origin: LocalSkillOrigin): string {
  return translate(ORIGIN_KEYS[origin])
}
