import { useState } from 'react'
import type { ConversationDto } from '@sillage/protocol'
import { useRenameConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { Button, Field } from '../ui'
import * as Sheet from '../ui/Sheet'

/** The title of a session, from the hold of its bar or from its sheet: a row of the list has no room to edit it in place. */
export function RenameSession({ conversation, open, onOpenChange }: { conversation: ConversationDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content initialFocus="field" aria-describedby={undefined} width="26rem">
        <RenameForm conversation={conversation} close={() => onOpenChange(false)} />
      </Sheet.Content>
    </Sheet.Root>
  )
}

function RenameForm({ conversation, close }: { conversation: ConversationDto; close: () => void }) {
  const t = useTranslate()
  const rename = useRenameConversation()
  const [title, setTitle] = useState(conversation.title)
  const next = title.trim()
  return (
    <form className="contents" onSubmit={(event) => {
      event.preventDefault()
      if (!next) return
      if (next !== conversation.title) rename.mutate({ id: conversation.id, title: next })
      close()
    }}>
      <Sheet.Header title={t('session.rename')} />
      <Sheet.Body>
        <Field label={t('session.rename.field')} value={title} onChange={(event) => setTitle(event.target.value)}
          onFocus={(event) => event.currentTarget.select()} autoFocus enterKeyHint="done" />
      </Sheet.Body>
      <Sheet.Footer className="justify-end gap-2"><Button type="submit" disabled={!next}>{t('common.save')}</Button></Sheet.Footer>
    </form>
  )
}
