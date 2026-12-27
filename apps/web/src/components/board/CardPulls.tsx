import type { CardDto, CardPullDto } from '@sillage/protocol'
import { GitPullRequest, Plus, Unlink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { pullPath, pullRefOf, useLinkPullRequestCard, useOpenPullRequests, usePullRequest, usePullRequestInbox } from '../../lib/pull-request-inbox'
import { Badge, Banner, Button, IconButton } from '../ui'
import { PickerDialog, type PickerGroup } from '../ui/PickerDialog'

/** What the page of a card does with its pull requests, in the drawer of a computer or on a phone. */
export function useCardPulls(card: CardDto, projectId: string) {
  const shown = useFeature('pullRequests')
  const { data: inbox } = usePullRequestInbox(shown)
  const link = useLinkPullRequestCard()
  const [picking, setPicking] = useState(false)
  const change = (pull: Pick<CardPullDto, 'repo' | 'number'>, remove?: true) => link.mutate({ ref: pullRefOf(pull.repo, String(pull.number))!, cardId: card.id, remove })
  return {
    pulls: shown ? card.pulls : [],
    linkable: Boolean(shown && inbox?.connected && inbox.projects.includes(projectId)),
    busy: link.isPending,
    error: link.error,
    unlink: (pull: CardPullDto) => change(pull, true),
    pick: () => { link.reset(); setPicking(true) },
    picker: picking ? <PullPicker card={card} projectId={projectId} onClose={() => setPicking(false)} onPick={(pull) => change(pull)} /> : null,
  }
}

/** Pull requests of a card: those a person linked, and those its sessions opened. */
export function CardPulls({ card, projectId }: { card: CardDto; projectId: string }) {
  const t = useTranslate()
  const { pulls, linkable, busy, error, unlink, pick, picker } = useCardPulls(card, projectId)
  if (!linkable && pulls.length === 0) return null
  return (
    <section aria-label={t('pulls.title')} className="flex flex-col gap-3 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-soft"><GitPullRequest size={15} />{t('pulls.title')}</h3>
        {linkable ? <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={pick}>{t('pulls.card.add')}</Button> : null}
      </div>
      {pulls.length > 0 ? (
        <ul className="divide-y divide-line">
          {pulls.map((pull) => <PullRow key={`${pull.repo}#${pull.number}`} pull={pull} busy={busy} onUnlink={() => unlink(pull)} />)}
        </ul>
      ) : null}
      {error ? <Banner>{error.message}</Banner> : null}
      {picker}
    </section>
  )
}

const TONES = { open: 'positive', draft: 'neutral', merged: 'accent', closed: 'neutral' } as const

/** Its state is GitHub's to say; without an answer, the row still leads to it. */
export function useCardPull(pull: CardPullDto) {
  const t = useTranslate()
  const { data } = usePullRequest(pullRefOf(pull.repo, String(pull.number)))
  const state = data?.state === 'open' && data.draft ? 'draft' : data?.state
  return {
    title: data?.title ?? pull.title,
    badge: state ? <Badge tone={TONES[state]}>{t(`worktrees.pr.${state}`)}</Badge> : null,
  }
}

function PullRow({ pull, busy, onUnlink }: { pull: CardPullDto; busy: boolean; onUnlink: () => void }) {
  const t = useTranslate()
  const { title, badge } = useCardPull(pull)
  return (
    <li className="flex items-center gap-2 py-2">
      <Link to={pullPath(pull, null)} className="min-w-0 flex-1 truncate rounded-md py-1 text-sm hover:text-accent pointer-coarse:py-3">
        <span className="text-ink-faint">#{pull.number}</span> {title}
      </Link>
      {badge}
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
