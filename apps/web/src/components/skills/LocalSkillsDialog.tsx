import { SkillLoading } from './SkillLoading'
import { HardDrive } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { skillNameSchema, type LibrarySkillScope, type LocalSkillDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { useAdoptLocalSkill, useLocalSkills } from '../../lib/skill-library'
import { Badge, Banner, Button, EmptyState } from '../ui'
import * as Sheet from '../ui/Sheet'
import { NameField } from './SkillDialog'
import { originLabel } from './SkillList'

/**
 * Existing machine skills each read by one CLI. Import copies into the shared library serving both
 * while retaining originals. Repository skills can import only within their project, the only
 * repository the server reads.
 */
export function LocalSkillsDialog({
  open,
  onClose,
  scope,
  projectId,
}: {
  open: boolean
  onClose: () => void
  scope: LibrarySkillScope
  projectId: string | null
}) {
  const t = useTranslate()
  const { data, isLoading, error } = useLocalSkills(projectId, open)
  const skills = (data?.skills ?? []).filter((skill) => scope === 'project' || !skill.origin.endsWith('-repo'))

  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content width="42.5rem">
        <Sheet.Header title={t('skills.local.title')} hint={t('skills.local.description')} />
        <Sheet.Body className="flex flex-col gap-3">
          {isLoading ? (
            <SkillLoading label={t('skills.local.loading')} rows={3} />
          ) : error ? <Banner>{error.message}</Banner> : skills.length === 0 ? (
            <EmptyState icon={<HardDrive size={22} />} title={t('skills.local.empty')} />
          ) : (
            skills.map((skill) => (
              <LocalSkillRow key={skill.path} skill={skill} scope={scope} projectId={projectId} onAdopted={onClose} />
            ))
          )}
        </Sheet.Body>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function LocalSkillRow({
  skill,
  scope,
  projectId,
  onAdopted,
}: {
  skill: LocalSkillDto
  scope: LibrarySkillScope
  projectId: string | null
  onAdopted: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const adopt = useAdoptLocalSkill()
  /** Choose a name immediately for invalid names or after collision. */
  const [renaming, setRenaming] = useState(skill.problem === 'skill_name_invalid')
  const [name, setName] = useState('')

  const submit = () =>
    adopt.mutate(
      { scope, projectId, path: skill.path, ...(renaming ? { name } : {}) },
      {
        onSuccess: (created) => { onAdopted(); navigate(`/skills/${created.id}`) },
        onError: (error) => {
          if (error instanceof ApiRequestError && error.code === 'skill_name_taken') setRenaming(true)
        },
      },
    )

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium">{skill.name}</span>
            <Badge>{originLabel(skill.origin)}</Badge>
            {skill.problem ? <Badge tone="critical">{t(`skills.problem.${skill.problem}`)}</Badge> : null}
          </div>
          <p className="line-clamp-2 text-sm text-ink-faint">{skill.description}</p>
          <p className="truncate font-mono text-xs text-ink-faint">{skill.path}</p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          busy={adopt.isPending}
          disabled={skill.problem === 'skill_unreadable' || adopt.isPending || (renaming && !skillNameSchema.safeParse(name).success)}
          onClick={submit}
        >
          {adopt.isPending ? t('skills.local.adopting') : t('skills.local.adopt')}
        </Button>
      </div>
      {renaming ? <NameField value={name} onChange={setName} /> : null}
      {adopt.error instanceof ApiRequestError ? <Banner tone="caution">{adopt.error.message}</Banner> : null}
    </div>
  )
}
