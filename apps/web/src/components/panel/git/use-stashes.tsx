import { useState } from 'react'
import type { GitActionDto, GitStashDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { ConfirmDialog } from '../../ui'
import { failureNotice, useGitPane, useGitSaid } from './context'

/** What git calls it, and what one types in a terminal. */
export const stashName = (stash: GitStashDto) => `stash@{${stash.index}}`

/**
 * Taking a stash back, with or without keeping it, and throwing it away: the last one only once
 * `dialog`, to render, has asked.
 */
export function useStashActions() {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const said = useGitSaid()
  const apply = useGitAction<{ index: number }, GitActionDto>(scope, 'stash/apply')
  const pop = useGitAction<{ index: number }, GitActionDto>(scope, 'stash/pop')
  const drop = useGitAction<{ index: number }>(scope, 'stash/drop')
  const [dropping, setDropping] = useState<GitStashDto | null>(null)

  const onError = (error: unknown) => notify(failureNotice(error, t('git.action.failed')))

  const dialog = (
    <ConfirmDialog
      open={dropping !== null}
      onOpenChange={(value) => {
        if (!value) setDropping(null)
      }}
      title={t('git.stash.drop.title', { name: dropping ? stashName(dropping) : '' })}
      confirmLabel={t('git.stash.drop')}
      tone="critical"
      busy={drop.isPending}
      onConfirm={() =>
        dropping &&
        drop.mutate({ index: dropping.index }, { onError, onSettled: () => setDropping(null) })
      }
    >
      <p>{dropping?.message}</p>
      <p>{t('git.stash.drop.body')}</p>
    </ConfirmDialog>
  )

  return {
    busy: apply.isPending || pop.isPending || drop.isPending,
    apply: (stash: GitStashDto) => apply.mutate({ index: stash.index }, { onSuccess: (result) => notify(said(result, t('git.notice.applied'))), onError }),
    pop: (stash: GitStashDto) => pop.mutate({ index: stash.index }, { onSuccess: (result) => notify(said(result, t('git.notice.popped'))), onError }),
    setDropping,
    dialog,
  }
}

/** Messages being written, by repository: a stash named halfway is still there after a look at a file. */
const messages = new Map<string, string>()

/** What is about to be put aside: its message, and whether files git does not follow yet go with it. */
export function useStashDraft(onStashed?: () => void) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const said = useGitSaid()
  const push = useGitAction<{ message?: string; includeUntracked: boolean }, GitActionDto>(scope, 'stash')
  const [message, setMessage] = useState(() => messages.get(scope) ?? '')
  const [includeUntracked, setIncludeUntracked] = useState(true)
  const write = (next: string) => {
    messages.set(scope, next)
    setMessage(next)
  }

  const submit = () =>
    push.mutate(
      { message: message.trim() || undefined, includeUntracked },
      {
        onSuccess: (result) => {
          notify(said(result, t('git.notice.stashed'), { idle: t('git.notice.nothingToStash') }))
          write('')
          onStashed?.()
        },
        onError: (error) => notify(failureNotice(error, t('git.action.failed'))),
      },
    )

  return { message, setMessage: write, includeUntracked, setIncludeUntracked, submit, pending: push.isPending }
}
