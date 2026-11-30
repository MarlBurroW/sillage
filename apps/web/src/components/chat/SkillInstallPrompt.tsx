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
import { Badge, Banner, Button, ChoiceList, cx } from '../ui'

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
  const answer = useAnswerSkillInstall(conversationId, item.id)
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
  // Stays locked after success until the resolved event folds into the thread.
  const busy = answer.isPending || answer.isSuccess

  const STATUS_LABEL: Record<Exclude<SkillInstallItem['status'], 'pending'>, string> = {
    installed: t('skillInstall.status.installed'),
    declined: t('skillInstall.status.declined'),
    expired: t('skillInstall.status.expired'),
  }
  const SCOPE_OPTIONS = {
    project: { value: 'project' as const, label: t('skillInstall.scope.project'), hint: t('skillInstall.scope.project.hint', { project: project?.name ?? '' }) },
    global: { value: 'global' as const, label: t('skillInstall.scope.global'), hint: t('skillInstall.scope.global.hint') },
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    // The thread updates from skill_install.resolved, like any other answered request.
    answer.mutate({ decision: 'installed', name: name.trim(), scope })
  }

  const rightsNote = !canInstall
    ? t(item.sourceId === null ? 'skillInstall.rights.newSource' : 'skillInstall.rights.none')
    : projectId !== null && allowed.length === 1
      ? t(allowed[0] === 'project' ? 'skillInstall.rights.projectOnly' : 'skillInstall.rights.globalOnly')
      : null

  return (
    <div className={cx('rounded-lg border p-3', pending ? 'border-accent bg-accent-wash/40 shadow-card' : 'border-line bg-surface/60')}>
      <div className="flex items-start gap-2.5">
        <BookOpen size={16} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {pending
              ? t('skillInstall.title.pending', { name: item.name })
              : t('skillInstall.title.past', { name: item.installedName ?? item.name })}
          </p>
          <p className="mt-0.5 break-words text-xs text-ink-faint">
            {t('skillInstall.origin', { repository: item.repository, commit: item.commit.slice(0, 7) })}
          </p>
          {item.purpose ? <p className="mt-1 text-xs text-ink-soft">{item.purpose}</p> : null}
          {item.status === 'installed' ? (
            <p className="mt-1 text-xs text-ink-faint">
              {t(item.installedScope === 'project' ? 'skillInstall.installed.project' : 'skillInstall.installed.global', { project: project?.name ?? '' })}
              {item.skillId ? <> · <Link to={`/skills/${item.skillId}`} className="text-accent hover:underline">{t('skillInstall.open')}</Link></> : null}
            </p>
          ) : null}
        </div>
        {item.status !== 'pending' ? (
          <Badge tone={item.status === 'installed' ? 'positive' : 'neutral'}>{STATUS_LABEL[item.status]}</Badge>
        ) : null}
      </div>

      {pending && canDecide ? (
        <form onSubmit={submit} className="mt-3 flex flex-col gap-4">
          {item.description ? <p className="text-sm text-ink-soft">{item.description}</p> : null}
          {item.scripts ? <Banner tone="caution">{t('skills.compat.runs_scripts')}</Banner> : null}
          <details className="rounded-md border border-line bg-sunken">
            <summary className="cursor-pointer px-3 py-2 text-sm text-ink-soft">
              {t('skillInstall.contents', { count: item.files.length })}
            </summary>
            <div className="flex flex-col gap-2 border-t border-line px-3 py-2">
              <ul className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-ink-faint">
                {item.files.map((file) => <li key={file}>{file}</li>)}
              </ul>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs text-ink-soft">{item.main}</pre>
              {item.mainTruncated ? <p className="text-xs text-ink-faint">{t('skillInstall.truncated')}</p> : null}
            </div>
          </details>
          <p className="text-xs text-ink-faint">{t('skillInstall.review')}</p>

          <fieldset disabled={!canInstall || busy} className="flex min-w-0 flex-col gap-4">
            <NameField value={name} onChange={setName} disabled={!canInstall || busy} />
            {/* A choice only when there is one; a single reachable scope is stated, not offered. */}
            {allowed.length === 2 ? (
              <ChoiceList label={t('skillInstall.scope.label')} value={scope} onChange={setChosen} options={[SCOPE_OPTIONS.project, SCOPE_OPTIONS.global]} />
            ) : allowed.length === 1 && projectId !== null ? (
              <p className="text-sm">
                <span className="text-ink-soft">{t('skillInstall.scope.label')} : </span>
                <span className="font-medium">{SCOPE_OPTIONS[scope].label}</span>
                <span className="block text-xs text-ink-faint">{SCOPE_OPTIONS[scope].hint}</span>
              </p>
            ) : null}
          </fieldset>

          {item.sourceId === null && canInstall ? <p className="text-xs text-ink-faint">{t('skillInstall.newSource', { repository: item.repository })}</p> : null}
          {rightsNote ? <p className="text-xs text-ink-faint">{rightsNote}</p> : null}

          <div className="flex flex-wrap gap-2">
            {canInstall ? (
              <Button type="submit" size="sm" disabled={busy || !skillNameSchema.safeParse(name.trim()).success}>
                {busy ? t('skillInstall.installing') : t('skillInstall.install')}
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="danger" disabled={busy} onClick={() => answer.mutate({ decision: 'declined' })}>
              {t('skillInstall.decline')}
            </Button>
          </div>
        </form>
      ) : null}

      {pending && !canDecide ? <p className="mt-2 text-xs text-ink-faint">{t('skillInstall.ownerOnly')}</p> : null}
      {answer.error ? <p className="mt-2 text-xs sg-notice sg-notice-critical sg-notice-message">{answer.error.message}</p> : null}
    </div>
  )
}
