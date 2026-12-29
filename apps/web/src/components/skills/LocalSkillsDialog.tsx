import { SkillLoading } from './SkillLoading'
import { BookOpen, HardDrive } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { skillNameSchema, type LibrarySkillScope, type LocalSkillDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { useAdoptLocalSkill, useLocalSkills } from '../../lib/skill-library'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, CutText, EmptyState, ListBones, LoadFailed, RowCause, StateTile, Tag, Tooltip } from '../ui'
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
  const phone = usePhoneLayout()
  const query = useLocalSkills(projectId, open)
  const { data, isLoading, error } = query
  const skills = (data?.skills ?? []).filter((skill) => scope === 'project' || !skill.origin.endsWith('-repo'))

  if (!phone) {
    const origins = [...new Set(skills.map((skill) => skill.origin))]
    return (
      <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
        <Sheet.Content width="form" aria-describedby={undefined}>
          <Sheet.Header title={t('skills.local.title')} hint={t('skills.local.description')} />
          <Sheet.Body className="flex flex-col gap-3">
            {!data ? error ? <LoadFailed icon={<HardDrive size={20} />} title={t('skills.desk.localFailed')} error={error} retry={query.refetch} /> : <ListBones tall rows={3} label={t('skills.local.loading')} />
              : skills.length === 0 ? <StateTile icon={<HardDrive size={22} />} title={t('skills.local.empty')} />
                : origins.map((origin) => (
                  <section key={origin} aria-label={originLabel(origin)}>
                    <h3 className="mb-1 text-xs text-ink-faint">{originLabel(origin)}</h3>
                    <ul>{skills.filter((skill) => skill.origin === origin).map((skill) => <LocalSkillLine key={skill.path} skill={skill} scope={scope} projectId={projectId} onAdopted={onClose} />)}</ul>
                  </section>
                ))}
          </Sheet.Body>
          <Sheet.Footer><Sheet.Close asChild><Button size="sm" variant="secondary">{t('common.close')}</Button></Sheet.Close></Sheet.Footer>
        </Sheet.Content>
      </Sheet.Root>
    )
  }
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

interface LocalSkillProps {
  skill: LocalSkillDto
  scope: LibrarySkillScope
  projectId: string | null
  onAdopted: () => void
}

/** Copies one into the library, under another name when its own cannot serve. */
function useAdoption({ skill, scope, projectId, onAdopted }: LocalSkillProps) {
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
  const off = skill.problem === 'skill_unreadable' || (renaming && !skillNameSchema.safeParse(name).success)
  return { adopt, renaming, name, setName, submit, off }
}

function LocalSkillLine(props: LocalSkillProps) {
  const t = useTranslate()
  const { skill } = props
  const { adopt, renaming, name, setName, submit, off } = useAdoption(props)
  return (
    <li className="flex flex-col gap-2 py-1">
      <div className="flex min-h-10 items-center gap-4">
        <BookOpen size={16} aria-hidden="true" className="shrink-0 text-ink-soft" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2"><Tooltip label={skill.path}><span className="truncate font-mono text-13 text-ink">{skill.name}</span></Tooltip>{skill.problem ? <Tag tone="critical">{t(`skills.problem.${skill.problem}`)}</Tag> : null}</p>
          <p className="flex text-xs text-ink-faint"><CutText text={skill.description || t('skills.description.empty')} /></p>
        </div>
        <Button size="low" variant="secondary" busy={adopt.isPending} disabled={off} onClick={submit}>{t('skills.local.adopt')}</Button>
      </div>
      {renaming ? <form className="pl-8" onSubmit={(event) => { event.preventDefault(); if (!off) submit() }}><NameField value={name} onChange={setName} /></form> : null}
      {adopt.error ? <div className="pl-8"><RowCause live>{adopt.error.message}</RowCause></div> : null}
    </li>
  )
}

function LocalSkillRow(props: LocalSkillProps) {
  const t = useTranslate()
  const { skill } = props
  const { adopt, renaming, name, setName, submit, off } = useAdoption(props)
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
          disabled={adopt.isPending || off}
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
