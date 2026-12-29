import {
  Bell, BellOff, CheckCheck, CircleCheck, CircleX, FileCode2, GitMerge, GitPullRequest,
  GitPullRequestClosed, ListMinus, MessageCircle, MessageSquareDiff, TriangleAlert, Zap,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  PR_WATCH_AUTONOMY, PR_WATCH_EVENTS, PR_WATCH_REACTIONS, type PullRequestProjectDto,
} from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useUpdatePullRequestSettings } from '../../lib/pull-requests'
import { Banner, Card, CardHeader, ConfirmDialog, InfoHint, Select, Switch } from '../ui'

export const PULL_REACTION_ICONS = { ignore: BellOff, notify: Bell, wake: Zap }
export const PULL_EVENT_ICONS = {
  failed: CircleX, conflict: TriangleAlert, changesRequested: MessageSquareDiff, comment: MessageCircle,
  inline: FileCode2, approved: CheckCheck, passed: CircleCheck, dequeued: ListMinus, merged: GitMerge, closed: GitPullRequestClosed,
}

export function GitHubAccessHint() {
  const t = useTranslate()
  return <Banner tone="caution">{t('pr.needsAccess')} <Link className="font-medium underline" to="/settings/git">{t('settings.section.git')}</Link>.</Banner>
}

export function PullRequestSettings({ projectId, isOwner, data }: { projectId: string; isOwner: boolean; data: PullRequestProjectDto }) {
  const t = useTranslate()
  const update = useUpdatePullRequestSettings(projectId)
  const [confirm, setConfirm] = useState(false)
  const { settings } = data
  const choices = PR_WATCH_REACTIONS.map((value) => {
    const Icon = PULL_REACTION_ICONS[value]
    return { value, label: t(`pr.reaction.${value}`), icon: <Icon size={15} className={value === 'wake' ? 'text-accent' : ''} /> }
  })
  return <>
    {!data.connected ? <GitHubAccessHint /> : null}
    {update.error ? <Banner>{update.error.message}</Banner> : null}
    <Card>
      <CardHeader icon={<GitPullRequest size={16} />} title={t('pr.title')} description={data.repo ?? undefined}
        actions={<Link className="text-sm text-accent hover:underline" to={`/automations?tab=pulls&project=${projectId}`}>{t('pr.watches')}</Link>} />
      <div className="@container divide-y divide-line px-4 text-sm sm:px-5">
        <div className="flex items-center justify-between gap-2 py-2.5">
          <span className="flex items-center gap-1">{t('pr.automatic')}<InfoHint label={t('pr.automatic')}>{t('pr.automatic.hint')}</InfoHint></span>
          {isOwner ? <Switch checked={settings.automatic} label={t('pr.automatic')} disabled={update.isPending}
            onCheckedChange={(automatic) => update.mutate({ automatic })} /> :
            <span className="text-ink-soft">{t(settings.automatic ? 'pr.state.active' : 'pr.state.stopped')}</span>}
        </div>
        <div className="flex flex-col gap-2 py-3 @min-[26rem]:flex-row @min-[26rem]:items-center @min-[26rem]:justify-between">
          <span className="flex items-center gap-1">{t('pr.autonomy')}<InfoHint label={t('pr.autonomy')}>{t('pr.autonomy.hint')}</InfoHint></span>
          {isOwner ? <Select className="@min-[26rem]:w-64" placeholder={t('pr.autonomy')} disabled={update.isPending}
            value={settings.autonomy} options={PR_WATCH_AUTONOMY.map((value) => ({
              value, label: t(`pr.autonomy.${value}`), hint: t(`pr.autonomy.${value}.hint`),
            }))} onChange={(autonomy) => autonomy === 'merge' ? setConfirm(true) : update.mutate({ autonomy })} />
            : <span className="text-ink-soft">{t(`pr.autonomy.${settings.autonomy}`)}</span>}
        </div>
      </div>
    </Card>
    <Card>
      <CardHeader title={t('pr.reactions')} hint={<InfoHint label={t('pr.reactions')}>{t('pr.reactions.hint')}</InfoHint>} />
      <ul className="@container divide-y divide-line px-3 text-sm sm:px-5">
        {PR_WATCH_EVENTS.map((event) => {
          const Icon = PULL_EVENT_ICONS[event]
          const label = t(`pr.event.${event}`)
          const value = settings.reactions[event]
          return <li key={event} className="grid min-h-12 grid-cols-[minmax(0,1fr)_min(61%,13rem)] items-center gap-2 py-1.5">
            <span className="flex items-center gap-2 text-[0.8125rem] @min-[25rem]:text-sm">
              <Icon size={15} className="hidden shrink-0 text-ink-faint @min-[25rem]:block" />{label}
            </span>
            {isOwner ? <Select placeholder={label} options={choices} value={value} disabled={update.isPending}
              className="[&_button]:px-2 @max-[22rem]:[&_button>span:first-child]:hidden"
              onChange={(reaction) => update.mutate({ reactions: { [event]: reaction } })} />
              : <span className="text-right text-ink-soft">{t(`pr.reaction.${value}`)}</span>}
          </li>
        })}
      </ul>
    </Card>
    <ConfirmDialog title={t('pr.merge.confirmTitle')} confirmLabel={t('pr.merge.confirm')} open={confirm} onOpenChange={setConfirm}
      busy={update.isPending} onConfirm={() => update.mutate({ autonomy: 'merge' }, { onSuccess: () => setConfirm(false) })}>
      {t('pr.merge.rules')}
      {update.error ? <Banner>{update.error.message}</Banner> : null}
    </ConfirmDialog>
  </>
}
