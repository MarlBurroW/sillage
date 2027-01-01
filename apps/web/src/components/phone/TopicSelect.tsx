import { FolderPlus, Minus } from 'lucide-react'
import { useState } from 'react'
import type { TopicRefDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useCreateTopic } from '../../lib/topics'
import { TopicMark } from '../TopicMark'
import { NewTopicForm, type CreateTopic } from '../start/NewTopicForm'
import { ChoiceRows } from './ChoiceRows'

const NONE = '/none'
const NEW = '/new'

/**
 * Where a new session sits in the session list, beside where it works. A project without topics
 * still offers to create the first one, the way the worktree choice offers a new tree. It fills a
 * sheet, whose title names the choice.
 */
export function TopicSelect({ projectId, topics, value, onChange }: {
  projectId: string
  topics: TopicRefDto[]
  value: string | null
  onChange: (topicId: string | null) => void
}) {
  const create = useCreateTopic(projectId)
  return <TopicChoices draftKey={projectId} topics={topics} value={value} onChange={onChange} create={create.mutateAsync} />
}

export function TopicChoices({ draftKey, topics, value, onChange, create }: {
  draftKey: string
  topics: TopicRefDto[]
  value: string | null
  onChange: (topicId: string | null) => void
  create?: CreateTopic
}) {
  const t = useTranslate()
  const [naming, setNaming] = useState(false)
  if (naming && create) return <div className="flex flex-col gap-3 pb-3">
    <NewTopicForm draftKey={draftKey} create={create} onDone={onChange} back={() => setNaming(false)} />
  </div>
  return <ChoiceRows label={t('draft.topic')} value={value ?? NONE}
    onPick={choice => choice === NEW ? setNaming(true) : onChange(choice === NONE ? null : choice)}
    choices={[
      { value: NONE, title: t('shell.topics.none'), icon: <Minus size={15} /> },
      ...topics.map(topic => ({ value: topic.id, title: topic.name, icon: <span className="grid size-[15px] place-items-center"><TopicMark topic={topic} /></span> })),
      ...(create ? [{ value: NEW, title: t('shell.topics.newFor'), icon: <FolderPlus size={15} />, opens: true }] : []),
    ]} />
}
