import { TOPIC_NAME_MAX, type TopicRefDto } from '@sillage/protocol'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useKeptText } from '../../lib/kept-text'
import { Banner, Button, Field } from '../ui'

export type CreateTopic = (input: { name: string }) => Promise<TopicRefDto>

export function NewTopicForm({ draftKey, create, onDone, back }: {
  draftKey: string
  create: CreateTopic
  onDone: (id: string) => void
  back?: () => void
}) {
  const t = useTranslate()
  const [name, setName, forget] = useKeptText(`topic:${draftKey}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const submit = () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(undefined)
    create({ name }).then(topic => {
      forget()
      onDone(topic.id)
    }, (failure: unknown) => {
      setBusy(false)
      setError(failure instanceof Error ? failure.message : String(failure))
    })
  }
  return <form className="contents" onSubmit={event => { event.preventDefault(); submit() }}>
    <Field label={t('draft.topic.name')} value={name} autoFocus disabled={busy} maxLength={TOPIC_NAME_MAX}
      onChange={event => { setError(undefined); setName(event.target.value) }} />
    {error && <Banner tone="critical">{error}</Banner>}
    <div className="flex justify-end gap-2">
      {back && <Button type="button" size="sm" variant="ghost" disabled={busy}
        onClick={() => { forget(); back() }}>{t('common.cancel')}</Button>}
      <Button type="submit" size="sm" disabled={!name.trim()} busy={busy}>{t('draft.topic.create')}</Button>
    </div>
  </form>
}
