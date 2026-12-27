import { FolderPlus, Minus } from 'lucide-react'
import { useState } from 'react'
import type { TopicDto } from '@sillage/protocol'
import { useTranslate } from '../lib/i18n'
import { useCreateTopic } from '../lib/topics'
import { TopicMark } from './TopicMark'
import { ChoiceRows } from './phone/ChoiceRows'
import { Banner, Button, Field, Select, type SelectOption } from './ui'

const NONE = '__none__'
const NEW = '__new__'

/**
 * Where a new session sits in the session list, beside where it works. A project without topics
 * still offers to create the first one, the way the worktree choice offers a new tree.
 */
export function TopicSelect({ projectId, topics, value, onChange, layout = 'select' }: {
  projectId: string
  topics: TopicDto[]
  value: string | null
  onChange: (topicId: string | null) => void
  /** rows fills a sheet of a phone, whose title names the choice. */
  layout?: 'select' | 'rows'
}) {
  const t = useTranslate()
  const create = useCreateTopic(projectId)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')

  const options: SelectOption<string>[] = [
    { value: NONE, label: t('shell.topics.none'), icon: <Minus size={15} /> },
    ...topics.map((topic) => ({ value: topic.id, label: topic.name, icon: <span className="grid size-[15px] place-items-center"><TopicMark topic={topic} /></span> })),
    { value: NEW, label: t('shell.topics.newFor'), icon: <FolderPlus size={15} /> },
  ]
  const submit = () => {
    if (!name.trim()) return
    create.mutate({ name }, {
      onSuccess: (topic) => {
        onChange(topic.id)
        setNaming(false)
        setName('')
      },
    })
  }

  const selected = naming ? NEW : (value ?? NONE)
  const pick = (choice: string) => {
    if (choice === NEW) { setNaming(true); return }
    setNaming(false)
    onChange(choice === NONE ? null : choice)
  }

  return (
    <div className="flex flex-col gap-2">
      {layout === 'rows'
        ? <ChoiceRows label={t('draft.topic')} value={selected} onPick={pick}
            choices={options.map((option) => ({ value: option.value, title: option.label, icon: option.icon, opens: option.value === NEW }))} />
        : <Select label={t('draft.topic')} value={selected} options={options} onChange={pick} />}
      {naming ? (
        <div className="flex flex-col gap-2 rounded-md border border-line bg-sunken p-3">
          <Field label={t('draft.topic.name')} value={name} autoFocus onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); submit() } }} />
          {create.isError ? <Banner>{create.error.message}</Banner> : null}
          <div className="flex gap-2">
            <Button size="sm" disabled={!name.trim()} busy={create.isPending} onClick={submit}>{t('draft.topic.create')}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setNaming(false); setName('') }}>{t('common.cancel')}</Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
