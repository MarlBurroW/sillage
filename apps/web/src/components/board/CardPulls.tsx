import type { CardDto, CardPullDto } from '@sillage/protocol'
import { GitPullRequest, Plus, Unlink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { pullPath, pullRefOf, useLinkPullRequestCard, useOpenPullRequests, usePullRequest, usePullRequestInbox } from '../../lib/pull-request-inbox'
import { Badge, Banner, Button, IconButton } from '../ui'
import { PickerDialog, type PickerGroup } from '../ui/PickerDialog'

/** Pull requests of a card: those a person linked, and those its sessions opened. */
export function CardPulls({ card, projectId }: { card: CardDto; projectId: string }) {
  const t = useTranslate()
  const shown = useFeature('pullRequests')
  const { data: inbox } = usePullRequestInbox(shown)
  const link = useLinkPullRequestCard()
  const [picking, setPicking] = useState(false)
  const linkable = inbox?.connected && inbox.projects.includes(projectId)
  if (!shown || (!linkable && card.pulls.length === 0)) return null
  return (
    <section aria-label={t('pulls.title')} className="flex flex-col gap-3 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-soft"><GitPullRequest size={15} />{t('pulls.title')}</h3>
        {linkable ? <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={() => { link.reset(); setPicking(true) }}>{t('pulls.card.add')}</Button> : null}
      </div>
      {card.pulls.length > 0 ? (
        <ul className="divide-y divide-line">
          {card.pulls.map((pull) => (
            <PullRow key={`${pull.repo}#${pull.number}`} pull={pull} busy={link.isPending}
              onUnlink={() => link.mutate({ ref: pullRefOf(pull.repo, String(pull.number))!, cardId: card.id, remove: true })} />
          ))}
        </ul>
      ) : null}
      {link.error ? <Banner>{link.error.message}</Banner> : null}
      {picking ? <PullPicker card={card} projectId={projectId} onClose={() => setPicking(false)} onPick={(pull) => link.mutate({ ref: pullRefOf(pull.repo, String(pull.number))!, cardId: card.id })} /> : null}
    </section>
  )
}

const TONES = { open: 'positive', merged: 'accent', closed: 'neutral' } as const

function PullRow({ pull, busy, onUnlink }: { pull: CardPullDto; busy: boolean; onUnlink: () => void }) {
  const t = useTranslate()
  // Its state is GitHub's to say; without an answer, the row still leads to it.
  const { data } = usePullRequest(pullRefOf(pull.repo, String(pull.number)))
  const title = data?.title ?? pull.title
  return (
    <li className="flex items-center gap-2 py-2">
      <Link to={pullPath(pull, null)} className="min-w-0 flex-1 truncate rounded-md py-1 text-sm hover:text-accent pointer-coarse:py-3">
        <span className="text-ink-faint">#{pull.number}</span> {title}
      </Link>
      {data ? <Badge tone={data.state === 'open' && data.draft ? 'neutral' : TONES[data.state]}>{t(`worktrees.pr.${data.state === 'open' && data.draft ? 'draft' : data.state}`)}</Badge> : null}
      {pull.linked ? <IconButton size="sm" label={t('pulls.card.unlink', { number: pull.number })} disabled={busy} onClick={onUnlink}><Unlink size={14} /></IconButton> : null}
    </li>
  )
}

function PullPicker({ card, projectId, onPick, onClose }: {
  card: CardDto
  projectId: string
  onPick: (pull: Pick<CardPullDto, 'repo' | 'number'>) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const { data } = useOpenPullRequests(projectId)
  const pulls = useMemo(() => (data?.pulls ?? []).filter((pull) => !card.pulls.some((known) => known.number === pull.number && known.repo === pull.repo.toLowerCase())), [data, card.pulls])
  const groups = useMemo((): PickerGroup[] => [{ choices: pulls.map((pull) => ({ value: String(pull.number), label: `#${pull.number} ${pull.title}`, detail: [pull.author ?? t('pulls.ghost'), pull.branch].join(' · ') })) }], [pulls, t])
  return (
    <PickerDialog open onOpenChange={onClose} title={t('pulls.card.add')} search={t('pulls.search')} groups={groups} value=""
      onPick={(number) => onPick(pulls.find((pull) => String(pull.number) === number)!)} />
  )
}
