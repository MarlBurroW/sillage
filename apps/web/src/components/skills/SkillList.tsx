import { BookOpen, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { LibrarySkillDto, LocalSkillOrigin } from '@sillage/protocol'
import { translate, useTranslate, type MessageKey } from '../../lib/i18n'
import { Badge } from '../ui'

/**
 * Library list navigates to editors owning actions: browse here rather than editing. A framed
 * list of rows, the shape of every registry; `SkillRows` alone fills a settings group.
 */
export function SkillList({ skills, showScope = false }: { skills: LibrarySkillDto[]; showScope?: boolean }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      <SkillRows skills={skills} showScope={showScope} />
    </ul>
  )
}

export function SkillRows({ skills, showScope = false }: { skills: LibrarySkillDto[]; showScope?: boolean }) {
  return skills.map((skill) => (
    <li key={skill.id}>
      <SkillRow skill={skill} showScope={showScope} />
    </li>
  ))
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
