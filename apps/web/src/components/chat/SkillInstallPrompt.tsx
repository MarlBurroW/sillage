import { BookOpen } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { skillNameSchema, type LibrarySkillScope } from '@sillage/protocol'
import type { SkillInstallItem } from '../../lib/chat-fold'
import { useConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { useCurrentUser } from '../../lib/session'
import { useAnswerSkillInstall } from '../../lib/skill-library'
import { NameField } from '../skills/SkillDialog'
import { Banner, Button, ChoiceList, ClampedBlock } from '../ui'
import { RequestActions, RequestCard, RequestFold, useRequestAnswer } from './RequestCard'

/**
 * A library skill proposed by the agent, read by Sillage at a fixed commit. The user reads what
 * the agent would follow (its `SKILL.md` and the files it ships) before installing, picks the
 * scope and may rename it; the server refuses the installation if the repository moved since.
 *
 * Installing follows the scope rule like the skills page: the project owner for the project, an
 * administrator for the instance, and an administrator again when the repository is not a library
 * source yet, since adding one is instance configuration. The conversation owner may decline.
 */
export function SkillInstallPrompt({
  conversationId,
  item,
  canDecide,
}: {
  conversationId: string
  item: SkillInstallItem
  canDecide: boolean
}) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data: conversation } = useConversation(conversationId)
  const projectId = conversation?.projectId ?? null
  const project = useProjects().data?.find((candidate) => candidate.id === projectId)
  const send = useAnswerSkillInstall(conversationId, item.id)
  const { answer, busy, button, error } = useRequestAnswer<'installed' | 'declined'>()
  const pending = item.status === 'pending'

  // A new repository needs an administrator whatever the scope.
  const allowed: LibrarySkillScope[] = item.sourceId === null && !isAdmin ? [] : [
    ...(project?.isOwner === true ? (['project'] as const) : []),
    ...(isAdmin ? (['global'] as const) : []),
  ]
  const canInstall = allowed.length > 0
  const [chosen, setChosen] = useState<LibrarySkillScope>(item.scope)
  const scope = allowed.includes(chosen) ? chosen : (allowed[0] ?? item.scope)
  const [name, setName] = useState(item.name)

  const STATUS_LABEL: Record<Exclude<SkillInstallItem['status'], 'pending'>, string> = {
    installed: t('skillInstall.status.installed'),
    declined: t('request.status.declined'),
    expired: t('request.status.expired'),
  }
  const SCOPE_OPTIONS = {
    project: { value: 'project' as const, label: t('skillInstall.scope.project'), hint: t('skillInstall.scope.project.hint', { project: project?.name ?? '' }) },
    global: { value: 'global' as const, label: t('skillInstall.scope.global'), hint: t('skillInstall.scope.global.hint') },
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!skillNameSchema.safeParse(name.trim()).success) return
    void answer('installed', () => send.mutateAsync({ decision: 'installed', name: name.trim(), scope }))
  }

  const rightsNote = !canInstall
    ? t(item.sourceId === null ? 'skillInstall.rights.newSource' : 'skillInstall.rights.none')
    : projectId !== null && allowed.length === 1
      ? t(allowed[0] === 'project' ? 'skillInstall.rights.projectOnly' : 'skillInstall.rights.globalOnly')
      : null

  return (
    <RequestCard
      icon={BookOpen}
      title={pending
        ? t('skillInstall.title.pending', { name: item.name })
        : t('skillInstall.title.past', { name: item.installedName ?? item.name })}
      detail={<>
        {item.purpose ? <p>{item.purpose}</p> : null}
        <p className="text-ink-faint">{t('skillInstall.origin', { repository: item.repository, commit: item.commit.slice(0, 7) })}</p>
        {item.status === 'installed' ? (
          <p className="text-ink-faint">
            {t(item.installedScope === 'project' ? 'skillInstall.installed.project' : 'skillInstall.installed.global', { project: project?.name ?? '' })}
            {item.skillId ? <> · <Link to={`/skills/${item.skillId}`} className="text-accent hover:underline">{t('skillInstall.open')}</Link></> : null}
          </p>
        ) : null}
      </>}
      info={t('skillInstall.review')}
      pending={pending}
      canAnswer={canDecide}
      outcome={item.status === 'pending' ? null : { label: STATUS_LABEL[item.status], positive: item.status === 'installed' }}
      error={error}
    >
      {pending ? (
        <form onSubmit={submit}>
          <div className="mt-2.5 flex flex-col gap-3">
            {item.description ? <p className="text-sm text-ink">{item.description}</p> : null}
            {item.scripts ? <Banner tone="caution">{t('skills.compat.runs_scripts')}</Banner> : null}
            <RequestFold label={t('skillInstall.contents', { count: item.files.length })}>
              <div className="sg-request-well flex flex-col gap-2 p-2.5">
                <ul className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-ink-faint">
                  {item.files.map((file) => <li key={file}>{file}</li>)}
                </ul>
                <ClampedBlock max="24rem" title={item.name} decisive className="text-xs text-ink-soft">
                  <pre className="break-words whitespace-pre-wrap">{item.main}</pre>
                </ClampedBlock>
                {item.mainTruncated ? <p className="text-xs text-ink-faint">{t('skillInstall.truncated')}</p> : null}
              </div>
            </RequestFold>

            {canDecide && canInstall ? (
              <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                <NameField value={name} onChange={setName} disabled={busy} />
                {/* A choice only when there is one; a single reachable scope is stated, not offered. */}
                {allowed.length === 2 ? (
                  <ChoiceList label={t('skillInstall.scope.label')} value={scope} onChange={setChosen} options={[SCOPE_OPTIONS.project, SCOPE_OPTIONS.global]} wrapHints />
                ) : projectId !== null ? (
                  <p className="text-sm">
                    <span className="font-medium text-ink-soft">{t('skillInstall.scope.label')} : </span>
                    <span>{SCOPE_OPTIONS[scope].label}</span>
                    <span className="block text-xs text-ink-faint">{SCOPE_OPTIONS[scope].hint}</span>
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            {/* A second effect of installing, on the instance: said, not hidden behind the icon. */}
            {canDecide && canInstall && item.sourceId === null ? <p className="text-xs text-ink-faint">{t('skillInstall.newSource', { repository: item.repository })}</p> : null}
            {canDecide && rightsNote ? <p className="text-xs text-ink-faint">{rightsNote}</p> : null}
          </div>

          {canDecide ? (
            <RequestActions>
              {canInstall ? <Button type="submit" size="sm" {...button('installed')}>{t('skillInstall.install')}</Button> : null}
              <Button type="button" size="sm" variant="danger" {...button('declined')} onClick={() => void answer('declined', () => send.mutateAsync({ decision: 'declined' }))}>
                {t('request.decline')}
              </Button>
            </RequestActions>
          ) : null}
        </form>
      ) : null}
    </RequestCard>
  )
}
