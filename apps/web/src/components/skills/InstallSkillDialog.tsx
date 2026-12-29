import { ProjectSelector } from '../ProjectSelector'
import { SkillLoading, SkillSpinner } from './SkillLoading'
import { Check, Circle, FileTerminal } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { skillNameSchema, type LibrarySkillScope } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useDiscoveryDescription, useInstallDiscoveredSkill, useSourcePreview, type DiscoverableSkill } from '../../lib/skill-sources'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, buttonClass, CodeBlock, PageNotice, StateTile, Unfold } from '../ui'
import { useSkillPermissions } from './permissions'
import { DestinationField, Refused } from './SkillActions'
import { NameField, SkillDialog, useNameMissing } from './SkillDialog'

/** A specific skill stays visible while its source is prepared, including on failure. */
export function InstallSkillDialog({ candidate, scope, projectId, onClose }: {
  candidate: DiscoverableSkill
  scope: LibrarySkillScope
  projectId: string | null
  onClose: () => void
}) {
  const t = useTranslate()
  const permissions = useSkillPermissions()
  const install = useInstallDiscoveredSkill()
  const originalName = candidate.kind === 'source' ? candidate.skill.name : candidate.result.name
  const repository = candidate.kind === 'source' ? candidate.source.name : candidate.result.repository
  const [target, setTarget] = useState(scope === 'global' ? 'global' : projectId ?? '')
  const destination = permissions.destinations.find((entry) => entry.value === target) ?? permissions.destinations[0]
  const [name, setName] = useState(skillNameSchema.safeParse(originalName).success ? originalName : '')
  const [reading, setReading] = useState(false)
  const phone = usePhoneLayout()
  const missing = useNameMissing(name)
  const found = useDiscoveryDescription(!phone && candidate.kind === 'directory' ? candidate.result : null)
  const description = candidate.kind === 'source' ? candidate.skill.description : found.data?.description
  const submit = () => {
    if (install.isSuccess) return onClose()
    if (destination) install.mutate({ candidate, scope: destination.scope, projectId: destination.projectId, name })
  }
  const steps = (
    <ol className="space-y-3 text-sm">
      {(['source', 'skill'] as const).map((step, index) => {
        const active = (install.phase ?? 'source') === step
        const done = step === 'source' && install.phase === 'skill'
        return <li key={step} aria-current={active ? 'step' : undefined} className={`flex items-center gap-2 ${active ? 'text-accent' : done ? 'text-positive' : 'text-ink-faint'}`}>
          {done ? <Check size={16} aria-hidden="true" /> : active ? <SkillSpinner /> : <Circle size={16} aria-hidden="true" />}
          <span>{index + 1}. {t(step === 'source' ? 'skills.install.sourceStep' : 'skills.install.skillStep')}</span>
        </li>
      })}
    </ol>
  )
  if (!phone) return (
    <SkillDialog open onClose={onClose} title={t('skills.install.title', { name: originalName })} busy={install.isPending} hideCancel={install.isSuccess}
      submitLabel={t(install.isSuccess ? 'skills.install.done' : install.isPending ? 'skills.catalog.installing' : 'skills.install.submit')}
      missing={!install.isSuccess && (!destination ? { text: t('skills.desk.needsProject') } : missing)}
      canSubmit={install.isSuccess || (!!destination && skillNameSchema.safeParse(name).success)} onSubmit={submit}>
      {install.isSuccess ? (
        <StateTile icon={<Check size={22} />} title={t('skills.install.success', { name: install.data.name })}
          action={<Link to={`/skills/${install.data.id}`} className={buttonClass({ size: 'sm', variant: 'secondary' })}>{t('skills.install.open')}</Link>} />
      ) : <>
        <PageNotice box tone="info">{t(candidate.kind === 'directory' ? 'skills.install.explanation' : 'skills.install.savedExplanation')}</PageNotice>
        <div className="grid grid-cols-2 gap-4">
          <NameField value={name} onChange={setName} disabled={install.isPending} />
          <DestinationField destinations={permissions.destinations} value={destination?.value ?? ''} onChange={setTarget} disabled={install.isPending} />
        </div>
        <div className="flex flex-col gap-2 text-13 text-ink-soft">
          <p className="font-mono text-xs text-ink-faint">{repository}</p>
          {description ? <p className="whitespace-pre-line wrap-anywhere">{description}</p> : null}
          {candidate.kind === 'source' ? <Unfold label={t('skills.install.contents')}><Contents sourceId={candidate.source.id} path={candidate.skill.path} /></Unfold> : null}
        </div>
        {candidate.kind === 'source' && candidate.skill.scripts ? <PageNotice box icon={<FileTerminal size={16} aria-hidden="true" className="text-caution" />}>{t('skills.compat.runs_scripts')}</PageNotice> : null}
        {install.isPending ? <>
          <p role="status" className="sr-only">{t(install.phase === 'skill' ? 'skills.install.skillStep' : 'skills.install.sourceStep')}</p>
          {steps}
        </> : null}
        <Refused error={install.error?.message ?? null} />
      </>}
    </SkillDialog>
  )
  return <SkillDialog open onClose={onClose} title={t('skills.install.title', { name: originalName })}
    submitLabel={t(install.isSuccess ? 'skills.install.done' : install.isPending ? 'skills.catalog.installing' : 'skills.install.submit')}
    busy={install.isPending} hideCancel={install.isSuccess}
    canSubmit={install.isSuccess || (!!destination && skillNameSchema.safeParse(name).success)}
    onSubmit={submit}>
    <p className="break-words text-sm text-ink-faint">{repository}</p>
    {install.isSuccess ? <>
      <p role="status" className="text-sm text-positive">{t('skills.install.success', { name: install.data.name })}</p>
      <Link to={`/skills/${install.data.id}`} className="text-sm text-accent hover:underline">{t('skills.install.open')}</Link>
    </> : <>
      <p className="text-sm text-ink-soft">{t(candidate.kind === 'directory' ? 'skills.install.explanation' : 'skills.install.savedExplanation')}</p>
      <ProjectSelector label={t('skills.field.destination')} value={destination?.value ?? ''} disabled={install.isPending}
        onChange={setTarget} options={permissions.destinations} />
      <NameField value={name} onChange={setName} disabled={install.isPending} />
      {!destination ? <Banner>{t('skills.catalog.noDestination')}</Banner> : null}
      {candidate.kind === 'source' ? <>
        <p className="text-sm text-ink-soft">{candidate.skill.description}</p>
        {candidate.skill.scripts ? <Banner tone="caution">{t('skills.compat.runs_scripts')}</Banner> : null}
        <details onToggle={(event) => setReading(event.currentTarget.open)}>
          <summary className="cursor-pointer text-sm text-ink-soft">{t('skills.install.contents')}</summary>
          {reading ? <Contents sourceId={candidate.source.id} path={candidate.skill.path} /> : null}
        </details>
      </> : null}
      {install.isPending ? <div className="border-l-2 border-accent bg-accent-wash p-4">
        <p role="status" className="sr-only">{t(install.phase === 'skill' ? 'skills.install.skillStep' : 'skills.install.sourceStep')}</p>
        {steps}
      </div> : null}
      {install.error ? <Banner>{install.error.message}</Banner> : null}
    </>}
  </SkillDialog>
}

/** What the agent would read, asked for when somebody wants to. */
function Contents({ sourceId, path }: { sourceId: string; path: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data, error, isFetching } = useSourcePreview(sourceId, path)
  return <>
    {isFetching ? <SkillLoading compact={!phone} label={t('skills.loading.preview')} rows={phone ? 1 : 0} /> : null}
    {error ? <PageNotice box tone="critical">{error.message}</PageNotice> : null}
    {data ? phone ? <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-ink-faint">{data.main}</pre>
      : <CodeBlock wrap code={data.main} label="SKILL.md" className="max-h-64 overflow-y-auto" /> : null}
  </>
}
