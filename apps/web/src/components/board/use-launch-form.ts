import { useState, type RefObject } from 'react'
import type { CardDto } from '@sillage/protocol'
import { cardWorktree, useCardLaunch, type LaunchPlace } from '../../lib/card-launch'
import { useProjects } from '../../lib/projects'
import { pushToast } from '../../lib/toasts'
import { useTopics } from '../../lib/topics'
import { uuidv4 } from '../../lib/uuid'
import { useAgentLaunch } from '../AgentLaunch'

/** Topic choices of a launch besides the project's topics. */
export const CARD_TOPIC = '__card__'
export const NO_TOPIC = '__none__'

/** What starts sessions on cards, whatever holds it: the panel of a phone or the window of a computer. */
export function useLaunchForm({ projectId, cards, textarea, onLaunched }: {
  projectId: string
  cards: CardDto[]
  textarea: RefObject<HTMLTextAreaElement | null>
  /** After every card started: a partial failure stays on its errors. */
  onLaunched: () => void
}) {
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === projectId)
  const isRepository = project !== undefined && project.git !== null
  const { launch, progress, worktrees } = useCardLaunch(projectId, isRepository)
  const busy = progress !== null
  const { config, blocked, usable, memory, remember, controls } = useAgentLaunch({ projectId, busy, inputRef: textarea })

  const [place, setPlace] = useState<LaunchPlace>(memory.place)
  const effectivePlace: LaunchPlace = isRepository ? place : 'root'
  const [instruction, setInstruction] = useState('')
  const [failures, setFailures] = useState<{ number: number; error: string }[]>([])
  // Each card's own topic unless chosen here for this launch.
  const { data: topics = [] } = useTopics(projectId)
  const [topicChoice, setTopicChoice] = useState<string>(CARD_TOPIC)

  const single = cards.length === 1 ? cards[0]! : null
  const ready = !blocked && usable && cards.length > 0

  const submit = async () => {
    if (busy || !ready) return
    remember({ config, place: effectivePlace, instruction })
    setFailures([])
    const outcomes = await launch({ cards, config, place: effectivePlace, instruction,
      topic: topicChoice === CARD_TOPIC ? undefined : { id: topicChoice === NO_TOPIC ? null : topicChoice } })
    const started = outcomes.flatMap((outcome) => outcome.conversationId
      ? [{ conversationId: outcome.conversationId, number: outcome.card.number, title: outcome.card.title }]
      : [])
    if (started.length > 0) pushToast({ kind: 'cardLaunch', id: uuidv4(), projectId, sessions: started }, { ttlMs: 8000 })
    const failed = outcomes.flatMap((outcome) => outcome.error ? [{ number: outcome.card.number, error: outcome.error }] : [])
    if (failed.length === 0) onLaunched()
    else setFailures(failed)
  }

  return {
    controls, isRepository, worktrees, single, reused: single ? cardWorktree(single, worktrees) : undefined,
    place, setPlace, topics, topicChoice, setTopicChoice, instruction, setInstruction, recent: memory.instructions,
    failures, progress, busy, ready, submit,
  }
}
