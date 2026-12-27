import { useAskedQuestion } from '../lib/ask'
import { ConfirmDialog } from './ui'

/** What an event handler asked before doing something for good: see `ask`. */
export function AskedQuestion() {
  const question = useAskedQuestion()
  return (
    <ConfirmDialog open={question !== null} onOpenChange={(open) => { if (!open) question?.answer(false) }}
      title={question?.title ?? ''} confirmLabel={question?.confirmLabel ?? ''} tone="critical" onConfirm={() => question?.answer(true)}>
      <p>{question?.body}</p>
    </ConfirmDialog>
  )
}
