import { PR_WATCH_AUTONOMY, PR_WATCH_EVENTS, PR_WATCH_REACTIONS, type PullRequestProjectDto, type PullRequestReaction } from '@sillage/protocol'
import { GitPullRequest, KeySquare, ShieldCheck } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useUpdatePullRequestSettings } from '../../lib/pull-requests'
import { PULL_EVENT_ICONS, PULL_REACTION_ICONS } from '../pull-requests/PullRequestSettings'
import { ConfirmDialog, FieldRow, ListCard, ListCards, ListRow, PageNotice, RowBelow, RowCause, Select, Switch, buttonClass } from '../ui'

type Autonomy = (typeof PR_WATCH_AUTONOMY)[number]

/** What Sillage does with the pull requests of a project's agents, on larger screens. Each rule is saved as it is chosen, by the owner; the others read them. */
export function ProjectPullRules({ projectId, isOwner, data }: { projectId: string; isOwner: boolean; data: PullRequestProjectDto }) {
  const t = useTranslate()
  const update = useUpdatePullRequestSettings(projectId)
  const [confirm, setConfirm] = useState(false)
  const { settings } = data
  // A rule refused is back on what it was: its own line says why.
  const refused = (is: (sent: NonNullable<typeof update.variables>) => boolean) =>
    update.error && update.variables && !confirm && is(update.variables) ? <RowBelow><RowCause live tone="critical">{update.error.message}</RowCause></RowBelow> : null
  const reactions = PR_WATCH_REACTIONS.map((value) => {
    const Icon = PULL_REACTION_ICONS[value]
    return { value, label: t(`pr.reaction.${value}`), icon: <Icon size={16} className={value === 'wake' ? 'text-accent' : undefined} /> }
  })
  return (
    <ListCards>
      {data.connected ? null : (
        <PageNotice box icon={<KeySquare size={16} aria-hidden="true" className="text-caution" />} action={<Link to="/settings/git" className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('settings.section.git')}</Link>}>
          {t('project.pulls.needsToken')}
        </PageNotice>
      )}
      <ListCard title={t('project.pulls.follow')} aside={data.repo ? <span className="truncate font-mono text-xs text-ink-faint">{data.repo}</span> : null}
        action={<Link to={`/automations?tab=pulls&project=${projectId}`} data-ghost="low" className={buttonClass({ variant: 'ghost', size: 'low' })}>{t('pr.watches')}</Link>}>
        <ListRow icon={<GitPullRequest size={16} />} title={t('pr.automatic')} hint={t('pr.automatic.hint')} value={isOwner ? null : t(settings.automatic ? 'pr.state.active' : 'pr.state.stopped')}
          trailing={isOwner ? <Switch checked={settings.automatic} label={t('pr.automatic')} disabled={update.isPending} onCheckedChange={(automatic) => update.mutate({ automatic })} /> : null} />
        {refused((sent) => 'automatic' in sent)}
        {isOwner ? (
          <FieldRow icon={<ShieldCheck size={16} />} label={t('pr.autonomy')} hint={t('pr.autonomy.hint')} detail={t(`pr.autonomy.${settings.autonomy}.hint`)}>
            <Select<Autonomy> disabled={update.isPending} value={settings.autonomy} onChange={(autonomy) => { if (autonomy === 'merge') { update.reset(); setConfirm(true) } else update.mutate({ autonomy }) }}
              options={PR_WATCH_AUTONOMY.map((value) => ({ value, label: t(`pr.autonomy.${value}`), hint: t(`pr.autonomy.${value}.hint`) }))} />
          </FieldRow>
        ) : <ListRow icon={<ShieldCheck size={16} />} title={t('pr.autonomy')} hint={t('pr.autonomy.hint')} detail={t(`pr.autonomy.${settings.autonomy}.hint`)} value={t(`pr.autonomy.${settings.autonomy}`)} />}
        {refused((sent) => 'autonomy' in sent)}
      </ListCard>
      <ListCard title={t('pr.reactions')} hint={t('pr.reactions.hint')}>
        {PR_WATCH_EVENTS.map((event) => {
          const Icon = PULL_EVENT_ICONS[event]
          const label = t(`pr.event.${event}`)
          const value = settings.reactions[event]
          if (!isOwner) return <ListRow key={event} icon={<Icon size={16} />} title={label} value={t(`pr.reaction.${value}`)} />
          return (
            <Fragment key={event}>
              <FieldRow icon={<Icon size={16} />} label={label}>
                <Select<PullRequestReaction> options={reactions} value={value} disabled={update.isPending} onChange={(reaction) => update.mutate({ reactions: { [event]: reaction } })} />
              </FieldRow>
              {refused((sent) => sent.reactions !== undefined && event in sent.reactions)}
            </Fragment>
          )
        })}
      </ListCard>
      <ConfirmDialog title={t('pr.merge.confirmTitle')} confirmLabel={t('pr.merge.confirm')} open={confirm} onOpenChange={setConfirm}
        busy={update.isPending} onConfirm={() => update.mutate({ autonomy: 'merge' }, { onSuccess: () => setConfirm(false) })}>
        <p>{t('pr.merge.rules')}</p>
        {update.error ? <PageNotice box tone="critical">{update.error.message}</PageNotice> : null}
      </ConfirmDialog>
    </ListCards>
  )
}
