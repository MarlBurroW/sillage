import type { CardDto, CardPullDto } from '@sillage/protocol'
import { useMemo, useState } from 'react'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { pullRefOf, useLinkPullRequestCard, useOpenPullRequests, usePullRequest, usePullRequestInbox } from '../../lib/pull-request-inbox'
import { Badge } from '../ui'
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

const TONES = { open: 'positive', draft: 'neutral', merged: 'accent', closed: 'neutral' } as const

/** Its state is GitHub's to say; without an answer, the row still leads to it. */
export function useCardPull(pull: CardPullDto) {
  const t = useTranslate()
  const { data } = usePullRequest(pullRefOf(pull.repo, String(pull.number)))
  const state: keyof typeof TONES | undefined = data?.state === 'open' && data.draft ? 'draft' : data?.state
  return {
    title: data?.title ?? pull.title,
    state,
    badge: state ? <Badge tone={TONES[state]}>{t(`worktrees.pr.${state}`)}</Badge> : null,
  }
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
